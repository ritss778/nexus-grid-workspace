// NEXUS-GRID Sign-In Credential Provider V2 (ICredentialProvider + ICredentialProviderCredential2).
// Wraps the ready-made Overlay window and hands Negotiate credentials to Windows LogonUI.
// Never registers a credential provider filter and never logs user names or passwords.
#define NOMINMAX
#include "guid.h"
#include "overlay.h"
#include "uac.h"

#include <credentialprovider.h>
#include <lm.h>
#include <ntsecapi.h>
#include <shlwapi.h>
#include <unknwn.h>
#include <wincred.h>
#include <wtsapi32.h>

#include <atomic>
#include <cstring>
#include <memory>
#include <mutex>
#include <new>
#include <string>

namespace {

HINSTANCE g_hInst = nullptr;
std::atomic<LONG> g_dllRefCount{0};

constexpr DWORD FID_TITLE    = 0;
constexpr DWORD FID_USERNAME = 1;
constexpr DWORD FID_PASSWORD = 2;
constexpr DWORD FID_SUBMIT   = 3;
constexpr DWORD FID_COUNT    = 4;

constexpr DWORD MAX_CONSECUTIVE_FAILS = 3;

void ZeroWString(std::wstring& s) noexcept {
    if (!s.empty()) {
        SecureZeroMemory(&s[0], s.size() * sizeof(wchar_t));
        s.clear();
    }
}

DWORD ReadRegDword(const wchar_t* name, DWORD defaultValue) noexcept {
    DWORD val = defaultValue;
    DWORD size = sizeof(val);
    LONG rc = RegGetValueW(
        HKEY_LOCAL_MACHINE,
        NEXUS_SIGNIN_REG_KEY,
        name,
        RRF_RT_REG_DWORD,
        nullptr,
        &val,
        &size);
    return (rc == ERROR_SUCCESS) ? val : defaultValue;
}

void WriteRegDword(const wchar_t* name, DWORD value) noexcept {
    HKEY key = nullptr;
    if (RegCreateKeyExW(
            HKEY_LOCAL_MACHINE,
            NEXUS_SIGNIN_REG_KEY,
            0,
            nullptr,
            0,
            KEY_SET_VALUE,
            nullptr,
            &key,
            nullptr) == ERROR_SUCCESS) {
        RegSetValueExW(key, name, 0, REG_DWORD, reinterpret_cast<const BYTE*>(&value), sizeof(value));
        RegCloseKey(key);
    }
}

bool IsProviderDisabled() noexcept {
    if (GetSystemMetrics(SM_REMOTESESSION) != 0) {
        return true;
    }
    if (GetSystemMetrics(SM_CLEANBOOT) != 0) {
        return true;
    }
    if (ReadRegDword(L"Off", 0) == 1) {
        return true;
    }
    if (ReadRegDword(L"Fails", 0) >= MAX_CONSECUTIVE_FAILS) {
        return true;
    }
    return false;
}

std::wstring GetLocalComputerName() {
    DWORD size = 0;
    GetComputerNameExW(ComputerNameNetBIOS, nullptr, &size);
    if (size == 0) {
        return L"";
    }
    std::wstring buf(size, L'\0');
    if (GetComputerNameExW(ComputerNameNetBIOS, &buf[0], &size)) {
        buf.resize(size);
        return buf;
    }
    return L"";
}

std::wstring GetJoinedDomainName() {
    // Try NetGetJoinInformation first.
    LPWSTR joinName = nullptr;
    NETSETUP_JOIN_STATUS joinStatus = NetSetupUnknownStatus;
    if (NetGetJoinInformation(nullptr, &joinName, &joinStatus) == NERR_Success) {
        std::wstring result;
        if (joinStatus == NetSetupDomainName && joinName != nullptr && joinName[0] != L'\0') {
            result = joinName;
        }
        if (joinName != nullptr) {
            NetApiBufferFree(joinName);
        }
        if (!result.empty()) {
            return result;
        }
    }

    // Fallback to LsaQueryInformationPolicy(PolicyDnsDomainInformation).
    LSA_OBJECT_ATTRIBUTES oa{};
    LSA_HANDLE policy = nullptr;
    if (LsaOpenPolicy(nullptr, &oa, POLICY_VIEW_LOCAL_INFORMATION, &policy) == STATUS_SUCCESS && policy != nullptr) {
        PVOID rawInfo = nullptr;
        std::wstring result;
        if (LsaQueryInformationPolicy(policy, PolicyDnsDomainInformation, &rawInfo) == STATUS_SUCCESS && rawInfo != nullptr) {
            auto* dns = static_cast<POLICY_DNS_DOMAIN_INFO*>(rawInfo);
            if (dns->Sid != nullptr && dns->Name.Buffer != nullptr && dns->Name.Length > 0) {
                result.assign(dns->Name.Buffer, dns->Name.Length / sizeof(wchar_t));
            }
            LsaFreeMemory(rawInfo);
        }
        LsaClose(policy);
        if (!result.empty()) {
            return result;
        }
    }

    // Final fallback: local computer name.
    return GetLocalComputerName();
}

void ParseUserAndDomain(const std::wstring& input, std::wstring& outDomain, std::wstring& outUser) {
    outDomain.clear();
    outUser.clear();

    const size_t slash = input.find(L'\\');
    if (slash != std::wstring::npos) {
        outDomain = input.substr(0, slash);
        outUser = input.substr(slash + 1);
        if (outDomain == L".") {
            outDomain = GetLocalComputerName();
        }
        return;
    }

    if (input.find(L'@') != std::wstring::npos) {
        // UPN form: keep LogonDomainName empty and pass name@domain as UserName.
        outUser = input;
        return;
    }

    outDomain = GetJoinedDomainName();
    outUser = input;
}

bool ProtectPasswordIfNeeded(const std::wstring& plain, std::wstring& outProtected) {
    outProtected.clear();
    if (plain.empty()) {
        return true;
    }
    std::wstring copy = plain;
    const DWORD cchWithNull = static_cast<DWORD>(copy.size() + 1);

    CRED_PROTECTION_TYPE protType = CredUnprotected;
    if (CredIsProtectedW(&copy[0], &protType) && protType != CredUnprotected) {
        outProtected = copy;
        ZeroWString(copy);
        return true;
    }

    DWORD needed = 0;
    BOOL ok = CredProtectW(FALSE, &copy[0], cchWithNull, nullptr, &needed, &protType);
    if (!ok && GetLastError() == ERROR_INSUFFICIENT_BUFFER && needed > 0) {
        std::wstring protectedBuf(needed, L'\0');
        DWORD written = needed;
        if (CredProtectW(FALSE, &copy[0], cchWithNull, &protectedBuf[0], &written, &protType)) {
            if (written > 0 && written <= protectedBuf.size()) {
                protectedBuf.resize(written);
            }
            while (!protectedBuf.empty() && protectedBuf.back() == L'\0') {
                protectedBuf.pop_back();
            }
            outProtected = protectedBuf;
            ZeroWString(protectedBuf);
            ZeroWString(copy);
            return true;
        }
        ZeroWString(protectedBuf);
    }

    // If CredProtectW is unavailable here, fall back to the original string.
    outProtected = copy;
    ZeroWString(copy);
    return true;
}

HRESULT LookupNegotiatePackage(ULONG* outPackage) noexcept {
    if (!outPackage) {
        return E_INVALIDARG;
    }
    *outPackage = 0;

    HANDLE lsa = nullptr;
    NTSTATUS status = LsaConnectUntrusted(&lsa);
    if (status < 0 || lsa == nullptr) {
        return HRESULT_FROM_NT(status);
    }

    static char kNegotiate[] = "Negotiate";
    LSA_STRING pkgName{};
    pkgName.Buffer = kNegotiate;
    pkgName.Length = static_cast<USHORT>(sizeof(kNegotiate) - 1);
    pkgName.MaximumLength = static_cast<USHORT>(sizeof(kNegotiate));

    ULONG pkgId = 0;
    status = LsaLookupAuthenticationPackage(lsa, &pkgName, &pkgId);
    LsaDeregisterLogonProcess(lsa);

    if (status < 0) {
        return HRESULT_FROM_NT(status);
    }
    *outPackage = pkgId;
    return S_OK;
}

HRESULT PackKerbInteractiveUnlockLogon(
    bool isUnlock,
    const std::wstring& domain,
    const std::wstring& user,
    const std::wstring& password,
    BYTE** outBuf,
    ULONG* outSize) noexcept {
    if (!outBuf || !outSize) {
        return E_INVALIDARG;
    }
    *outBuf = nullptr;
    *outSize = 0;

    if (domain.size() > 0x7FFEu || user.size() > 0x7FFEu || password.size() > 0x7FFEu) {
        return E_INVALIDARG;
    }

    const size_t domBytes = domain.size() * sizeof(wchar_t);
    const size_t userBytes = user.size() * sizeof(wchar_t);
    const size_t passBytes = password.size() * sizeof(wchar_t);

    const size_t domAlloc = domBytes > 0 ? domBytes + sizeof(wchar_t) : 0;
    const size_t userAlloc = userBytes > 0 ? userBytes + sizeof(wchar_t) : 0;
    const size_t passAlloc = passBytes > 0 ? passBytes + sizeof(wchar_t) : 0;

    const size_t headerSize = sizeof(KERB_INTERACTIVE_UNLOCK_LOGON);
    const size_t offDom = headerSize;
    const size_t offUser = offDom + domAlloc;
    const size_t offPass = offUser + userAlloc;
    const size_t totalSize = offPass + passAlloc;

    if (totalSize > 0xFFFFFFFFu || domAlloc > 0xFFFFu || userAlloc > 0xFFFFu || passAlloc > 0xFFFFu) {
        return E_INVALIDARG;
    }

    BYTE* buf = static_cast<BYTE*>(CoTaskMemAlloc(totalSize));
    if (!buf) {
        return E_OUTOFMEMORY;
    }
    ZeroMemory(buf, totalSize);

    auto* kiul = reinterpret_cast<KERB_INTERACTIVE_UNLOCK_LOGON*>(buf);
    kiul->Logon.MessageType = isUnlock ? KerbWorkstationUnlockLogon : KerbInteractiveLogon;
    kiul->LogonId.LowPart = 0;
    kiul->LogonId.HighPart = 0;

    if (domBytes > 0) {
        memcpy(buf + offDom, domain.data(), domBytes);
        kiul->Logon.LogonDomainName.Length = static_cast<USHORT>(domBytes);
        kiul->Logon.LogonDomainName.MaximumLength = static_cast<USHORT>(domAlloc);
        kiul->Logon.LogonDomainName.Buffer = reinterpret_cast<PWSTR>(static_cast<ULONG_PTR>(offDom));
    }

    if (userBytes > 0) {
        memcpy(buf + offUser, user.data(), userBytes);
        kiul->Logon.UserName.Length = static_cast<USHORT>(userBytes);
        kiul->Logon.UserName.MaximumLength = static_cast<USHORT>(userAlloc);
        kiul->Logon.UserName.Buffer = reinterpret_cast<PWSTR>(static_cast<ULONG_PTR>(offUser));
    }

    if (passBytes > 0) {
        memcpy(buf + offPass, password.data(), passBytes);
        kiul->Logon.Password.Length = static_cast<USHORT>(passBytes);
        kiul->Logon.Password.MaximumLength = static_cast<USHORT>(passAlloc);
        kiul->Logon.Password.Buffer = reinterpret_cast<PWSTR>(static_cast<ULONG_PTR>(offPass));
    }

    *outBuf = buf;
    *outSize = static_cast<ULONG>(totalSize);
    return S_OK;
}

bool IsPasswordChangeStatus(NTSTATUS status, NTSTATUS substatus) noexcept {
    if (status == STATUS_PASSWORD_EXPIRED || status == STATUS_PASSWORD_MUST_CHANGE) {
        return true;
    }
    if (status == STATUS_ACCOUNT_RESTRICTION &&
        (substatus == STATUS_PASSWORD_EXPIRED || substatus == STATUS_PASSWORD_MUST_CHANGE)) {
        return true;
    }
    return false;
}

std::wstring FriendlyStatusMessage(NTSTATUS status, NTSTATUS substatus) {
    if (IsPasswordChangeStatus(status, substatus)) {
        return L"Your password needs to be changed.";
    }

    if (status == STATUS_LOGON_FAILURE) {
        return L"That name or password is not right. Try again.";
    }
    if (status == STATUS_WRONG_PASSWORD || status == STATUS_NO_SUCH_USER) {
        return L"That name or password is not right. Try again.";
    }

    const NTSTATUS effective = (status == STATUS_ACCOUNT_RESTRICTION && substatus != 0) ? substatus : status;
    switch (effective) {
    case STATUS_ACCOUNT_DISABLED:
        return L"This account is turned off. Please ask your administrator.";
    case STATUS_ACCOUNT_LOCKED_OUT:
        return L"This account is locked after too many tries. Please wait or ask your administrator.";
    case STATUS_INVALID_LOGON_HOURS:
        return L"You cannot sign in at this time of day.";
    case STATUS_INVALID_WORKSTATION:
        return L"You are not allowed to sign in on this computer.";
    case STATUS_ACCOUNT_EXPIRED:
        return L"This account has expired. Please ask your administrator.";
    case STATUS_ACCOUNT_RESTRICTION:
        return L"This account cannot sign in right now. Please ask your administrator.";
    case STATUS_LOGON_TYPE_NOT_GRANTED:
        return L"You are not allowed to sign in on this computer.";
    case STATUS_NO_LOGON_SERVERS:
    case STATUS_DOMAIN_CONTROLLER_NOT_FOUND:
    case STATUS_NETLOGON_NOT_STARTED:
    case STATUS_NETWORK_UNREACHABLE:
    case STATUS_TRUSTED_DOMAIN_FAILURE:
    case STATUS_TRUSTED_RELATIONSHIP_FAILURE:
        return L"Could not reach the sign-in server. Check the network and try again.";
    case STATUS_TIME_DIFFERENCE_AT_DC:
        return L"This computer's clock does not match the server. Please ask your administrator.";
    default:
        return L"Sign-in did not work. Please try again.";
    }
}

// Admin rights ("allow this app to change this PC?"): KILO stands in front of Windows' own window on its protected desktop. No credential is
// offered to Windows here: what is typed goes into Windows' own fields. Whatever cannot be read is never covered.
struct Typed { std::wstring user, pass; };

DWORD WINAPI AskGive(void* v) {
    std::unique_ptr<Typed> t(static_cast<Typed*>(v));
    Uac::Join();
    const bool ok = Uac::Give(t->user, t->pass);
    ZeroWString(t->pass);
    std::wstring why;
    if (!ok) { Overlay::Hide(); return 0; }          // the window has changed: let the person see it
    if (Uac::Refused(why, 60000)) {
        Overlay::Result(false, why.empty() ? L"That name or password is not right, or the account is not an administrator." : why);
    }
    return 0;                                        // allowed: Windows closes its window and this process
}

// An administrator who is signed in themself finds their name filled in. Windows keeps a second, full token for such a person.
std::wstring SignedInAdmin() {
    std::wstring out; HANDLE tok = nullptr; DWORD ses = 0, n = 0;
    if (!ProcessIdToSessionId(GetCurrentProcessId(), &ses) || !WTSQueryUserToken(ses, &tok)) { return out; }
    TOKEN_ELEVATION_TYPE type = TokenElevationTypeDefault; BYTE buf[512]; wchar_t name[256], dom[256]; DWORD nn = 256, nd = 256; SID_NAME_USE use;
    if (GetTokenInformation(tok, TokenElevationType, &type, sizeof type, &n) && type != TokenElevationTypeDefault &&
        GetTokenInformation(tok, TokenUser, buf, sizeof buf, &n) && LookupAccountSidW(nullptr, reinterpret_cast<TOKEN_USER*>(buf)->User.Sid, name, &nn, dom, &nd, &use)) {
        out = std::wstring(dom) + L"\\" + name;
    }
    CloseHandle(tok);
    return out;
}

DWORD WINAPI AskMain(void*) {
    Uac::Join();
    WriteRegDword(L"AskFails", ReadRegDword(L"AskFails", 0) + 1);
    OverlayHost host{};
    host.submit = [](const std::wstring& u, const std::wstring& p) {
        WriteRegDword(L"AskFails", 0);
        Overlay::Taken();
        auto* t = new Typed{ u, p };
        HANDLE h = CreateThread(nullptr, 0, AskGive, t, 0, nullptr);
        if (h) { CloseHandle(h); } else { ZeroWString(t->pass); delete t; Overlay::Hide(); }
    };
    host.deny = [] {
        WriteRegDword(L"AskFails", 0);
        HANDLE h = CreateThread(nullptr, 0, [](void*) -> DWORD {
            Uac::Join();
            if (!Uac::Press(false)) { Overlay::Hide(); }
            return 0;
        }, nullptr, 0, nullptr);
        if (h) { CloseHandle(h); } else { Overlay::Hide(); }
    };
    host.other = [] { WriteRegDword(L"AskFails", 0); };
    host.alive = [] { WriteRegDword(L"AskFails", 0); };
    if (!Overlay::StartAsk(g_hInst, host, false)) {
        return 0;
    }
    Uac::Ask a;
    if (!Uac::Read(a, 5000)) {
        Uac::Note(L"not readable: Windows' own window stays");
        Overlay::Stop();
        return 0;
    }
    if (a.account.empty()) { a.account = SignedInAdmin(); }
    OverlayAsk o;
    o.program = a.program; o.publisher = a.publisher; o.place = a.place; o.known = a.known; o.account = a.account;
    Overlay::Ask(o);
    return 0;
}

void StartAskOnce() noexcept {
    static std::atomic<bool> begun{false};
    if (GetSystemMetrics(SM_REMOTESESSION) != 0 || GetSystemMetrics(SM_CLEANBOOT) != 0 || ReadRegDword(L"Off", 0) == 1 ||
        ReadRegDword(L"AskOff", 0) == 1 || ReadRegDword(L"AskFails", 0) >= MAX_CONSECUTIVE_FAILS || begun.exchange(true)) {
        return;
    }
    HMODULE self = nullptr;                          // Windows may let go of this file while KILO is still on screen
    GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_PIN, reinterpret_cast<LPCWSTR>(&StartAskOnce), &self);
    if (HANDLE h = CreateThread(nullptr, 0, AskMain, nullptr, 0, nullptr)) {
        CloseHandle(h);
    }
}

