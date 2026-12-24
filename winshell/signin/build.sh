#!/bin/sh
# build.sh OUTDIR [KILO_PICTURES] : builds NexusSignIn.dll and the test window with mingw-w64 (Debian: apt install g++-mingw-w64-x86-64-win32 pngquant)
set -e; cd "$(dirname "$0")"; O=$1; mkdir -p "$O"; CC="x86_64-w64-mingw32-g++ -std=c++17 -O2 -Wall -Wno-misleading-indentation -Wno-unknown-pragmas -Wno-cast-function-type -DUNICODE -D_UNICODE -D_WIN32_WINNT=0x0A00 -DWINVER=0x0A00 -static -s -Wl,--dynamicbase,--nxcompat,--high-entropy-va"
L="-lgdiplus -lgdi32 -luser32 -ladvapi32 -lcomctl32 -lole32 -loleaut32 -luuid -lshlwapi -lsecur32 -lcredui -lnetapi32 -lntdll -lwtsapi32"
$CC -mwindows -municode test.cpp overlay.cpp uac.cpp -o "$O/signin-test.exe" $L
x86_64-w64-mingw32-windres -DVER="${VER:-1,1,1,0}" version.rc -O coff -o "$O/version.o"        # Windows Installer replaces a file only if its version is newer
[ -f signin.cpp ] && $CC $XF -shared signin.cpp overlay.cpp uac.cpp "$O/version.o" signin.def -o "$O/NexusSignIn.dll" $L
if [ -n "$2" ]; then rm -rf "$O/q"; mkdir "$O/q"; for f in "$2"/*.png; do echo "$f"; done | xargs -P 32 -I{} sh -c 'pngquant --quality 70-96 --speed 2 --output "$1/$(basename "$2")" "$2"' _ "$O/q" {}; python3 pack.py "$O/q" "$O/kilo.pak"; fi
ls -l "$O"
