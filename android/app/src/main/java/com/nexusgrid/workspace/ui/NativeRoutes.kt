package com.nexusgrid.workspace.ui

import android.content.Context
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.unit.dp
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.foundation.gestures.detectTapGestures
import com.nexusgrid.workspace.ui.screens.PeopleScreen
import com.nexusgrid.workspace.ui.screens.TodayScreen

/** What a native screen can do: go back to the previous page, open a dashboard page (native when it exists, else the web page). */
interface NativeNav {
    fun back()
    fun open(path: String)
    /** Run a script in the dashboard page underneath (to share its browser-side state, e.g. the bell's dismissals); [result] gets the JSON-encoded value. */
    fun js(script: String, result: (String?) -> Unit = {})
    /** Leave the native screen for the full web page of [path] (for tools a native screen doesn't have, e.g. editing). */
    fun web(path: String)
}

/** A dashboard page that has a native version. Pages without one keep running in the web view. */
class NativeRoute(val pattern: Regex, val since: String, val screen: @Composable (path: String, nav: NativeNav) -> Unit)

/**
 * The migration registry. To move a page to native: write its screen in ui/screens, add one line here, bump the app version,
 * and log it in /root/nexus-docs/ANDROID-NATIVE-MIGRATION.md. The web page keeps working for browsers and for anyone who turns native screens off.
 */