class NexusProvider;

class NexusCredential final : public ICredentialProviderCredential2 {
public:
    explicit NexusCredential(NexusProvider* provider);
    ~NexusCredential();

    // IUnknown
    IFACEMETHODIMP QueryInterface(REFIID riid, void** ppv) override;
    IFACEMETHODIMP_(ULONG) AddRef() override;
    IFACEMETHODIMP_(ULONG) Release() override;

    // ICredentialProviderCredential
    IFACEMETHODIMP Advise(ICredentialProviderCredentialEvents* pcpce) override;
    IFACEMETHODIMP UnAdvise() override;
    IFACEMETHODIMP SetSelected(BOOL* pbAutoLogon) override;
    IFACEMETHODIMP SetDeselected() override;
    IFACEMETHODIMP GetFieldState(DWORD dwFieldID, CREDENTIAL_PROVIDER_FIELD_STATE* pcpfs, CREDENTIAL_PROVIDER_FIELD_INTERACTIVE_STATE* pcpfis) override;
    IFACEMETHODIMP GetStringValue(DWORD dwFieldID, LPWSTR* ppwsz) override;
    IFACEMETHODIMP GetBitmapValue(DWORD dwFieldID, HBITMAP* phbmp) override;
    IFACEMETHODIMP GetCheckboxValue(DWORD dwFieldID, BOOL* pbChecked, LPWSTR* ppwszLabel) override;
    IFACEMETHODIMP GetSubmitButtonValue(DWORD dwFieldID, DWORD* pdwAdjacentTo) override;
    IFACEMETHODIMP GetComboBoxValueCount(DWORD dwFieldID, DWORD* pcItems, DWORD* pdwSelectedItem) override;
    IFACEMETHODIMP GetComboBoxValueAt(DWORD dwFieldID, DWORD dwItem, LPWSTR* ppwszItem) override;
    IFACEMETHODIMP SetStringValue(DWORD dwFieldID, LPCWSTR pwz) override;
    IFACEMETHODIMP SetCheckboxValue(DWORD dwFieldID, BOOL bChecked) override;
    IFACEMETHODIMP SetComboBoxSelectedValue(DWORD dwFieldID, DWORD dwSelectedItem) override;
    IFACEMETHODIMP CommandLinkClicked(DWORD dwFieldID) override;
    IFACEMETHODIMP GetSerialization(
        CREDENTIAL_PROVIDER_GET_SERIALIZATION_RESPONSE* pcpgsr,
        CREDENTIAL_PROVIDER_CREDENTIAL_SERIALIZATION* pcpcs,
        LPWSTR* ppwszOptionalStatusText,
        CREDENTIAL_PROVIDER_STATUS_ICON* pcpsiOptionalStatusIcon) override;
    IFACEMETHODIMP ReportResult(
        NTSTATUS ntsStatus,
        NTSTATUS ntsSubstatus,
        LPWSTR* ppwszOptionalStatusText,
        CREDENTIAL_PROVIDER_STATUS_ICON* pcpsiOptionalStatusIcon) override;

