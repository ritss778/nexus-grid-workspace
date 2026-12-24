// Windows Update Agent manager for KILO-Shell Agent: late-bound COM on a dedicated STA thread, one cancellable job at a time.
// Handles software and driver search, install with progress, history (last 50), pending restart, Windows Update for Business
// policy values (backing up and restoring previous values when the policy is removed), and restart deferral inside active hours
// or while someone is signed in.
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using Nexus.Common;
using Microsoft.Win32;

namespace Nexus.Agent;

sealed class UpdatesManager
{
    const string WuPolicyKey = @"SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate";
    const string WuBackupValue = "WuPolicyBackupJson";
    const string RebootPendingKey = @"SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired";
    const string CbsRebootKey = @"SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending";
    const string SessionMgrKey = @"SYSTEM\CurrentControlSet\Control\Session Manager";

    static readonly string[] ManagedPolicyValues =
    {
        "DeferFeatureUpdates",
        "DeferFeatureUpdatesPeriodInDays",
        "DeferQualityUpdates",
        "DeferQualityUpdatesPeriodInDays",
        "SetActiveHours",
        "ActiveHoursStart",
        "ActiveHoursEnd",
        "ExcludeWUDriversInQualityUpdate",
    };

    readonly object _stateGate = new();
    readonly SemaphoreSlim _jobGate = new(1, 1);
    CancellationTokenSource? _activeCts;
    volatile bool _abortRequested;

    JsonObject _policy = new();
    JsonArray _lastItems = new();
    JsonArray _history = new();
    DateTime? _lastSearchUtc;
    bool _pendingRestart;
    DateTime? _restartPostponedUntilUtc;
    DateTime? _restartDeadlineUtc;
    DateTime? _restartCountdownEndUtc;
    int? _restartCountdownSeconds;
    DateTime? _updateRestartSinceUtc;          // since when Windows Update itself waits for a restart
    DateTime _nextAutoUtc = DateTime.UtcNow.AddMinutes(10);
    public bool CountingDown { get { lock (_stateGate) return _restartCountdownEndUtc.HasValue; } }

    /// <summary>When a restart may be forced. An old deadline never counts by itself: everyone gets at least a day after the update was installed.</summary>
    DateTime? RestartDeadline => _restartDeadlineUtc is { } d && _updateRestartSinceUtc is { } s ? (d > s.AddHours(24) ? d : s.AddHours(24)) : null;

    // Live job progress
    bool _busy;
    string _jobKind = "";
    string _jobPhase = "idle";
    string _jobMessage = "";
    int _jobPercent;
    int _jobDone;
    int _jobTotal;
    JsonArray _jobResults = new();

    public event Action<JsonObject>? StateChanged;

    public UpdatesManager()
    {
        LoadCache();
    }

    // ------------------------------------------------------------------------------------------------ policy
    public void ApplyPolicy(JsonObject? updatesPolicy)
    {
        lock (_stateGate)
        {
            if (updatesPolicy == null || updatesPolicy.Count == 0)
            {
                _policy = new JsonObject();
                RestorePolicyValues();
                Config.Set("UpdatesPolicyJson", null);
                _restartDeadlineUtc = null;
                _restartCountdownEndUtc = null;
                _restartCountdownSeconds = null;
            }
            else
            {
                _policy = (JsonObject)updatesPolicy.DeepClone();
                Config.Set("UpdatesPolicyJson", _policy.ToJsonString());
                BackupPolicyValuesOnce();
                WritePolicyValues(_policy);

                var dl = _policy.Str("deadline");
                _restartDeadlineUtc = DateTimeOffset.TryParse(dl, out var dto) ? dto.UtcDateTime : null;
            }
        }
        NotifyState();
    }

    public JsonObject CurrentPolicy
    {
        get { lock (_stateGate) return (JsonObject)_policy.DeepClone(); }
    }

    void BackupPolicyValuesOnce()
    {
        if (!string.IsNullOrEmpty(Config.Get(WuBackupValue))) return;
        var backup = new JsonObject();
        using var k = Registry.LocalMachine.OpenSubKey(WuPolicyKey, false);
        foreach (var name in ManagedPolicyValues)
        {
            var entry = new JsonObject();
            if (k != null && k.GetValue(name) is { } val)
            {
                var kind = k.GetValueKind(name);
                entry["exists"] = true;
                entry["kind"] = kind.ToString();
                entry["value"] = kind == RegistryValueKind.DWord
                    ? JsonValue.Create(Convert.ToInt32(val))
                    : JsonValue.Create(Convert.ToString(val) ?? "");
            }
            else
            {
                entry["exists"] = false;
            }
            backup[name] = entry;
        }
        Config.Set(WuBackupValue, backup.ToJsonString());
    }

