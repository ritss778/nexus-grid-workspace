#include "uac.h"
#include <uiautomation.h>
#include <initguid.h>
#include <vector>
#include <cstdio>

DEFINE_GUID(CLSID_CUIA, 0xff48dba4, 0x60ef, 0x4201, 0xaa, 0x87, 0x54, 0x10, 0x3e, 0xef, 0x59, 0x4e);
DEFINE_GUID(IID_IUIA, 0x30cbe57d, 0xd9d0, 0x452a, 0xab, 0x13, 0x7a, 0xc5, 0xac, 0x48, 0x25, 0xee);

namespace {
struct Item { int type; std::wstring id, name, cls; IUIAutomationElement* e; };
std::wstring Str(BSTR b) { std::wstring s = b ? b : L""; if (b) SysFreeString(b); return s; }
BOOL CALLBACK Mine(HWND w, LPARAM l) { DWORD p = 0; GetWindowThreadProcessId(w, &p); wchar_t c[96] = L""; GetClassNameW(w, c, 96); if (p == GetCurrentProcessId() && IsWindowVisible(w) && wcscmp(c, L"NexusSignIn")) ((std::vector<HWND>*)l)->push_back(w); return TRUE; }
std::vector<Item> Tree(IUIAutomation* a) {
    std::vector<HWND> ws; std::vector<Item> r; EnumDesktopWindows(GetThreadDesktop(GetCurrentThreadId()), Mine, (LPARAM)&ws); IUIAutomationCondition* c = nullptr; a->CreateTrueCondition(&c); if (!c) return r;
    for (HWND w : ws) { wchar_t cn[96] = L""; GetClassNameW(w, cn, 96); Uac::Note(std::wstring(L"window ") + cn); IUIAutomationElement* root = nullptr; if (a->ElementFromHandle(w, &root) != S_OK || !root) continue; IUIAutomationElementArray* all = nullptr; root->FindAll(TreeScope_Subtree, c, &all); int n = 0; if (all) all->get_Length(&n);
        for (int i = 0; i < n; i++) { IUIAutomationElement* e = nullptr; if (all->GetElement(i, &e) != S_OK || !e) continue; Item t{ 0, L"", L"", L"", e }; CONTROLTYPEID ty = 0; e->get_CurrentControlType(&ty); t.type = ty; BSTR b = nullptr; if (e->get_CurrentAutomationId(&b) == S_OK) t.id = Str(b); b = nullptr; if (e->get_CurrentName(&b) == S_OK) t.name = Str(b); b = nullptr; if (e->get_CurrentClassName(&b) == S_OK) t.cls = Str(b); r.push_back(t); }
        if (all) all->Release(); root->Release(); }
    c->Release(); return r;
}
template <class F> bool With(F f) { HRESULT co = CoInitializeEx(nullptr, COINIT_MULTITHREADED); IUIAutomation* a = nullptr; bool r = false; HRESULT h = CoCreateInstance(CLSID_CUIA, nullptr, CLSCTX_INPROC_SERVER, IID_IUIA, (void**)&a); if (h == S_OK && a) { r = f(a); a->Release(); } else { wchar_t b[64]; swprintf(b, 64, L"no automation %08lx", (long)h); Uac::Note(b); } if (SUCCEEDED(co)) CoUninitialize(); return r; }
}