    // ICredentialProviderCredential2
    IFACEMETHODIMP GetUserSid(LPWSTR* ppwszSid) override;

    void ClearBuffers() noexcept;

private:
    std::atomic<LONG> refCount_{1};
    NexusProvider* provider_ = nullptr;
    ICredentialProviderCredentialEvents* credEvents_ = nullptr;
    std::mutex mutex_;
    std::wstring userText_;
    std::wstring passText_;
};

class NexusProvider final : public ICredentialProvider {
public:
    NexusProvider();
    ~NexusProvider();

    // IUnknown
    IFACEMETHODIMP QueryInterface(REFIID riid, void** ppv) override;
    IFACEMETHODIMP_(ULONG) AddRef() override;
    IFACEMETHODIMP_(ULONG) Release() override;

    // ICredentialProvider
    IFACEMETHODIMP SetUsageScenario(CREDENTIAL_PROVIDER_USAGE_SCENARIO cpus, DWORD dwFlags) override;
    IFACEMETHODIMP SetSerialization(const CREDENTIAL_PROVIDER_CREDENTIAL_SERIALIZATION* pcpcs) override;
    IFACEMETHODIMP Advise(ICredentialProviderEvents* pcpe, UINT_PTR upAdviseContext) override;
    IFACEMETHODIMP UnAdvise() override;
    IFACEMETHODIMP GetFieldDescriptorCount(DWORD* pdwCount) override;
    IFACEMETHODIMP GetFieldDescriptorAt(DWORD dwIndex, CREDENTIAL_PROVIDER_FIELD_DESCRIPTOR** ppcpfd) override;
    IFACEMETHODIMP GetCredentialCount(DWORD* pdwCount, DWORD* pdwDefault, BOOL* pbAutoLogonWithDefault) override;
    IFACEMETHODIMP GetCredentialAt(DWORD dwIndex, ICredentialProviderCredential** ppcpc) override;