object NativeRoutes {
    val all: List<NativeRoute> = listOfNotNull(
        NativeRoute(Regex("^/today$"), "batch 1") { _, n -> TodayScreen(n) },
        NativeRoute(Regex("^/people$"), "batch 1") { _, n -> PeopleScreen(n) },
        NativeRoute(Regex("^/inbox$"), "batch 2") { _, n -> com.nexusgrid.workspace.ui.screens.InboxScreen(n) },
        NativeRoute(Regex("^/announcements$"), "batch 2") { _, n -> com.nexusgrid.workspace.ui.screens.AnnouncementsScreen(n) },
        NativeRoute(Regex("^/notes$"), "batch 3") { _, n -> com.nexusgrid.workspace.ui.screens.NotesScreen(n) },
        NativeRoute(Regex("^/leave$"), "batch 3") { _, n -> com.nexusgrid.workspace.ui.screens.LeaveScreen(n) },
        NativeRoute(Regex("^/bookings$"), "batch 4") { _, n -> com.nexusgrid.workspace.ui.screens.BookingsScreen(n) },
        NativeRoute(Regex("^/visitors$"), "batch 4") { _, n -> com.nexusgrid.workspace.ui.screens.VisitorsScreen(n) },
        NativeRoute(Regex("^/birthdays$"), "batch 5") { _, n -> com.nexusgrid.workspace.ui.screens.BirthdaysScreen(n) },
        NativeRoute(Regex("^/polls$"), "batch 5") { _, n -> com.nexusgrid.workspace.ui.screens.PollsScreen(n) },
        NativeRoute(Regex("^/kudos$"), "batch 6") { _, n -> com.nexusgrid.workspace.ui.screens.KudosScreen(n) },
        NativeRoute(Regex("^/ideas$"), "engage") { _, n -> com.nexusgrid.workspace.ui.screens.IdeasScreen(n) },
        NativeRoute(Regex("^/pulse$"), "engage") { _, n -> com.nexusgrid.workspace.ui.screens.PulseScreen(n) },
        NativeRoute(Regex("^/progress$"), "engage") { _, n -> com.nexusgrid.workspace.ui.screens.ProgressScreen(n) },
        NativeRoute(Regex("^/rewards$"), "engage") { _, n -> com.nexusgrid.workspace.ui.screens.RewardsScreen(n) },
        NativeRoute(Regex("^/calendar$"), "batch 6") { _, n -> com.nexusgrid.workspace.ui.screens.CalendarScreen(n) },
        NativeRoute(Regex("^/policies$"), "batch 7") { _, n -> com.nexusgrid.workspace.ui.screens.PoliciesScreen(n) },
        NativeRoute(Regex("^/suggestions$"), "batch 7") { _, n -> com.nexusgrid.workspace.ui.screens.SuggestionsScreen(n) },
        NativeRoute(Regex("^/store$"), "store") { _, n -> com.nexusgrid.workspace.ui.screens.KiloStoreScreen(n) },
        NativeRoute(Regex("^/links$"), "batch 8") { _, n -> com.nexusgrid.workspace.ui.screens.LinksScreen(n) },
        NativeRoute(Regex("^/sites$"), "batch 8") { _, n -> com.nexusgrid.workspace.ui.screens.SitesScreen(n) },
        NativeRoute(Regex("^/my-assets$"), "batch 9") { p, n -> com.nexusgrid.workspace.ui.screens.MyAssetsScreen(p, n) },
        NativeRoute(Regex("^/status$"), "batch 9") { _, n -> com.nexusgrid.workspace.ui.screens.StatusScreen(n) },
        NativeRoute(Regex("^/alerts$"), "batch 10") { _, n -> com.nexusgrid.workspace.ui.screens.AlertsScreen(n) },
        NativeRoute(Regex("^/guides$"), "batch 10") { p, n -> com.nexusgrid.workspace.ui.screens.GuidesScreen(p, n) },
        NativeRoute(Regex("^/translate$"), "batch 11") { p, n -> com.nexusgrid.workspace.ui.screens.TranslateScreen(p, n) },
        NativeRoute(Regex("^/ask$"), "batch 11") { _, n -> com.nexusgrid.workspace.ui.screens.AssistantScreen(n) },
        NativeRoute(Regex("^/push$"), "batch 12") { _, n -> com.nexusgrid.workspace.ui.screens.PushScreen(n) },
        NativeRoute(Regex("^/incidents$"), "batch 12") { _, n -> com.nexusgrid.workspace.ui.screens.IncidentsScreen(n) },
        NativeRoute(Regex("^/checklist$"), "batch 13") { _, n -> com.nexusgrid.workspace.ui.screens.ChecklistScreen(n) },
        NativeRoute(Regex("^/maintenance$"), "batch 13") { _, n -> com.nexusgrid.workspace.ui.screens.MaintenanceScreen(n) },
        NativeRoute(Regex("^/runbooks$"), "batch 14") { p, n -> com.nexusgrid.workspace.ui.screens.RunbooksScreen(p, n) },
        NativeRoute(Regex("^/capacity$"), "batch 14") { _, n -> com.nexusgrid.workspace.ui.screens.CapacityScreen(n) },
        NativeRoute(Regex("^/tasks$"), "batch 15") { p, n -> com.nexusgrid.workspace.ui.screens.TasksScreen(p, n) },
        NativeRoute(Regex("^/logs$"), "batch 15") { _, n -> com.nexusgrid.workspace.ui.screens.LogsScreen(n) },
        NativeRoute(Regex("^/report$"), "batch 16") { _, n -> com.nexusgrid.workspace.ui.screens.EstateReportScreen(n) },
        NativeRoute(Regex("^/toolbox$"), "batch 16") { _, n -> com.nexusgrid.workspace.ui.screens.ToolboxScreen(n) },
        NativeRoute(Regex("^/downloads$"), "batch 17") { _, n -> com.nexusgrid.workspace.ui.screens.DownloadsScreen(n) },
        NativeRoute(Regex("^/docs$"), "batch 17") { p, n -> com.nexusgrid.workspace.ui.screens.WikiScreen(p, n) },
        NativeRoute(Regex("^/reliability$"), "batch 18") { _, n -> com.nexusgrid.workspace.ui.screens.ReliabilityScreen(n) },
        NativeRoute(Regex("^/ecosystem$"), "batch 18") { _, n -> com.nexusgrid.workspace.ui.screens.EcosystemScreen(n) },
        NativeRoute(Regex("^/sso$"), "batch 19") { _, n -> com.nexusgrid.workspace.ui.screens.SsoScreen(n) },
        NativeRoute(Regex("^/gateway$"), "batch 19") { _, n -> com.nexusgrid.workspace.ui.screens.GatewayScreen(n) },
        NativeRoute(Regex("^/automations$"), "batch 20") { _, n -> com.nexusgrid.workspace.ui.screens.AutomationsScreen(n) },
        NativeRoute(Regex("^/documents$"), "batch 20") { p, n -> com.nexusgrid.workspace.ui.screens.DocumentsScreen(p, n) },
        NativeRoute(Regex("^/speed$"), "batch 21") { _, n -> com.nexusgrid.workspace.ui.screens.SpeedScreen(n) },
        NativeRoute(Regex("^/executive$"), "batch 21") { _, n -> com.nexusgrid.workspace.ui.screens.ExecutiveScreen(n) },
        NativeRoute(Regex("^/compliance$"), "batch 22") { _, n -> com.nexusgrid.workspace.ui.screens.ComplianceScreen(n) },
        NativeRoute(Regex("^/devices(/[^/]+)?$"), "batch 22") { p, n -> com.nexusgrid.workspace.ui.screens.DevicesScreen(p, n) },
        NativeRoute(Regex("^/people/[^/]+$"), "batch 23") { p, n -> com.nexusgrid.workspace.ui.screens.PersonScreen(p, n) },
        NativeRoute(Regex("^/android$"), "batch 23") { _, n -> if (!com.nexusgrid.workspace.BuildConfig.PLAIN) com.nexusgrid.workspace.ui.screens.AndroidAppsScreen(n)
            else androidx.compose.runtime.LaunchedEffect(Unit) { com.nexusgrid.workspace.ui.kit.PageClose.home?.invoke() } },                    // the phone's own app list belongs to the launcher; the normal app goes Home
        NativeRoute(Regex("^/tickets$"), "batch 24") { p, n -> com.nexusgrid.workspace.ui.screens.TicketsScreen(p, n) },
        NativeRoute(Regex("^/erp$"), "batch 24") { _, n -> com.nexusgrid.workspace.ui.screens.ErpScreen(n) },
        NativeRoute(Regex("^/billing$"), "batch 25") { _, n -> com.nexusgrid.workspace.ui.screens.BillingScreen(n) },
        NativeRoute(Regex("^/asset-confirm$"), "batch 25") { p, n -> com.nexusgrid.workspace.ui.screens.AssetConfirmScreen(p, n) },
        NativeRoute(Regex("^/infrastructure$"), "batch 26") { _, n -> com.nexusgrid.workspace.ui.screens.InfraMapScreen(n) },
        NativeRoute(Regex("^/taskmanager$"), "batch 26") { _, n -> com.nexusgrid.workspace.ui.screens.TaskManagerScreen(n) },
        NativeRoute(Regex("^/(explorer|files)$"), "batch 27/65") { p, n -> com.nexusgrid.workspace.ui.screens.FilesScreen(p, n) },
        NativeRoute(Regex("^/cctv$"), "batch 27") { _, n -> com.nexusgrid.workspace.ui.screens.CctvScreen(n) },
        NativeRoute(Regex("^/onboarding$"), "batch 28") { _, n -> com.nexusgrid.workspace.ui.screens.OnboardingScreen(n) },
        NativeRoute(Regex("^/offboarding$"), "batch 28") { p, n -> com.nexusgrid.workspace.ui.screens.OffboardingScreen(p, n) },
        NativeRoute(Regex("^/control$"), "batch 29") { p, n -> com.nexusgrid.workspace.ui.screens.ControlHubScreen(n, android.net.Uri.parse("http://x$p").getQueryParameter("cat") ?: "all") },
        NativeRoute(Regex("^/appcenter$"), "batch 29") { _, n -> com.nexusgrid.workspace.ui.screens.AppCenterScreen(n) },
        NativeRoute(Regex("^/manage(/users)?$"), "batch 30") { _, n -> com.nexusgrid.workspace.ui.screens.AdminPeopleScreen(n) },
        NativeRoute(Regex("^/manage/system$"), "batch 30") { _, n -> com.nexusgrid.workspace.ui.screens.AdminSystemScreen(n) },
        NativeRoute(Regex("^/manage/rules(-table)?$"), "batch 31") { _, n -> com.nexusgrid.workspace.ui.screens.PermissionsScreen(n) },
        NativeRoute(Regex("^/manage/rules-classic$"), "batch 31") { _, n -> com.nexusgrid.workspace.ui.screens.ClassicPermissionsScreen(n) },
        NativeRoute(Regex("^/manage/launcher$"), "batch 32") { _, n -> com.nexusgrid.workspace.ui.screens.LauncherDevicesScreen(n) },
        NativeRoute(Regex("^/t/[A-Za-z0-9_-]+$"), "batch 33") { p, n -> com.nexusgrid.workspace.ui.screens.DeptTabScreen(p, n) },
        NativeRoute(Regex("^/manage/layouts$"), "batch 33") { _, n -> com.nexusgrid.workspace.ui.screens.LayoutsScreen(n) },
        // batches 34–39: every IT console (/consoles/<area>), drawn natively from the web's own console specs via the page's GA_CON bridge (screens/ConsoleScreen.kt)
        // batches 40–41: the dashboard Home itself (the full web Home — 3D, Live Ops, music — stays one tap away)
        NativeRoute(Regex("^/estate3d$"), "batch 57") { _, n -> com.nexusgrid.workspace.ui.screens.Estate3DScreen(n) },
        // batch 61: the last web pages (app 2.27.0) — after this the app never shows the web dashboard
        NativeRoute(Regex("^/travel$"), "batch 61") { _, n -> com.nexusgrid.workspace.ui.screens.TravelScreen(n) },
        NativeRoute(Regex("^/data-explorer$"), "batch 61") { _, n -> com.nexusgrid.workspace.ui.screens.DataExplorerScreen(n) },
        NativeRoute(Regex("^/manage/access$"), "batch 61") { _, n -> com.nexusgrid.workspace.ui.screens.AccessGroupsScreen(n) },
        NativeRoute(Regex("^/infra3d$"), "batch 61") { _, n -> com.nexusgrid.workspace.ui.screens.Infra3DScreen(n) },
        NativeRoute(Regex("^/consoles/cctv$"), "batch 61") { _, n -> com.nexusgrid.workspace.ui.screens.CctvScreen(n) },
        // batch 62: add a Google Play app to company devices (shared from the Play Store)
        NativeRoute(Regex("^/mdm/add-app$"), "batch 62") { p, n -> com.nexusgrid.workspace.ui.screens.PlayAddScreen(p, n) },
        NativeRoute(Regex("^/manage/launcher-screen$"), "batch 63") { p, n -> com.nexusgrid.workspace.ui.screens.ScreenViewScreen(p, n) },
        NativeRoute(Regex("^/manage/launcher-map$"), "batch 63") { p, n -> com.nexusgrid.workspace.ui.screens.NexusMapScreen(p, n) },
        NativeRoute(Regex("^/manage/launcher-enrol$"), "batch 63") { _, n -> com.nexusgrid.workspace.ui.screens.EnrolQrScreen(n) },
        NativeRoute(Regex("^/requests$"), "batch 60") { p, n -> com.nexusgrid.workspace.ui.screens.RequestsScreen(n, p) },
        NativeRoute(Regex("^/requests/[^/]+$"), "batch 60") { p, n -> com.nexusgrid.workspace.ui.screens.RequestDetailScreen(p, n) },
        NativeRoute(Regex("^/manage/workflows$"), "batch 60") { _, n -> com.nexusgrid.workspace.ui.screens.WorkflowsScreen(n) },
        NativeRoute(Regex("^/my-hr$"), "batch 60") { _, n -> com.nexusgrid.workspace.ui.screens.MyHrScreen(n) },
        NativeRoute(Regex("^/hr$"), "batch 60") { _, n -> com.nexusgrid.workspace.ui.screens.HrDeskScreen(n) },
        NativeRoute(Regex("^/team$"), "batch 60") { _, n -> com.nexusgrid.workspace.ui.screens.TeamScreen(n) },
        NativeRoute(Regex("^/attendance$"), "batch 60") { _, n -> com.nexusgrid.workspace.ui.screens.AttendanceScreen(n) },
        NativeRoute(Regex("^/shift$"), "batch 60") { _, n -> com.nexusgrid.workspace.ui.screens.ShiftScreen(n) },
        NativeRoute(Regex("^/expiry$"), "batch 60") { _, n -> com.nexusgrid.workspace.ui.screens.ExpiryScreen(n) },
        NativeRoute(Regex("^/fleet$"), "batch 60") { _, n -> com.nexusgrid.workspace.ui.screens.FleetScreen(n) },
        NativeRoute(Regex("^/stores$"), "batch 60") { _, n -> com.nexusgrid.workspace.ui.screens.StoresScreen(n) },
        NativeRoute(Regex("^/training$"), "batch 60") { _, n -> com.nexusgrid.workspace.ui.screens.TrainingScreen(n) },
        NativeRoute(Regex("^/meetings$"), "batch 60") { _, n -> com.nexusgrid.workspace.ui.screens.MeetingsScreen(n) },
        NativeRoute(Regex("^/$"), "batches 40-41") { _, n -> com.nexusgrid.workspace.ui.screens.DashHomeScreen(n) },
        NativeRoute(Regex("^/consoles/(?!cctv$)[A-Za-z0-9_-]+$"), "batches 34-39") { p, n -> com.nexusgrid.workspace.ui.screens.ConsoleScreen(p, n) },
    )