namespace Uac {
bool Here() { static int v = -1; if (v < 0) { wchar_t me[MAX_PATH] = L"", sys[MAX_PATH] = L""; GetModuleFileNameW(nullptr, me, MAX_PATH); GetSystemDirectoryW(sys, MAX_PATH); v = _wcsicmp(me, (std::wstring(sys) + L"\\consent.exe").c_str()) == 0; } return v == 1; }
bool Join() { HDESK d = OpenInputDesktop(0, FALSE, GENERIC_ALL); if (!d) return false; wchar_t n[64] = L""; DWORD got = 0; GetUserObjectInformationW(d, UOI_NAME, n, sizeof n, &got); bool ok = SetThreadDesktop(d); Note(std::wstring(L"desktop ") + n + (ok ? L" joined" : L" refused")); if (!ok) CloseDesktop(d); return ok; }
void Note(const std::wstring& s) {
#ifdef UAC_TRACE
    HANDLE f = CreateFileW(L"C:\\Windows\\Temp\\nexus-uac.log", FILE_APPEND_DATA, FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_ALWAYS, 0, nullptr); if (f == INVALID_HANDLE_VALUE) return; wchar_t b[1200]; int n = swprintf(b, 1200, L"%llu t%lu %ls\r\n", GetTickCount64(), GetCurrentThreadId(), s.substr(0, 1000).c_str()); char u[4000]; n = WideCharToMultiByte(CP_UTF8, 0, b, n, u, 4000, nullptr, nullptr); DWORD w; WriteFile(f, u, n, &w, nullptr); CloseHandle(f);
#else
    (void)s;
#endif
}

// The parts have fixed names: ProgramName, PublisherNameLine, EditField_n, PasswordField_n, OkButton, CancelButton, ShowHideDetails.
static bool Is(const Item& i, const wchar_t* id) { return i.id.rfind(id, 0) == 0; }
static void Free(std::vector<Item>& t) { for (auto& i : t) i.e->Release(); t.clear(); }
static void Log(const std::vector<Item>& t) { for (auto& i : t) { wchar_t b[700]; swprintf(b, 700, L"  %d id=%.60ls cls=%.60ls name=%.400ls", i.type, i.id.c_str(), i.cls.c_str(), i.name.c_str()); Note(b); } }
static bool Invoke(IUIAutomationElement* e) { IUnknown* u = nullptr; if (e->GetCurrentPattern(UIA_InvokePatternId, &u) != S_OK || !u) return false; IUIAutomationInvokePattern* p = nullptr; bool ok = u->QueryInterface(__uuidof(IUIAutomationInvokePattern), (void**)&p) == S_OK && p && p->Invoke() == S_OK; if (p) p->Release(); u->Release(); return ok; }
static bool Set(IUIAutomationElement* e, const std::wstring& v) { IUnknown* u = nullptr; if (e->GetCurrentPattern(UIA_ValuePatternId, &u) != S_OK || !u) return false; IUIAutomationValuePattern* p = nullptr; BSTR b = SysAllocStringLen(v.data(), (UINT)v.size()); bool ok = b && u->QueryInterface(__uuidof(IUIAutomationValuePattern), (void**)&p) == S_OK && p && p->SetValue(b) == S_OK; if (p) p->Release(); u->Release(); if (b) { SecureZeroMemory(b, v.size() * 2); SysFreeString(b); } return ok; }

static bool Take(const std::vector<Item>& t, Ask& o) {
    bool ok = false, pass = false, name = false; for (size_t i = 0; i < t.size(); i++) { auto& x = t[i]; if (Is(x, L"ProgramName")) o.program = x.name; else if (Is(x, L"PublisherNameLine")) o.publisher = x.name; else if (Is(x, L"OkButton")) ok = true; else if (Is(x, L"PasswordField")) pass = true; else if (Is(x, L"EditField")) name = true; else if (Is(x, L"StaticTextField_0")) o.account = x.name; }
    if (name) o.account = L""; o.known = o.publisher != L"" && o.publisher.find(L"nknown") == std::wstring::npos; return ok && pass && o.program != L"" && o.publisher != L"";
}
bool Read(Ask& out, DWORD waitMs) {
    return With([&](IUIAutomation* a) {
        ULONGLONG end = GetTickCount64() + waitMs; for (;;) {
            auto t = Tree(a); if (Take(t, out)) {
                Log(t); std::vector<std::wstring> had; for (auto& i : t) had.push_back(i.name); for (auto& i : t) if (Is(i, L"ShowHideDetails")) Invoke(i.e); Free(t); Sleep(250); t = Tree(a); Log(t);        // "Show more details": where the program is
                for (auto& i : t) if (i.type == UIA_TextControlTypeId && i.name.find(L'\\') != std::wstring::npos && i.name.find(L':') != std::wstring::npos) { out.place = i.name; break; } Free(t); return true; }
            Free(t); if (GetTickCount64() > end) return false; Sleep(80); }
    });
}
// "CORP\\name", "name@corp..." and "name" are the same person when no other domain was typed.
static bool Same(const std::wstring& shown, const std::wstring& typed) { auto cut = [](std::wstring x) { size_t p = x.find(L'\\'); if (p != std::wstring::npos) x = x.substr(p + 1); return x; }; bool full = typed.find(L'\\') != std::wstring::npos || typed.find(L'@') != std::wstring::npos; return _wcsicmp(full ? shown.c_str() : cut(shown).c_str(), typed.c_str()) == 0; }
static bool Pick(IUIAutomationElement* e) { IUnknown* u = nullptr; if (e->GetCurrentPattern(UIA_SelectionItemPatternId, &u) == S_OK && u) { IUIAutomationSelectionItemPattern* p = nullptr; bool ok = u->QueryInterface(__uuidof(IUIAutomationSelectionItemPattern), (void**)&p) == S_OK && p && p->Select() == S_OK; if (p) p->Release(); u->Release(); if (ok) return true; } return Invoke(e); }
bool Give(const std::wstring& user, const std::wstring& pass) {
    return With([&](IUIAutomation* a) {
        for (int round = 0; round < 6; round++) {
            auto t = Tree(a); Log(t); IUIAutomationElement *eu = nullptr, *ep = nullptr, *ok = nullptr, *more = nullptr, *other = nullptr, *item = nullptr; std::wstring shown;
            for (auto& i : t) { if (Is(i, L"EditField")) eu = i.e; if (Is(i, L"PasswordField")) ep = i.e; if (Is(i, L"OkButton")) ok = i.e; if (Is(i, L"ChooseAnotherOption")) more = i.e; if (i.type == UIA_ListItemControlTypeId) item = i.e; if (Is(i, L"StaticTextField_0")) { if (shown.empty()) shown = i.name; if (item && i.name.find(L'\\') == std::wstring::npos && i.name.find(L'@') == std::wstring::npos) other = item; } }        // "Use a different account" is the entry without a name
            bool done = false, r = false;
            if (ep && ok && (eu || Same(shown, user))) { r = (!eu || Set(eu, user)) && Set(ep, pass) && Invoke(ok); done = true; }        // the password never goes to another name than the one on KILO's card
            else if (other) Pick(other); else if (more) Invoke(more); else done = round > 2;
            Free(t); if (done) { Note(r ? L"given" : L"could not give"); return r; } Sleep(350); }
        return false; });
}
bool Refused(std::wstring& why, DWORD waitMs) {        // Windows shows the fields again, with its reason above them
    return With([&](IUIAutomation* a) { ULONGLONG end = GetTickCount64() + waitMs; Sleep(700); for (;;) { auto t = Tree(a); Log(t); bool pass = false, on = false; std::wstring w; for (auto& i : t) { if (Is(i, L"PasswordField")) { BOOL e = FALSE; i.e->get_CurrentIsEnabled(&e); pass = e; } if (Is(i, L"OkButton")) { BOOL e = FALSE; i.e->get_CurrentIsEnabled(&e); on = e; } if (i.type == UIA_TextControlTypeId && (i.id.find(L"rror") != std::wstring::npos || i.id.find(L"tatus") != std::wstring::npos)) w = i.name; } Free(t); if (pass && on) { why = w; return true; } if (GetTickCount64() > end) return false; Sleep(200); } });
}
bool Press(bool yes) { return With([&](IUIAutomation* a) { auto t = Tree(a); bool r = false; for (auto& i : t) if (Is(i, yes ? L"OkButton" : L"CancelButton")) { r = Invoke(i.e); break; } Free(t); return r; }); }
}