    // Helpers called by NexusCredential
    bool IsUnlockScenario() const noexcept;
    void EnsureOverlayRunning() noexcept;
    void OnPasswordChangeNeeded() noexcept;
    bool ConsumePendingCredentials(std::wstring& outUser, std::wstring& outPass);

private:
    void OnOverlaySubmit(const std::wstring& user, const std::wstring& pass);
    void OnOverlayOther();
    void OnOverlayAlive();
    void ClearPendingLocked() noexcept;

    struct OverlayCallbackGuard {
        std::mutex m;
        NexusProvider* provider = nullptr;
    };

    std::atomic<LONG> refCount_{1};
    mutable std::mutex mutex_;
    CREDENTIAL_PROVIDER_USAGE_SCENARIO cpus_ = CPUS_INVALID;
    bool disabled_ = false;
    bool otherChosen_ = false;
    bool overlayStarted_ = false;
    bool autoLogonPending_ = false;
    std::wstring pendingUser_;
    std::wstring pendingPass_;
    ICredentialProviderEvents* events_ = nullptr;
    UINT_PTR adviseContext_ = 0;
    NexusCredential* credential_ = nullptr;
    std::shared_ptr<OverlayCallbackGuard> overlayGuard_;
};

// ---------------- NexusCredential ----------------

NexusCredential::NexusCredential(NexusProvider* provider) : provider_(provider) {
    g_dllRefCount.fetch_add(1, std::memory_order_relaxed);
    if (provider_) {
        provider_->AddRef();
    }
}

NexusCredential::~NexusCredential() {
    ClearBuffers();
    if (credEvents_) {
        credEvents_->Release();
        credEvents_ = nullptr;
    }
    if (provider_) {
        provider_->Release();
        provider_ = nullptr;
    }
    g_dllRefCount.fetch_sub(1, std::memory_order_relaxed);
}

void NexusCredential::ClearBuffers() noexcept {
    std::lock_guard<std::mutex> lock(mutex_);
    ZeroWString(passText_);
    userText_.clear();
}

IFACEMETHODIMP NexusCredential::QueryInterface(REFIID riid, void** ppv) {
    try {
        if (!ppv) {
            return E_INVALIDARG;
        }
        *ppv = nullptr;
        if (IsEqualIID(riid, IID_IUnknown) ||
            IsEqualIID(riid, NEXUS_IID_ICredentialProviderCredential) ||
            IsEqualIID(riid, NEXUS_IID_ICredentialProviderCredential2)) {
            *ppv = static_cast<ICredentialProviderCredential2*>(this);
            AddRef();
            return S_OK;
        }
        return E_NOINTERFACE;
    } catch (...) {
        return E_FAIL;
    }
}

IFACEMETHODIMP_(ULONG) NexusCredential::AddRef() {
    return static_cast<ULONG>(refCount_.fetch_add(1, std::memory_order_relaxed) + 1);
}

IFACEMETHODIMP_(ULONG) NexusCredential::Release() {
    LONG ref = refCount_.fetch_sub(1, std::memory_order_acq_rel) - 1;
    if (ref == 0) {
        delete this;
    }
    return static_cast<ULONG>(ref);
}

