// Shows the sign-in screen as an ordinary window, for pictures and trying it out. "ok" as password succeeds. Closes itself after N seconds.
#include "overlay.h"
#include <cstdlib>
int WINAPI wWinMain(HINSTANCE i, HINSTANCE, PWSTR a, int) {
    int secs = _wtoi(a); if (secs <= 0) secs = 30; bool unlock = wcsstr(a, L"unlock"); OverlayHost h; h.submit = [](const std::wstring&, const std::wstring& p) { bool ok = p == L"ok"; CloseHandle(CreateThread(nullptr, 0, [](void* v) -> DWORD { Sleep(1500); Overlay::Result(v != nullptr, v ? L"" : L"The user name or password is incorrect."); return 0; }, ok ? (void*)1 : nullptr, 0, nullptr)); };
    h.other = [] { Sleep(1500); Overlay::Show(); }; Overlay::Start(i, h, unlock, true); Sleep(secs * 1000); Overlay::Stop(); return 0;
}
