# NEXUS-GRID sign-in screen

This folder contains the Windows sign-in screen (Credential Provider V2) for NEXUS-GRID.
It shows the full-screen KILO picture overlay and hands sign-in details to Windows.
Windows' own password sign-in is always kept available, and no credential provider filter is ever registered.

## Files

- `guid.h`: provider CLSID, interface IDs, registry key, and NTSTATUS constants.
- `signin.cpp`: `ICredentialProvider`, `ICredentialProviderCredential2`, `IClassFactory`, `DllGetClassObject`, and `DllCanUnloadNow`.
- `signin.def`: DLL export definitions.
- `overlay.h` / `overlay.cpp`: the full-screen GDI picture layer with KILO.
- `test.cpp`: standalone preview window (`signin-test.exe`).
- `build.sh`: mingw-w64 build script.
- `Register-NexusSignIn.ps1`: installs or removes the DLL, `kilo.pak`, and registry entries.

## Build

On Linux with `g++-mingw-w64-x86-64-win32` (and optionally `pngquant` and Python 3 for `kilo.pak`):

```sh
./build.sh out /path/to/kilo-pngs
```

This creates `out/NexusSignIn.dll`, `out/signin-test.exe`, and `out/kilo.pak`.

## Install and remove

Run PowerShell as administrator on the target Windows PC:

```powershell
.\Register-NexusSignIn.ps1 -Install -SourceDir .\out
```

This copies `NexusSignIn.dll` and `kilo.pak` to `C:\Program Files\NexusGrid\SignIn`, restricts write access to SYSTEM and Administrators, and registers the provider under:

- `HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Authentication\Credential Providers\{CE1E8581-B9B5-5A6C-9708-FA76213D443E}`
- `HKCR\CLSID\{CE1E8581-B9B5-5A6C-9708-FA76213D443E}` (Apartment threading)

To remove it completely:

```powershell
.\Register-NexusSignIn.ps1 -Remove
```

## Safety controls

- Remote Desktop sessions and Safe Mode never show the overlay and return 0 credentials.
- `HKLM\SOFTWARE\NexusGrid\SignIn\Off` set to DWORD `1` turns the provider off.
- `HKLM\SOFTWARE\NexusGrid\SignIn\Fails` is increased before the overlay starts and reset to `0` once it has run smoothly. At `3` or higher, the provider stays off and returns 0 credentials.
- Choosing "Other sign-in options" hides the overlay until the next sign-in screen so Windows' own options are always reachable.
- Password copies are wiped with `SecureZeroMemory`. User names and passwords are never logged.
- Expired or must-change passwords hide the overlay so Windows' own password-change screen handles the change.

## Notes

- Field descriptors use `GUID_NULL` for `guidFieldType` so the build does not depend on missing `CPFG_*` symbols in mingw-w64. If you want Windows to associate specific field types, you can add the exact `CPFG_LOGON_USERNAME` and `CPFG_LOGON_PASSWORD` GUIDs from the Windows SDK.
- Because this build was written without running the compiler, compile once with `./build.sh` and check for any mingw-w64 header differences before deploying.

## KILO asks for administrator permission (UAC)

When a program needs administrator rights, Windows starts `consent.exe` on its protected desktop and loads credential providers into it.
In that process the DLL shows KILO's card instead of offering a sign-in tile (`uac.cpp`, `StartAsk` in `overlay.cpp`):

- The card shows the program, its publisher (green when the signature is good, red when unknown) and where the file is. Esc or "Don't allow" refuses.
- The name and password are typed into Windows' own fields through UI Automation, and Windows checks them. The DLL never checks, keeps or logs them. The password is never given to another name than the one on the card.
- "Use the Windows window" closes KILO's card. KILO also steps aside by itself when it cannot read the window, in Remote Desktop sessions and in safe mode.
- `HKLM\SOFTWARE\NexusGrid\SignIn\AskOff` = 1 switches only this part off. `AskFails` works like `Fails`: after three broken starts in a row KILO stays away.
- Administrators see the plain Yes/No question of Windows (no credential provider is loaded) unless the policy `ConsentPromptBehaviorAdmin` is 1. The policy "KILO-Shell (Test) - Deploy and Shell" sets it.

`build.sh` with `XF=-DUAC_TRACE` writes a trace (never the password) to `C:\Windows\Temp\nexus-uac.log`; never ship that build.