IFACEMETHODIMP NexusCredential::Advise(ICredentialProviderCredentialEvents* pcpce) {
    try {
        std::lock_guard<std::mutex> lock(mutex_);
        if (credEvents_) {
            credEvents_->Release();
            credEvents_ = nullptr;
        }
        credEvents_ = pcpce;
        if (credEvents_) {
            credEvents_->AddRef();
        }
        return S_OK;
    } catch (...) {
        return E_FAIL;
    }
}

IFACEMETHODIMP NexusCredential::UnAdvise() {
    try {
        std::lock_guard<std::mutex> lock(mutex_);
        if (credEvents_) {
            credEvents_->Release();
            credEvents_ = nullptr;
        }
        return S_OK;
    } catch (...) {
        return E_FAIL;
    }
}

IFACEMETHODIMP NexusCredential::SetSelected(BOOL* pbAutoLogon) {
    try {
        if (pbAutoLogon) {
            *pbAutoLogon = FALSE;
        }
        if (provider_) {
            provider_->EnsureOverlayRunning();
        }
        return S_OK;
    } catch (...) {
        return E_FAIL;
    }
}

IFACEMETHODIMP NexusCredential::SetDeselected() {
    return S_OK;
}

IFACEMETHODIMP NexusCredential::GetFieldState(
    DWORD dwFieldID,
    CREDENTIAL_PROVIDER_FIELD_STATE* pcpfs,
    CREDENTIAL_PROVIDER_FIELD_INTERACTIVE_STATE* pcpfis) {
    try {
        if (!pcpfs || !pcpfis) {
            return E_INVALIDARG;
        }
        switch (dwFieldID) {
        case FID_TITLE:
            *pcpfs = CPFS_DISPLAY_IN_BOTH;
            *pcpfis = CPFIS_NONE;
            return S_OK;
        case FID_USERNAME:
            *pcpfs = CPFS_DISPLAY_IN_SELECTED_TILE;
            *pcpfis = CPFIS_FOCUSED;
            return S_OK;
        case FID_PASSWORD:
        case FID_SUBMIT:
            *pcpfs = CPFS_DISPLAY_IN_SELECTED_TILE;
            *pcpfis = CPFIS_NONE;
            return S_OK;
        default:
            return E_INVALIDARG;
        }
    } catch (...) {
        return E_FAIL;
    }
}

IFACEMETHODIMP NexusCredential::GetStringValue(DWORD dwFieldID, LPWSTR* ppwsz) {
    try {
        if (!ppwsz) {
            return E_INVALIDARG;
        }
        *ppwsz = nullptr;
        std::lock_guard<std::mutex> lock(mutex_);
        switch (dwFieldID) {
        case FID_TITLE:
            return SHStrDupW(NEXUS_SIGNIN_NAME, ppwsz);
        case FID_USERNAME:
            return SHStrDupW(userText_.c_str(), ppwsz);
        case FID_PASSWORD:
            return SHStrDupW(L"", ppwsz);
        case FID_SUBMIT:
            return SHStrDupW(L"Sign in", ppwsz);
        default:
            return E_INVALIDARG;
        }
    } catch (...) {
        return E_FAIL;
    }
}

IFACEMETHODIMP NexusCredential::GetBitmapValue(DWORD, HBITMAP* phbmp) {
    try {
        if (!phbmp) {
            return E_INVALIDARG;
        }
        *phbmp = nullptr;
        return E_NOTIMPL;
    } catch (...) {
        return E_FAIL;
    }
}

IFACEMETHODIMP NexusCredential::GetCheckboxValue(DWORD, BOOL*, LPWSTR*) {
    return E_NOTIMPL;
}

IFACEMETHODIMP NexusCredential::GetSubmitButtonValue(DWORD dwFieldID, DWORD* pdwAdjacentTo) {
    try {
        if (!pdwAdjacentTo) {
            return E_INVALIDARG;
        }
        if (dwFieldID != FID_SUBMIT) {
            return E_INVALIDARG;
        }
        *pdwAdjacentTo = FID_PASSWORD;
        return S_OK;
    } catch (...) {
        return E_FAIL;
    }
}

IFACEMETHODIMP NexusCredential::GetComboBoxValueCount(DWORD, DWORD*, DWORD*) {
    return E_NOTIMPL;
}

IFACEMETHODIMP NexusCredential::GetComboBoxValueAt(DWORD, DWORD, LPWSTR*) {
    return E_NOTIMPL;
}

IFACEMETHODIMP NexusCredential::SetStringValue(DWORD dwFieldID, LPCWSTR pwz) {
    try {
        if (!pwz) {
            return E_INVALIDARG;
        }
        std::lock_guard<std::mutex> lock(mutex_);
        if (dwFieldID == FID_USERNAME) {
            userText_ = pwz;
            return S_OK;
        }
        if (dwFieldID == FID_PASSWORD) {
            ZeroWString(passText_);
            passText_ = pwz;
            return S_OK;
        }
        return E_INVALIDARG;
    } catch (...) {
        return E_FAIL;
    }
}

IFACEMETHODIMP NexusCredential::SetCheckboxValue(DWORD, BOOL) {
    return E_NOTIMPL;
}

IFACEMETHODIMP NexusCredential::SetComboBoxSelectedValue(DWORD, DWORD) {
    return E_NOTIMPL;
}

IFACEMETHODIMP NexusCredential::CommandLinkClicked(DWORD) {
    return E_NOTIMPL;
}

