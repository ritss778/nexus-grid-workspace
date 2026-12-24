// Shows the sign-in screen as an ordinary window, for pictures and trying it out. "ok" as password succeeds. Closes itself after N seconds.
#include "overlay.h"
#include <cstdlib>
int WINAPI wWinMain(HINSTANCE i, HINSTANCE, PWSTR a, int) {
    int secs = _wtoi(a); if (secs <= 0) secs = 30; bool unlock = wcsstr(a, L"unlock"); OverlayHost h; h.submit = [](const std::wstring&, const std::wstring& p) { bool ok = p == L"ok"; CloseHandle(CreateThread(nullptr, 0, [](void* v) -> DWORD { Sleep(1500); Overlay::Result(v != nullptr, v ? L"" : L"The user name or password is incorrect."); return 0; }, ok ? (void*)1 : nullptr, 0, nullptr)); };
    h.other = [] { Sleep(1500); Overlay::Show(); }; if (wcsstr(a, L"ask")) { h.deny = [] { Overlay::Stop(); ExitProcess(0); }; Overlay::StartAsk(i, h, true); Sleep(900); bool bad = wcsstr(a, L"unknown"); OverlayAsk q; q.program = bad ? L"setup-helper.exe" : L"Registry Editor"; q.publisher = bad ? L"Publisher: Unknown" : L"Verified publisher: Microsoft Windows"; q.place = bad ? L"\"C:\\Users\\shelltest\\Downloads\\setup-helper.exe\"" : L"\"C:\\Windows\\regedit.exe\""; q.known = !bad; Overlay::Ask(q); } else Overlay::Start(i, h, unlock, true); Sleep(secs * 1000); Overlay::Stop(); return 0;
}