    private var prefs: android.content.SharedPreferences? = null
    private val on = androidx.compose.runtime.mutableStateOf(true)        // observed by MainActivity (Off = the whole web dashboard again)
    fun init(ctx: Context) { prefs = ctx.getSharedPreferences("native_screens", 0); on.value = prefs?.getBoolean("on", true) ?: true }
    var enabled: Boolean
        get() = on.value
        set(v) { on.value = v; prefs?.edit()?.putBoolean("on", v)?.apply() }

    fun find(path: String): NativeRoute? = if (!enabled) null else all.firstOrNull { it.pattern.matches(path.substringBefore('?').trimEnd('/').ifEmpty { "/" }) }
    fun patterns(): List<String> = if (enabled) all.map { it.pattern.pattern } else emptyList()
}

/** Shows the native screen for [path] above the dashboard (which stays loaded underneath, so going back is instant). */
@Composable
fun NativeHost(path: String?, nav: NativeNav) {
    val route = path?.let { NativeRoutes.find(it) }
    val p = com.nexusgrid.workspace.ui.kit.G.p
    // Full: slide + fade; Light effects / Lite smoothness: a quick fade only (same rule as the web page)
    val quick = androidx.compose.animation.core.tween<Float>(90)
    AnimatedVisibility(route != null,
        enter = if (p.motion) slideInHorizontally { it / 3 } + fadeIn() else fadeIn(quick),
        exit = if (p.motion) slideOutHorizontally { it / 3 } + fadeOut() else fadeOut(quick)) {
        if (route != null && path != null) {
            BackHandler(enabled = !com.nexusgrid.workspace.BuildConfig.PLAIN || path != "/") { nav.back() }      // the normal app closes with Back on Home
            // The native screen covers the web dashboard underneath: it must catch every touch itself. Without this, a tap on any part
            // that isn't a button (a card's background, a title, empty space) fell through to the web page below and opened whatever
            // was under the finger there (on Home: Alerts, Tasks…).
            androidx.compose.foundation.layout.Box(Modifier.fillMaxSize().pointerInput(Unit) { detectTapGestures { } }) {
                com.nexusgrid.workspace.ui.kit.GBackdrop()                               // the dashboard wallpaper (or plain theme background)
                // the web's size setting (Compact … Huge) scales native pages the same way it scales web pages
                val d = androidx.compose.ui.platform.LocalDensity.current
                androidx.compose.runtime.CompositionLocalProvider(androidx.compose.ui.platform.LocalDensity provides
                        androidx.compose.ui.unit.Density(d.density * p.scale, d.fontScale)) {
                    androidx.compose.foundation.layout.Box(Modifier.fillMaxSize().safeDrawingPadding()) {
                        NativeChrome(path, nav) { androidx.compose.runtime.key(path.substringBefore('?')) { route.screen(path, nav) } }          // top bar, bottom bar, side menu, search (the web shell)
                        com.nexusgrid.workspace.ui.kit.GToastHost(Modifier.align(androidx.compose.ui.Alignment.BottomCenter).padding(bottom = 64.dp))
                    }
                }
            }
        }
    }
}