IFACEMETHODIMP NexusCredential::GetSerialization(
    CREDENTIAL_PROVIDER_GET_SERIALIZATION_RESPONSE* pcpgsr,
    CREDENTIAL_PROVIDER_CREDENTIAL_SERIALIZATION* pcpcs,
    LPWSTR* ppwszOptionalStatusText,
    CREDENTIAL_PROVIDER_STATUS_ICON* pcpsiOptionalStatusIcon) {
    std::wstring rawUser;
    std::wstring rawPass;
    std::wstring domain;
    std::wstring user;
    std::wstring protectedPass;
    try {
        if (!pcpgsr || !pcpcs) {
            return E_INVALIDARG;
        }
        *pcpgsr = CPGSR_NO_CREDENTIAL_NOT_FINISHED;
        ZeroMemory(pcpcs, sizeof(*pcpcs));
        if (ppwszOptionalStatusText) {
            *ppwszOptionalStatusText = nullptr;
        }
        if (pcpsiOptionalStatusIcon) {
            *pcpsiOptionalStatusIcon = CPSI_NONE;
        }

        // Prefer credentials submitted from the overlay; fall back to standard tile fields.
        bool haveCreds = provider_ && provider_->ConsumePendingCredentials(rawUser, rawPass);
        if (!haveCreds) {
            std::lock_guard<std::mutex> lock(mutex_);
            rawUser = userText_;
            rawPass = passText_;
            ZeroWString(passText_);
        }

        if (rawUser.empty() || rawPass.empty()) {
            ZeroWString(rawPass);
            if (ppwszOptionalStatusText) {
                SHStrDupW(L"Type your user name and password.", ppwszOptionalStatusText);
            }
            if (pcpsiOptionalStatusIcon) {
                *pcpsiOptionalStatusIcon = CPSI_WARNING;
            }
            return S_OK;
        }

        Overlay::Taken();
        ULONG authPackage = 0;
        HRESULT hr = LookupNegotiatePackage(&authPackage);
        if (FAILED(hr)) {
            ZeroWString(rawPass);
            Overlay::Result(false, L"Sign-in is not available right now. Please try again.");
            return hr;
        }

        ParseUserAndDomain(rawUser, domain, user);
        ProtectPasswordIfNeeded(rawPass, protectedPass);
        ZeroWString(rawPass);

        BYTE* packed = nullptr;
        ULONG packedSize = 0;
        const bool isUnlock = provider_ && provider_->IsUnlockScenario();
        hr = PackKerbInteractiveUnlockLogon(isUnlock, domain, user, protectedPass, &packed, &packedSize);
        ZeroWString(protectedPass);
        if (FAILED(hr)) {
            Overlay::Result(false, L"Sign-in did not work. Please try again.");
            return hr;
        }

        pcpcs->ulAuthenticationPackage = authPackage;
        pcpcs->clsidCredentialProvider = CLSID_NexusSignIn;
        pcpcs->cbSerialization = packedSize;
        pcpcs->rgbSerialization = packed;
        *pcpgsr = CPGSR_RETURN_CREDENTIAL_FINISHED;
        return S_OK;
    } catch (...) {
        ZeroWString(rawPass);
        ZeroWString(protectedPass);
        return E_FAIL;
    }
}

IFACEMETHODIMP NexusCredential::ReportResult(
    NTSTATUS ntsStatus,
    NTSTATUS ntsSubstatus,
    LPWSTR* ppwszOptionalStatusText,
    CREDENTIAL_PROVIDER_STATUS_ICON* pcpsiOptionalStatusIcon) {
    try {
        if (ppwszOptionalStatusText) {
            *ppwszOptionalStatusText = nullptr;
        }
        if (pcpsiOptionalStatusIcon) {
            *pcpsiOptionalStatusIcon = CPSI_NONE;
        }

        if (ntsStatus >= 0) {
            Overlay::Result(true, L"");
            return S_OK;
        }

        const std::wstring message = FriendlyStatusMessage(ntsStatus, ntsSubstatus);
        if (IsPasswordChangeStatus(ntsStatus, ntsSubstatus)) {
            // Let Windows' own password-change screen take over.
            if (provider_) {
                provider_->OnPasswordChangeNeeded();
            }
            Overlay::Hide();
            if (ppwszOptionalStatusText) {
                SHStrDupW(message.c_str(), ppwszOptionalStatusText);
            }
            if (pcpsiOptionalStatusIcon) {
                *pcpsiOptionalStatusIcon = CPSI_WARNING;
            }
            return S_OK;
        }

        Overlay::Result(false, message);
        if (ppwszOptionalStatusText) {
            SHStrDupW(message.c_str(), ppwszOptionalStatusText);
        }
        if (pcpsiOptionalStatusIcon) {
            *pcpsiOptionalStatusIcon = CPSI_ERROR;
        }
        return S_OK;
    } catch (...) {
        return E_FAIL;
    }
}

IFACEMETHODIMP NexusCredential::GetUserSid(LPWSTR* ppwszSid) {
    try {
        if (!ppwszSid) {
            return E_INVALIDARG;
        }
        *ppwszSid = nullptr;
        return S_FALSE;
    } catch (...) {
        return E_FAIL;
    }
}

// ---------------- NexusProvider ----------------

NexusProvider::NexusProvider() {
    g_dllRefCount.fetch_add(1, std::memory_order_relaxed);
}

NexusProvider::~NexusProvider() {
    UnAdvise();
    if (credential_) {
        credential_->Release();
        credential_ = nullptr;
    }
    ClearPendingLocked();
    g_dllRefCount.fetch_sub(1, std::memory_order_relaxed);
}

void NexusProvider::ClearPendingLocked() noexcept {
    ZeroWString(pendingPass_);
    pendingUser_.clear();
    autoLogonPending_ = false;
}

bool NexusProvider::IsUnlockScenario() const noexcept {
    std::lock_guard<std::mutex> lock(mutex_);
    return cpus_ == CPUS_UNLOCK_WORKSTATION;
}

void NexusProvider::OnPasswordChangeNeeded() noexcept {
    NexusCredential* cred = nullptr;
    {
        std::lock_guard<std::mutex> lock(mutex_);
        otherChosen_ = true;
        ClearPendingLocked();
        if (credential_) {
            cred = credential_;
            cred->AddRef();
        }
    }
    if (cred) {
        cred->ClearBuffers();
        cred->Release();
    }
}

bool NexusProvider::ConsumePendingCredentials(std::wstring& outUser, std::wstring& outPass) {
    std::lock_guard<std::mutex> lock(mutex_);
    if (pendingUser_.empty() && pendingPass_.empty()) {
        return false;
    }
    outUser = pendingUser_;
    outPass = pendingPass_;
    ClearPendingLocked();
    return true;
}

void NexusProvider::OnOverlaySubmit(const std::wstring& user, const std::wstring& pass) {
    OnOverlayAlive();        // someone signed in with it, so it works: a quick sign-in must not count as a failed start
    ICredentialProviderEvents* events = nullptr;
    UINT_PTR ctx = 0;
    try {
        {
            std::lock_guard<std::mutex> lock(mutex_);
            ZeroWString(pendingPass_);
            pendingUser_ = user;
            pendingPass_ = pass;
            autoLogonPending_ = true;
            if (events_) {
                events = events_;
                events->AddRef();
                ctx = adviseContext_;
            }
        }
        if (events) {
            events->CredentialsChanged(ctx);
            events->Release();
        }
    } catch (...) {
        if (events) {
            events->Release();
        }
    }
}

void NexusProvider::OnOverlayOther() {
    try {
        NexusCredential* cred = nullptr;
        {
            std::lock_guard<std::mutex> lock(mutex_);
            otherChosen_ = true;
            ClearPendingLocked();
            if (credential_) {
                cred = credential_;
                cred->AddRef();
            }
        }
        if (cred) {
            cred->ClearBuffers();
            cred->Release();
        }
    } catch (...) {
    }
}

void NexusProvider::OnOverlayAlive() {
    WriteRegDword(L"Fails", 0);
}