    void RestorePolicyValues()
    {
        var raw = Config.Get(WuBackupValue);
        if (string.IsNullOrEmpty(raw)) return;
        try
        {
            var backup = JsonNode.Parse(raw) as JsonObject;
            if (backup != null)
            {
                using var k = Registry.LocalMachine.CreateSubKey(WuPolicyKey, true);
                if (k != null)
                {
                    foreach (var name in ManagedPolicyValues)
                    {
                        var entry = backup.Obj(name);
                        if (entry.Bool("exists"))
                        {
                            var kind = Enum.TryParse<RegistryValueKind>(entry.Str("kind"), out var parsed)
                                ? parsed
                                : RegistryValueKind.DWord;
                            if (kind == RegistryValueKind.DWord)
                                k.SetValue(name, entry.Int("value"), RegistryValueKind.DWord);
                            else
                                k.SetValue(name, entry.Str("value"), kind);
                        }
                        else
                        {
                            k.DeleteValue(name, false);
                        }
                    }
                }
            }
        }
        catch (Exception e)
        {
            Log.Write($"updates: failed to restore policy values: {e.Message}");
        }
        finally
        {
            Config.Set(WuBackupValue, null);
        }
    }

    static void WritePolicyValues(JsonObject pol)
    {
        using var k = Registry.LocalMachine.CreateSubKey(WuPolicyKey, true)!;
        var ring = pol.Str("ring", "");
        int featDays = pol.Int("defer_feature_days", -1);
        int qualDays = pol.Int("defer_quality_days", -1);

        if (featDays < 0 || qualDays < 0)
        {
            (int rf, int rq) = ring.ToLowerInvariant() switch
            {
                "test" or "fast" => (0, 0),
                "early" => (7, 2),
                "everyone" or "default" => (30, 7),
                "deferred-30" => (30, 7),
                "deferred-90" => (90, 14),
                "paused" => (365, 30),
                _ => (-1, -1),
            };
            if (featDays < 0) featDays = rf;
            if (qualDays < 0) qualDays = rq;
        }

        if (featDays >= 0)
        {
            k.SetValue("DeferFeatureUpdates", 1, RegistryValueKind.DWord);
            k.SetValue("DeferFeatureUpdatesPeriodInDays", Math.Clamp(featDays, 0, 365), RegistryValueKind.DWord);
        }
        if (qualDays >= 0)
        {
            k.SetValue("DeferQualityUpdates", 1, RegistryValueKind.DWord);
            k.SetValue("DeferQualityUpdatesPeriodInDays", Math.Clamp(qualDays, 0, 30), RegistryValueKind.DWord);
        }

        int ahStart = pol.Int("active_hours_start", -1);
        int ahEnd = pol.Int("active_hours_end", -1);
        if (ahStart is >= 0 and <= 23 && ahEnd is >= 0 and <= 23 && ahStart != ahEnd)
        {
            k.SetValue("SetActiveHours", 1, RegistryValueKind.DWord);
            k.SetValue("ActiveHoursStart", ahStart, RegistryValueKind.DWord);
            k.SetValue("ActiveHoursEnd", ahEnd, RegistryValueKind.DWord);
        }

        if (pol.TryGetPropertyValue("drivers_enabled", out var dv) && dv is JsonValue jv && jv.TryGetValue<bool>(out var driversEnabled))
        {
            k.SetValue("ExcludeWUDriversInQualityUpdate", driversEnabled ? 0 : 1, RegistryValueKind.DWord);
        }
    }

    // ------------------------------------------------------------------------------------------------ approval check
    public bool IsApproved(JsonObject update)
    {
        lock (_stateGate)
        {
            var id = update.Str("id");
            var uid = update.Str("update_id");
            var kbs = update.Arr("kb").Select(n => NormKb(n?.ToString() ?? "")).Where(s => s != "").ToHashSet(StringComparer.OrdinalIgnoreCase);

            var declined = _policy.Arr("declined").Select(n => n?.ToString() ?? "").Where(s => s != "").ToList();
            if (MatchesAny(declined, id, uid, kbs)) return false;

            var approved = _policy.Arr("approved").Select(n => n?.ToString() ?? "").Where(s => s != "").ToList();
            if (approved.Count == 0) return false;
            return MatchesAny(approved, id, uid, kbs);
        }
    }

    public bool IsDeclined(JsonObject update)
    {
        lock (_stateGate)
        {
            var id = update.Str("id");
            var uid = update.Str("update_id");
            var kbs = update.Arr("kb").Select(n => NormKb(n?.ToString() ?? "")).Where(s => s != "").ToHashSet(StringComparer.OrdinalIgnoreCase);
            var declined = _policy.Arr("declined").Select(n => n?.ToString() ?? "").Where(s => s != "").ToList();
            return MatchesAny(declined, id, uid, kbs);
        }
    }

