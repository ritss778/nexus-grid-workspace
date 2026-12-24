// The NEXUS-GRID sign-in screen: a full-screen window with KILO above a soft card. Knows nothing about credentials; signin.cpp does that.
#pragma once
#include <windows.h>
#include <functional>
#include <string>

struct OverlayAsk { std::wstring program, publisher, place, account; bool known = false; };      // the admin prompt: what Windows says about the program
struct OverlayHost {
    std::function<void(const std::wstring& user, const std::wstring& pass)> submit;   // the person pressed Sign in
    std::function<void()> other;                                                      // "Other sign-in options": the window has hidden itself
    std::function<void()> deny;
    std::function<void()> alive;                                                      // ran well for some seconds
};
namespace Overlay {
    bool StartAsk(HINSTANCE dll, OverlayHost host, bool test);                          // KILO asks for admin rights; submit = Allow, other = Windows' own window, deny = No
    void Ask(const OverlayAsk& a);                                                     // now it is known what is asked
    bool Start(HINSTANCE dll, OverlayHost host, bool unlock, bool test);
    void Stop();
    void Show();                                                                       // back from the other options
    void Hide();
    void Taken();                                                                      // Windows fetched the name and password
    void Result(bool ok, const std::wstring& text);
}