void NexusProvider::EnsureOverlayRunning() noexcept {
    try {
        bool needStart = false;
        bool needShow = false;
        bool isUnlock = false;
        {
            std::lock_guard<std::mutex> lock(mutex_);
            if (disabled_ || otherChosen_) {
                return;
            }
            if (cpus_ != CPUS_LOGON && cpus_ != CPUS_UNLOCK_WORKSTATION) {
                return;
            }
            isUnlock = (cpus_ == CPUS_UNLOCK_WORKSTATION);
            if (!overlayStarted_) {
                needStart = true;
            } else {
                needShow = true;
            }
        }

        if (needStart) {
            // Bump the safety counter before starting the overlay; alive() resets it to 0.
            const DWORD fails = ReadRegDword(L"Fails", 0);
            const DWORD nextFails = fails + 1;
            WriteRegDword(L"Fails", nextFails);

            // Detachable guard ensures late overlay callbacks cannot touch a destroyed provider.
            auto guard = std::make_shared<OverlayCallbackGuard>();
            guard->provider = this;
            {
                std::lock_guard<std::mutex> lock(mutex_);
                overlayGuard_ = guard;
            }

            auto acquireProvider = [guard]() -> NexusProvider* {
                std::lock_guard<std::mutex> lock(guard->m);
                if (guard->provider) {
                    guard->provider->AddRef();
                }
                return guard->provider;
            };

            OverlayHost host{};
            host.submit = [acquireProvider](const std::wstring& u, const std::wstring& p) {
                if (NexusProvider* self = acquireProvider()) {
                    self->OnOverlaySubmit(u, p);
                    self->Release();
                }
            };
            host.other = [acquireProvider]() {
                if (NexusProvider* self = acquireProvider()) {
                    self->OnOverlayOther();
                    self->Release();
                }
            };
            host.alive = [acquireProvider]() {
                if (NexusProvider* self = acquireProvider()) {
                    self->OnOverlayAlive();
                    self->Release();
                }
            };

            if (Overlay::Start(g_hInst, host, isUnlock, false)) {
                std::lock_guard<std::mutex> lock(mutex_);
                overlayStarted_ = true;
            } else {
                {
                    std::lock_guard<std::mutex> glock(guard->m);
                    guard->provider = nullptr;
                }
                std::lock_guard<std::mutex> lock(mutex_);
                if (overlayGuard_ == guard) {
                    overlayGuard_.reset();
                }
                if (nextFails >= MAX_CONSECUTIVE_FAILS) {
                    disabled_ = true;
                }
            }
        } else if (needShow) {
            Overlay::Show();
        }
    } catch (...) {
    }
}

IFACEMETHODIMP NexusProvider::QueryInterface(REFIID riid, void** ppv) {
    try {
        if (!ppv) {
            return E_INVALIDARG;
        }
        *ppv = nullptr;
        if (IsEqualIID(riid, IID_IUnknown) || IsEqualIID(riid, NEXUS_IID_ICredentialProvider)) {
            *ppv = static_cast<ICredentialProvider*>(this);
            AddRef();
            return S_OK;
        }
        return E_NOINTERFACE;
    } catch (...) {
        return E_FAIL;
    }
}

IFACEMETHODIMP_(ULONG) NexusProvider::AddRef() {
    return static_cast<ULONG>(refCount_.fetch_add(1, std::memory_order_relaxed) + 1);
}

IFACEMETHODIMP_(ULONG) NexusProvider::Release() {
    LONG ref = refCount_.fetch_sub(1, std::memory_order_acq_rel) - 1;
    if (ref == 0) {
        delete this;
    }
    return static_cast<ULONG>(ref);
}

IFACEMETHODIMP NexusProvider::SetUsageScenario(CREDENTIAL_PROVIDER_USAGE_SCENARIO cpus, DWORD) {
    try {
        switch (cpus) {
        case CPUS_LOGON:
        case CPUS_UNLOCK_WORKSTATION: {
            bool hadEvents = false;
            {
                std::lock_guard<std::mutex> lock(mutex_);
                cpus_ = cpus;
                otherChosen_ = false;
                ClearPendingLocked();
                disabled_ = IsProviderDisabled();
                hadEvents = (events_ != nullptr);
            }
            if (!disabled_ && hadEvents) {
                EnsureOverlayRunning();
            }
            return S_OK;
        }
        case CPUS_CREDUI:
            if (Uac::Here()) {
                StartAskOnce();
            }
            return E_NOTIMPL;
        case CPUS_CHANGE_PASSWORD:
        case CPUS_PLAP:
            return E_NOTIMPL;
        default:
            return E_INVALIDARG;
        }
    } catch (...) {
        return E_FAIL;
    }
}

IFACEMETHODIMP NexusProvider::SetSerialization(const CREDENTIAL_PROVIDER_CREDENTIAL_SERIALIZATION*) {
    return E_NOTIMPL;
}

IFACEMETHODIMP NexusProvider::Advise(ICredentialProviderEvents* pcpe, UINT_PTR upAdviseContext) {
    try {
        {
            std::lock_guard<std::mutex> lock(mutex_);
            if (events_) {
                events_->Release();
                events_ = nullptr;
            }
            events_ = pcpe;
            if (events_) {
                events_->AddRef();
            }
            adviseContext_ = upAdviseContext;
            disabled_ = IsProviderDisabled();
        }
        EnsureOverlayRunning();
        return S_OK;
    } catch (...) {
        return E_FAIL;
    }
}

IFACEMETHODIMP NexusProvider::UnAdvise() {
    try {
        bool stopOverlay = false;
        ICredentialProviderEvents* oldEvents = nullptr;
        std::shared_ptr<OverlayCallbackGuard> guard;
        {
            std::lock_guard<std::mutex> lock(mutex_);
            oldEvents = events_;
            events_ = nullptr;
            adviseContext_ = 0;
            ClearPendingLocked();
            stopOverlay = overlayStarted_;
            overlayStarted_ = false;
            guard = std::move(overlayGuard_);
        }
        if (guard) {
            std::lock_guard<std::mutex> glock(guard->m);
            guard->provider = nullptr;
        }
        if (stopOverlay) {
            Overlay::Stop();
        }
        if (oldEvents) {
            oldEvents->Release();
        }
        return S_OK;
    } catch (...) {
        return E_FAIL;
    }
}

IFACEMETHODIMP NexusProvider::GetFieldDescriptorCount(DWORD* pdwCount) {
    try {
        if (!pdwCount) {
            return E_INVALIDARG;
        }
        *pdwCount = FID_COUNT;
        return S_OK;
    } catch (...) {
        return E_FAIL;
    }
}