    static bool MatchesAny(List<string> list, string id, string uid, HashSet<string> kbs)
    {
        foreach (var raw in list)
        {
            var item = raw.Trim();
            if (item == "") continue;
            if (item.Equals(id, StringComparison.OrdinalIgnoreCase) || item.Equals(uid, StringComparison.OrdinalIgnoreCase))
                return true;
            var kb = NormKb(item);
            if (kb != "" && kbs.Contains(kb)) return true;
        }
        return false;
    }

    static string NormKb(string s)
    {
        var t = (s ?? "").Trim().ToUpperInvariant();
        if (t.Length == 0) return "";
        if (t.StartsWith("KB")) return t;
        return t.All(char.IsDigit) ? "KB" + t : "";
    }

    // ------------------------------------------------------------------------------------------------ state
    public JsonObject State(bool forNormalUser = false)
    {
        bool pending = CheckPendingRestart();
        lock (_stateGate)
        {
            _pendingRestart = pending;
            var items = new JsonArray();
            foreach (var n in _lastItems.OfType<JsonObject>())
            {
                bool app = IsApproved(n);
                bool dec = IsDeclined(n);
                if (forNormalUser && !app) continue;
                var clone = (JsonObject)n.DeepClone();
                clone["approved"] = app;
                clone["declined"] = dec;
                items.Add(clone);
            }

            var mode = _policy.Str("mode", "ask");
            var ring = _policy.Str("ring", "everyone");
            var (_, user) = Win32.ConsoleUser();
            bool inActiveHours = IsInActiveHours(_policy.Int("active_hours_start", 8), _policy.Int("active_hours_end", 18), DateTime.Now.Hour);

            return new JsonObject
            {
                ["ok"] = true,
                ["busy"] = _busy,
                ["job_kind"] = _jobKind,
                ["phase"] = _jobPhase,
                ["message"] = _jobMessage,
                ["percent"] = _jobPercent,
                ["done"] = _jobDone,
                ["total"] = _jobTotal,
                ["results"] = _jobResults.DeepClone(),
                ["mode"] = mode,
                ["ring"] = ring,
                ["drivers_enabled"] = _policy.Bool("drivers_enabled", true),
                ["active_hours_start"] = _policy.Int("active_hours_start", 8),
                ["active_hours_end"] = _policy.Int("active_hours_end", 18),
                ["in_active_hours"] = inActiveHours,
                ["user_signed_in"] = user != "",
                ["last_search"] = _lastSearchUtc?.ToString("o") ?? "",
                ["pending_restart"] = _pendingRestart,
                ["restart_deadline"] = RestartDeadline?.ToString("o") ?? "",
                ["restart_postponed_until"] = _restartPostponedUntilUtc?.ToString("o") ?? "",
                ["restart_countdown"] = _restartCountdownSeconds.HasValue ? JsonValue.Create(_restartCountdownSeconds.Value) : null,
                ["updates"] = items,
                ["history"] = _history.DeepClone(),
            };
        }
    }

    public JsonObject Summary()
    {
        bool pending = CheckPendingRestart();
        lock (_stateGate)
        {
            _pendingRestart = pending;
            int total = 0, approved = 0, drivers = 0;
            foreach (var n in _lastItems.OfType<JsonObject>())
            {
                total++;
                if (IsApproved(n)) approved++;
                if (n.Str("type") == "driver") drivers++;
            }
            return new JsonObject
            {
                ["busy"] = _busy,
                ["phase"] = _jobPhase,
                ["percent"] = _jobPercent,
                ["pending_count"] = total,
                ["approved_count"] = approved,
                ["driver_count"] = drivers,
                ["pending_restart"] = _pendingRestart,
                ["last_search"] = _lastSearchUtc?.ToString("o") ?? "",
                ["ring"] = _policy.Str("ring", "everyone"),
                ["mode"] = _policy.Str("mode", "ask"),
                ["restart_countdown"] = _restartCountdownSeconds.HasValue ? JsonValue.Create(_restartCountdownSeconds.Value) : null,
            };
        }
    }

    // ------------------------------------------------------------------------------------------------ cancel & restart
    public void Cancel()
    {
        _abortRequested = true;
        try { _activeCts?.Cancel(); } catch { }
    }

    public JsonObject PostponeRestart(int minutes = 60)
    {
        minutes = Math.Clamp(minutes, 15, 24 * 60);
        lock (_stateGate)
        {
            var want = DateTime.UtcNow.AddMinutes(minutes);
            if (RestartDeadline is { } last && want > last)
                want = last;
            if (want <= DateTime.UtcNow)
                return new JsonObject { ["ok"] = false, ["error"] = "The restart deadline has passed and cannot be postponed further." };
            _restartPostponedUntilUtc = want;
            _restartCountdownEndUtc = null;
            _restartCountdownSeconds = null;
            return new JsonObject
            {
                ["ok"] = true,
                ["postponed_until"] = _restartPostponedUntilUtc.Value.ToString("o"),
            };
        }
    }

