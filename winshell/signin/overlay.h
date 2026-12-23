// The NEXUS-GRID sign-in screen: a full-screen window with KILO above a soft card. Knows nothing about credentials; signin.cpp does that.
#pragma once
#include <windows.h>
#include <functional>
#include <string>

struct OverlayHost {
    std::function<void(const std::wstring& user, const std::wstring& pass)> submit;   // the person pressed Sign in
    std::function<void()> other;                                                      // "Other sign-in options": the window has hidden itself
    std::function<void()> alive;                                                      // ran well for some seconds
};
namespace Overlay {
    bool Start(HINSTANCE dll, OverlayHost host, bool unlock, bool test);
    void Stop();
    void Show();                                                                       // back from the other options
    void Hide();
    void Taken();                                                                      // Windows fetched the name and password
    void Result(bool ok, const std::wstring& text);
}