IFACEMETHODIMP NexusProvider::GetFieldDescriptorAt(DWORD dwIndex, CREDENTIAL_PROVIDER_FIELD_DESCRIPTOR** ppcpfd) {
    try {
        if (!ppcpfd) {
            return E_INVALIDARG;
        }
        *ppcpfd = nullptr;

        CREDENTIAL_PROVIDER_FIELD_TYPE type = CPFT_LARGE_TEXT;
        const wchar_t* label = L"";
        switch (dwIndex) {
        case FID_TITLE:
            type = CPFT_LARGE_TEXT;
            label = NEXUS_SIGNIN_NAME;
            break;
        case FID_USERNAME:
            type = CPFT_EDIT_TEXT;
            label = L"User name";
            break;
        case FID_PASSWORD:
            type = CPFT_PASSWORD_TEXT;
            label = L"Password";
            break;
        case FID_SUBMIT:
            type = CPFT_SUBMIT_BUTTON;
            label = L"Sign in";
            break;
        default:
            return E_INVALIDARG;
        }

        auto* fd = static_cast<CREDENTIAL_PROVIDER_FIELD_DESCRIPTOR*>(CoTaskMemAlloc(sizeof(CREDENTIAL_PROVIDER_FIELD_DESCRIPTOR)));
        if (!fd) {
            return E_OUTOFMEMORY;
        }
        fd->dwFieldID = dwIndex;
        fd->cpft = type;
        fd->guidFieldType = GUID_NULL;
        fd->pszLabel = nullptr;

        HRESULT hr = SHStrDupW(label, &fd->pszLabel);
        if (FAILED(hr)) {
            CoTaskMemFree(fd);
            return hr;
        }

        *ppcpfd = fd;
        return S_OK;
    } catch (...) {
        return E_FAIL;
    }
}

IFACEMETHODIMP NexusProvider::GetCredentialCount(DWORD* pdwCount, DWORD* pdwDefault, BOOL* pbAutoLogonWithDefault) {
    try {
        if (!pdwCount || !pdwDefault || !pbAutoLogonWithDefault) {
            return E_INVALIDARG;
        }
        std::lock_guard<std::mutex> lock(mutex_);
        if (disabled_) {
            *pdwCount = 0;
            *pdwDefault = CREDENTIAL_PROVIDER_NO_DEFAULT;
            *pbAutoLogonWithDefault = FALSE;
            return S_OK;
        }
        *pdwCount = 1;
        *pdwDefault = 0;
        if (autoLogonPending_) {
            *pbAutoLogonWithDefault = TRUE;
            autoLogonPending_ = false;
        } else {
            *pbAutoLogonWithDefault = FALSE;
        }
        return S_OK;
    } catch (...) {
        return E_FAIL;
    }
}

IFACEMETHODIMP NexusProvider::GetCredentialAt(DWORD dwIndex, ICredentialProviderCredential** ppcpc) {
    try {
        if (!ppcpc) {
            return E_INVALIDARG;
        }
        *ppcpc = nullptr;
        std::lock_guard<std::mutex> lock(mutex_);
        if (disabled_ || dwIndex != 0) {
            return E_INVALIDARG;
        }
        if (!credential_) {
            credential_ = new (std::nothrow) NexusCredential(this);
            if (!credential_) {
                return E_OUTOFMEMORY;
            }
        }
        return credential_->QueryInterface(NEXUS_IID_ICredentialProviderCredential, reinterpret_cast<void**>(ppcpc));
    } catch (...) {
        return E_FAIL;
    }
}

// ---------------- IClassFactory ----------------

class NexusClassFactory final : public IClassFactory {
public:
    NexusClassFactory() {
        g_dllRefCount.fetch_add(1, std::memory_order_relaxed);
    }
    ~NexusClassFactory() {
        g_dllRefCount.fetch_sub(1, std::memory_order_relaxed);
    }

    IFACEMETHODIMP QueryInterface(REFIID riid, void** ppv) override {
        try {
            if (!ppv) {
                return E_INVALIDARG;
            }
            *ppv = nullptr;
            if (IsEqualIID(riid, IID_IUnknown) || IsEqualIID(riid, IID_IClassFactory)) {
                *ppv = static_cast<IClassFactory*>(this);
                AddRef();
                return S_OK;
            }
            return E_NOINTERFACE;
        } catch (...) {
            return E_FAIL;
        }
    }

    IFACEMETHODIMP_(ULONG) AddRef() override {
        return static_cast<ULONG>(refCount_.fetch_add(1, std::memory_order_relaxed) + 1);
    }

    IFACEMETHODIMP_(ULONG) Release() override {
        LONG ref = refCount_.fetch_sub(1, std::memory_order_acq_rel) - 1;
        if (ref == 0) {
            delete this;
        }
        return static_cast<ULONG>(ref);
    }

    IFACEMETHODIMP CreateInstance(IUnknown* pUnkOuter, REFIID riid, void** ppv) override {
        try {
            if (!ppv) {
                return E_INVALIDARG;
            }
            *ppv = nullptr;
            if (pUnkOuter != nullptr) {
                return CLASS_E_NOAGGREGATION;
            }
            auto* provider = new (std::nothrow) NexusProvider();
            if (!provider) {
                return E_OUTOFMEMORY;
            }
            HRESULT hr = provider->QueryInterface(riid, ppv);
            provider->Release();
            return hr;
        } catch (...) {
            return E_FAIL;
        }
    }

    IFACEMETHODIMP LockServer(BOOL fLock) override {
        if (fLock) {
            g_dllRefCount.fetch_add(1, std::memory_order_relaxed);
        } else {
            g_dllRefCount.fetch_sub(1, std::memory_order_relaxed);
        }
        return S_OK;
    }

private:
    std::atomic<LONG> refCount_{1};
};

} // namespace

// ---------------- DLL exports ----------------

BOOL APIENTRY DllMain(HINSTANCE hInstance, DWORD reason, LPVOID) {
    if (reason == DLL_PROCESS_ATTACH) {
        g_hInst = hInstance;
        DisableThreadLibraryCalls(hInstance);
    }
    return TRUE;
}

STDAPI DllCanUnloadNow() {
    return g_dllRefCount.load(std::memory_order_acquire) == 0 ? S_OK : S_FALSE;
}

STDAPI DllGetClassObject(REFCLSID rclsid, REFIID riid, LPVOID* ppv) {
    try {
        if (!ppv) {
            return E_INVALIDARG;
        }
        *ppv = nullptr;
        if (!IsEqualCLSID(rclsid, CLSID_NexusSignIn)) {
            return CLASS_E_CLASSNOTAVAILABLE;
        }
        auto* factory = new (std::nothrow) NexusClassFactory();
        if (!factory) {
            return E_OUTOFMEMORY;
        }
        HRESULT hr = factory->QueryInterface(riid, ppv);
        factory->Release();
        return hr;
    } catch (...) {
        return E_FAIL;
    }
}