    public JsonObject RestartNow()
    {
        if (!CheckPendingRestart())
            return new JsonObject { ["ok"] = false, ["error"] = "No restart is waiting right now." };
        try
        {
            using var p = System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("shutdown.exe", "/r /t 15 /c \"Restarting to finish Windows updates.\"")
            {
                CreateNoWindow = true,
                UseShellExecute = false,
            });
            return new JsonObject { ["ok"] = true, ["message"] = "Restarting in 15 seconds." };
        }
        catch (Exception e)
        {
            return new JsonObject { ["ok"] = false, ["error"] = $"Could not start restart: {e.Message}" };
        }
    }

    /// <summary>Called periodically by Worker loop. Never restarts inside active hours or while someone is signed in unless a countdown finishes.</summary>
    public void TickRestartPolicy()
    {
        // Only a restart that Windows Update asks for may ever be forced; other programs leave "pending" marks all the time.
        bool pending = CheckPendingRestart(updatesOnly: true);
        bool doRestart = false;
        lock (_stateGate)
        {
            _updateRestartSinceUtc = pending ? _updateRestartSinceUtc ?? DateTime.UtcNow : null;
            if (!pending)
            {
                _restartCountdownEndUtc = null;
                _restartCountdownSeconds = null;
                return;
            }
            var nowUtc = DateTime.UtcNow;
            var (_, user) = Win32.ConsoleUser();
            bool inActiveHours = IsInActiveHours(_policy.Int("active_hours_start", 8), _policy.Int("active_hours_end", 18), DateTime.Now.Hour);
            bool postponed = _restartPostponedUntilUtc.HasValue && nowUtc < _restartPostponedUntilUtc.Value;
            bool pastDeadline = RestartDeadline is { } last && nowUtc >= last;

            // Never restart by itself inside active hours or while someone is signed in (unless deadline reached and countdown ends).
            if ((inActiveHours || user != "") && !pastDeadline)
            {
                _restartCountdownEndUtc = null;
                _restartCountdownSeconds = null;
                return;
            }
            if (postponed && !pastDeadline)
            {
                _restartCountdownEndUtc = null;
                _restartCountdownSeconds = null;
                return;
            }
            if (_policy.Str("mode", "ask") != "auto" && !pastDeadline)
            {
                _restartCountdownEndUtc = null;
                _restartCountdownSeconds = null;
                return;
            }

            if (!_restartCountdownEndUtc.HasValue)
            {
                _restartCountdownEndUtc = nowUtc.AddSeconds(300); // 5-minute warning countdown the person can postpone until deadline
                _restartCountdownSeconds = 300;
            }
            else
            {
                var remaining = (int)Math.Ceiling((_restartCountdownEndUtc.Value - nowUtc).TotalSeconds);
                if (remaining <= 0)
                {
                    doRestart = true;
                    _restartCountdownEndUtc = null;
                    _restartCountdownSeconds = null;
                }
                else
                {
                    _restartCountdownSeconds = remaining;
                }
            }
        }
        if (doRestart)
        {
            Log.Write("updates: restart countdown finished; restarting PC");
            RestartNow();
        }
    }

    /// <summary>Approved updates install by themselves: outside working hours, or at any time once their deadline has passed. Looks every six hours.</summary>
    public async Task TickAutoInstall()
    {
        if (DateTime.UtcNow < _nextAutoUtc) return;
        bool past, quiet;
        lock (_stateGate)
        {
            if (_policy.Arr("approved").Count == 0) return;
            past = _restartDeadlineUtc is { } d && DateTime.UtcNow >= d;
            quiet = !IsInActiveHours(_policy.Int("active_hours_start", 8), _policy.Int("active_hours_end", 18), DateTime.Now.Hour);
        }
        if (!past && !quiet) return;
        _nextAutoUtc = DateTime.UtcNow.AddHours(6);
        var found = await SearchAsync();
        var ids = found.Arr("updates").OfType<JsonObject>().Where(u => u.Bool("approved")).Select(u => u.Str("id")).ToList();
        if (ids.Count == 0) return;
        Log.Write($"updates: installing {ids.Count} approved update(s)");
        await InstallAsync(ids, requireApproved: true);
    }

    static bool IsInActiveHours(int startHour, int endHour, int currentHour)
    {
        startHour = Math.Clamp(startHour, 0, 23);
        endHour = Math.Clamp(endHour, 0, 23);
        if (startHour == endHour) return false;
        return startHour < endHour
            ? currentHour >= startHour && currentHour < endHour
            : currentHour >= startHour || currentHour < endHour;
    }

    public static bool CheckPendingRestart(bool updatesOnly = false)
    {
        try
        {
            using (var k = Registry.LocalMachine.OpenSubKey(RebootPendingKey, false))
                if (k != null) return true;
            if (!updatesOnly)
            using (var k = Registry.LocalMachine.OpenSubKey(CbsRebootKey, false))
                if (k != null) return true;
            if (!updatesOnly)
            using (var k = Registry.LocalMachine.OpenSubKey(SessionMgrKey, false))
                if (k?.GetValue("PendingFileRenameOperations") is string[] arr && arr.Length > 0) return true;
        }
        catch { }

        try
        {
            var sysInfoType = Type.GetTypeFromProgID("Microsoft.Update.SystemInfo");
            if (sysInfoType != null)
            {
                dynamic? sysInfo = Activator.CreateInstance(sysInfoType);
                if (sysInfo != null)
                {
                    try
                    {
                        bool reboot = Convert.ToBoolean(sysInfo.RebootRequired);
                        if (reboot) return true;
                    }
                    finally
                    {
                        ReleaseCom(sysInfo);
                    }
                }
            }
        }
        catch { }
        return false;
    }

    // ------------------------------------------------------------------------------------------------ STA COM runner
    Task<T> RunSta<T>(Func<CancellationToken, T> work)
    {
        var tcs = new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);
        var cts = new CancellationTokenSource();
        _abortRequested = false;
        _activeCts = cts;

        var thread = new Thread(() =>
        {
            try
            {
                var result = work(cts.Token);
                tcs.SetResult(result);
            }
            catch (Exception e)
            {
                tcs.SetException(e);
            }
            finally
            {
                _activeCts = null;
                cts.Dispose();
            }
        })
        {
            IsBackground = true,
            Name = "NexusUpdatesSTA",
        };
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
        return tcs.Task;
    }

    // ------------------------------------------------------------------------------------------------ search & history
    public async Task<JsonObject> SearchAsync(bool forNormalUser = false)
    {
        if (!await _jobGate.WaitAsync(0))
            return new JsonObject { ["ok"] = false, ["error"] = "Another update job is already running." };

        SetProgress(true, "search", "searching", "Checking Windows Update for software and driver updates.", 10, 0, 0);
        try
        {
            var (items, history, pending) = await RunSta(ct =>
            {
                var sessionType = Type.GetTypeFromProgID("Microsoft.Update.Session")
                    ?? throw new InvalidOperationException("Windows Update COM interface is not available on this PC.");
                dynamic session = Activator.CreateInstance(sessionType)!;
                dynamic? searcher = null;
                dynamic? searchResult = null;
                try
                {
                    searcher = session.CreateUpdateSearcher();
                    searcher.Online = true;
                    dynamic job = searcher.BeginSearch("IsInstalled=0 and IsHidden=0", new WuCallback(), null);
                    while (!Convert.ToBoolean(job.IsCompleted))
                    {
                        if (ct.IsCancellationRequested || _abortRequested)
                        {
                            try { job.RequestAbort(); } catch { }
                            throw new OperationCanceledException("Update search was cancelled.");
                        }
                        Thread.Sleep(250);
                    }
                    searchResult = searcher.EndSearch(job);

                    var found = new JsonArray();
                    int count = Convert.ToInt32(searchResult.Updates.Count);
                    for (int i = 0; i < count; i++)
                    {
                        dynamic u = searchResult.Updates.Item(i);
                        try { found.Add(MapUpdate(u)); }
                        finally { ReleaseCom(u); }
                    }

                    var hist = ReadHistoryCom(searcher, 50);
                    bool reb = CheckPendingRestart();
                    return (found, hist, reb);
                }
                finally
                {
                    ReleaseCom(searchResult);
                    ReleaseCom(searcher);
                    ReleaseCom(session);
                }
            });

            lock (_stateGate)
            {
                _lastItems = items;
                _history = history;
                _lastSearchUtc = DateTime.UtcNow;
                _pendingRestart = pending;
                SaveCache();
            }
            SetProgress(false, "", "idle", $"Found {items.Count} update{(items.Count == 1 ? "" : "s")}.", 100, items.Count, items.Count);
            NotifyState();
            return State(forNormalUser);
        }
        catch (OperationCanceledException)
        {
            SetProgress(false, "", "cancelled", "Search cancelled.", 0, 0, 0);
            return new JsonObject { ["ok"] = false, ["error"] = "Update search was cancelled." };
        }
        catch (Exception e)
        {
            Log.Write($"updates search: {e.Message}");
            SetProgress(false, "", "error", e.Message, 0, 0, 0);
            return new JsonObject { ["ok"] = false, ["error"] = $"Could not search for updates: {e.Message}" };
        }
        finally
        {
            _jobGate.Release();
        }
    }

    public async Task<JsonObject> InstallAsync(List<string> requestedIds, bool requireApproved)
    {
        if (requestedIds.Count == 0)
            return new JsonObject { ["ok"] = false, ["error"] = "Select at least one update to install." };

        if (!await _jobGate.WaitAsync(0))
            return new JsonObject { ["ok"] = false, ["error"] = "Another update job is already running." };

        var wanted = new HashSet<string>(requestedIds.Where(s => !string.IsNullOrWhiteSpace(s)).Select(s => s.Trim()), StringComparer.OrdinalIgnoreCase);
        SetProgress(true, "install", "searching", "Preparing selected updates.", 5, 0, wanted.Count);

        try
        {
            var (outResults, rebootReq, history) = await RunSta(ct =>
            {
                var sessionType = Type.GetTypeFromProgID("Microsoft.Update.Session")
                    ?? throw new InvalidOperationException("Windows Update COM interface is not available on this PC.");
                var collType = Type.GetTypeFromProgID("Microsoft.Update.UpdateColl")
                    ?? throw new InvalidOperationException("Windows Update collection COM interface is not available.");

                dynamic session = Activator.CreateInstance(sessionType)!;
                dynamic? searcher = null;
                dynamic? searchResult = null;
                dynamic? toDownload = Activator.CreateInstance(collType)!;
                dynamic? toInstall = Activator.CreateInstance(collType)!;
                dynamic? downloader = null;
                dynamic? installer = null;
                var outResults = new JsonArray();

                try
                {
                    searcher = session.CreateUpdateSearcher();
                    searcher.Online = true;
                    dynamic sjob = searcher.BeginSearch("IsInstalled=0 and IsHidden=0", new WuCallback(), null);
                    while (!Convert.ToBoolean(sjob.IsCompleted))
                    {
                        if (ct.IsCancellationRequested || _abortRequested)
                        {
                            try { sjob.RequestAbort(); } catch { }
                            throw new OperationCanceledException("Update installation was cancelled.");
                        }
                        Thread.Sleep(250);
                    }
                    searchResult = searcher.EndSearch(sjob);

                    int count = Convert.ToInt32(searchResult.Updates.Count);
                    for (int i = 0; i < count; i++)
                    {
                        dynamic u = searchResult.Updates.Item(i);
                        var mapped = MapUpdate(u);
                        var id = mapped.Str("id");
                        var uid = mapped.Str("update_id");
                        bool match = wanted.Contains(id) || wanted.Contains(uid);
                        if (!match)
                        {
                            ReleaseCom(u);
                            continue;
                        }
                        if (requireApproved && !IsApproved(mapped))
                        {
                            outResults.Add(new JsonObject
                            {
                                ["id"] = id,
                                ["title"] = mapped.Str("title"),
                                ["ok"] = false,
                                ["error"] = "This update has not been approved by IT.",
                            });
                            ReleaseCom(u);
                            continue;
                        }
                        try
                        {
                            if (!Convert.ToBoolean(u.EulaAccepted)) u.AcceptEula();
                        }
                        catch { }
                        if (!Convert.ToBoolean(u.IsDownloaded))
                            toDownload.Add(u);
                        toInstall.Add(u);
                    }

                    int installCount = Convert.ToInt32(toInstall.Count);
                    if (installCount == 0)
                    {
                        return (outResults, false, ReadHistoryCom(searcher, 50));
                    }

                    int dlCount = Convert.ToInt32(toDownload.Count);
                    if (dlCount > 0)
                    {
                        SetProgress(true, "install", "downloading", $"Downloading {dlCount} update{(dlCount == 1 ? "" : "s")}.", 15, 0, installCount);
                        downloader = session.CreateUpdateDownloader();
                        downloader.Updates = toDownload;
                        dynamic djob = downloader.BeginDownload(new WuCallback(), new WuCallback(), null);
                        while (!Convert.ToBoolean(djob.IsCompleted))
                        {
                            if (ct.IsCancellationRequested || _abortRequested)
                            {
                                try { djob.RequestAbort(); } catch { }
                                throw new OperationCanceledException("Download cancelled.");
                            }
                            try
                            {
                                int pct = Convert.ToInt32(djob.GetProgress().PercentComplete);
                                SetProgress(true, "install", "downloading", $"Downloading updates ({pct}%).", 15 + (int)(pct * 0.35), 0, installCount);
                            }
                            catch { }
                            Thread.Sleep(350);
                        }
                        downloader.EndDownload(djob);
                    }

                    SetProgress(true, "install", "installing", $"Installing {installCount} update{(installCount == 1 ? "" : "s")}.", 55, 0, installCount);
                    installer = session.CreateUpdateInstaller();
                    installer.Updates = toInstall;
                    dynamic ijob = installer.BeginInstall(new WuCallback(), new WuCallback(), null);
                    while (!Convert.ToBoolean(ijob.IsCompleted))
                    {
                        if (ct.IsCancellationRequested || _abortRequested)
                        {
                            try { ijob.RequestAbort(); } catch { }
                            throw new OperationCanceledException("Installation cancelled.");
                        }
                        try
                        {
                            var prog = ijob.GetProgress();
                            int pct = Convert.ToInt32(prog.PercentComplete);
                            int idx = Convert.ToInt32(prog.CurrentUpdateIndex);
                            SetProgress(true, "install", "installing", $"Installing update {Math.Min(idx + 1, installCount)} of {installCount} ({pct}%).", 55 + (int)(pct * 0.43), idx, installCount);
                        }
                        catch { }
                        Thread.Sleep(350);
                    }
                    dynamic ires = installer.EndInstall(ijob);
                    bool rebootReq = false;
                    try { rebootReq = Convert.ToBoolean(ires.RebootRequired); } catch { }
                    for (int i = 0; i < installCount; i++)
                    {
                        dynamic u = toInstall.Item(i);
                        dynamic ur = ires.GetUpdateResult(i);
                        int rc = Convert.ToInt32(ur.ResultCode);
                        int hr = Convert.ToInt32(ur.HResult);
                        outResults.Add(new JsonObject
                        {
                            ["id"] = $"{Convert.ToString(u.Identity.UpdateID)}:{Convert.ToInt32(u.Identity.RevisionNumber)}",
                            ["title"] = Convert.ToString(u.Title) ?? "",
                            ["ok"] = rc == 2, // orcSucceeded
                            ["result_code"] = rc,
                            ["hresult"] = $"0x{hr:X8}",
                        });
                        ReleaseCom(ur);
                        ReleaseCom(u);
                    }
                    ReleaseCom(ires);
                    return (outResults, rebootReq, ReadHistoryCom(searcher, 50));
                }
                finally
                {
                    ReleaseCom(installer);
                    ReleaseCom(downloader);
                    ReleaseCom(toInstall);
                    ReleaseCom(toDownload);
                    ReleaseCom(searchResult);
                    ReleaseCom(searcher);
                    ReleaseCom(session);
                }
            });

            lock (_stateGate)
            {
                _jobResults = (JsonArray)outResults.DeepClone();
                _history = history;
                _pendingRestart = rebootReq || CheckPendingRestart();
                SaveCache();
            }
            int succeeded = outResults.OfType<JsonObject>().Count(r => r.Bool("ok"));
            SetProgress(false, "", "done", $"Finished: {succeeded} of {outResults.Count} installed.", 100, succeeded, outResults.Count);
            NotifyState();
            return new JsonObject
            {
                ["ok"] = true,
                ["results"] = outResults,
                ["pending_restart"] = _pendingRestart,
            };
        }
        catch (OperationCanceledException)
        {
            SetProgress(false, "", "cancelled", "Installation cancelled.", 0, 0, 0);
            return new JsonObject { ["ok"] = false, ["error"] = "Installation was cancelled." };
        }
        catch (Exception e)
        {
            Log.Write($"updates install: {e.Message}");
            SetProgress(false, "", "error", e.Message, 0, 0, 0);
            return new JsonObject { ["ok"] = false, ["error"] = $"Could not install updates: {e.Message}" };
        }
        finally
        {
            _jobGate.Release();
        }
    }

    static JsonObject MapUpdate(dynamic u)
    {
        var uid = Convert.ToString(u.Identity.UpdateID) ?? "";
        var rev = Convert.ToInt32(u.Identity.RevisionNumber);
        var kbs = new JsonArray();
        try
        {
            int kbc = Convert.ToInt32(u.KBArticleIDs.Count);
            for (int j = 0; j < kbc; j++)
            {
                var kb = Convert.ToString(u.KBArticleIDs.Item(j)) ?? "";
                if (kb != "") kbs.Add(NormKb(kb));
            }
        }
        catch { }

        int typeVal = 1;
        try { typeVal = Convert.ToInt32(u.Type); } catch { }
        long size = 0;
        try { size = Convert.ToInt64(u.MaxDownloadSize); } catch { }
        bool needsRestart = false;
        try { needsRestart = Convert.ToBoolean(u.InstallationBehavior.RebootBehavior != 0); } catch { }
        bool downloaded = false;
        try { downloaded = Convert.ToBoolean(u.IsDownloaded); } catch { }
        string severity = "";
        try { severity = Convert.ToString(u.MsrcSeverity) ?? ""; } catch { }
        string desc = "";
        try { desc = Convert.ToString(u.Description) ?? ""; } catch { }

        var cats = new JsonArray();
        try
        {
            int cc = Convert.ToInt32(u.Categories.Count);
            for (int j = 0; j < cc; j++)
                cats.Add(Convert.ToString(u.Categories.Item(j).Name) ?? "");
        }
        catch { }

        return new JsonObject
        {
            ["id"] = $"{uid}:{rev}",
            ["update_id"] = uid,
            ["revision"] = rev,
            ["title"] = Convert.ToString(u.Title) ?? "",
            ["kb"] = kbs,
            ["type"] = typeVal == 2 ? "driver" : "software",
            ["severity"] = severity,
            ["size"] = size,
            ["needs_restart"] = needsRestart,
            ["downloaded"] = downloaded,
            ["description"] = desc.Length > 400 ? desc[..400] : desc,
            ["categories"] = cats,
        };
    }

    static JsonArray ReadHistoryCom(dynamic searcher, int max)
    {
        var arr = new JsonArray();
        try
        {
            int total = Convert.ToInt32(searcher.GetTotalHistoryCount());
            int take = Math.Min(total, max);
            if (take <= 0) return arr;
            dynamic hist = searcher.QueryHistory(0, take);
            for (int i = 0; i < take; i++)
            {
                dynamic h = hist.Item(i);
                try
                {
                    int rc = Convert.ToInt32(h.ResultCode);
                    int op = Convert.ToInt32(h.Operation);
                    int hr = Convert.ToInt32(h.HResult);
                    DateTime dt = Convert.ToDateTime(h.Date);
                    string uid = "";
                    try { uid = Convert.ToString(h.UpdateIdentity.UpdateID) ?? ""; } catch { }
                    arr.Add(new JsonObject
                    {
                        ["title"] = Convert.ToString(h.Title) ?? "",
                        ["update_id"] = uid,
                        ["operation"] = op == 2 ? "uninstall" : "install",
                        ["result"] = rc switch { 2 => "succeeded", 3 => "succeeded_with_errors", 4 => "failed", 5 => "aborted", _ => "in_progress" },
                        ["result_code"] = rc,
                        ["hresult"] = $"0x{hr:X8}",
                        ["date"] = dt.ToUniversalTime().ToString("o"),
                    });
                }
                finally { ReleaseCom(h); }
            }
            ReleaseCom(hist);
        }
        catch (Exception e)
        {
            Log.Write($"updates history: {e.Message}");
        }
        return arr;
    }

    static void ReleaseCom(object? obj)
    {
        if (obj != null && Marshal.IsComObject(obj))
        {
            try { Marshal.FinalReleaseComObject(obj); } catch { }
        }
    }

    void SetProgress(bool busy, string kind, string phase, string message, int percent, int done, int total)
    {
        lock (_stateGate)
        {
            _busy = busy;
            _jobKind = kind;
            _jobPhase = phase;
            _jobMessage = message;
            _jobPercent = Math.Clamp(percent, 0, 100);
            _jobDone = done;
            _jobTotal = total;
        }
        NotifyState();
    }

    void NotifyState()
    {
        try { StateChanged?.Invoke(Summary()); } catch { }
    }

    void SaveCache()
    {
        try
        {
            var cache = new JsonObject
            {
                ["last_search"] = _lastSearchUtc?.ToString("o") ?? "",
                ["items"] = _lastItems.DeepClone(),
                ["history"] = _history.DeepClone(),
            };
            File.WriteAllText(Path.Combine(Config.DataDir, "updates-cache.json"), cache.ToJsonString());
        }
        catch { }
    }

    void LoadCache()
    {
        try
        {
            var polRaw = Config.Get("UpdatesPolicyJson");
            if (!string.IsNullOrEmpty(polRaw) && JsonNode.Parse(polRaw) is JsonObject po)
            {
                _policy = po;
                var dl = _policy.Str("deadline");
                _restartDeadlineUtc = DateTimeOffset.TryParse(dl, out var dto) ? dto.UtcDateTime : null;
            }
            var f = Path.Combine(Config.DataDir, "updates-cache.json");
            if (File.Exists(f) && JsonNode.Parse(File.ReadAllText(f)) is JsonObject cache)
            {
                _lastItems = (JsonArray)cache.Arr("items").DeepClone();
                _history = (JsonArray)cache.Arr("history").DeepClone();
                if (DateTimeOffset.TryParse(cache.Str("last_search"), out var ls)) _lastSearchUtc = ls.UtcDateTime;
            }
        }
        catch { }
    }
}
