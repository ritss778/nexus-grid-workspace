// Windows' own "allow changes to this PC?" window (consent.exe): what it asks, and its buttons. KILO's card only stands in front of it.
#pragma once
#include <windows.h>
#include <string>

namespace Uac {
    bool Here();                                                                       // this process is Windows' consent window
    bool Join();                                                                       // this thread onto the protected desktop where the window is
    struct Ask { std::wstring program, publisher, place, account; bool known = false; }; // known: Windows checked who made the program
    bool Read(Ask& out, DWORD waitMs);                                                 // false: could not be read, so nothing may cover Windows' window
    bool Give(const std::wstring& user, const std::wstring& pass);                     // types them into Windows' own fields and presses Yes; Windows does the checking
    bool Refused(std::wstring& why, DWORD waitMs);
    bool Press(bool yes);
    void Note(const std::wstring& s);                                                  // only in a trace build
}
