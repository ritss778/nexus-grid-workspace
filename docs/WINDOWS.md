# Windows shell, agent and sign-in screen

NEXUS-GRID WORKSPACE · Property of NEXUS-GRIDS · Author: Ritesh Vyas

The Windows part of the workspace is source code in this repository. You build it, sign it with **your own** certificate and roll it
out with Group Policy. No certificate, key or address of any organisation is included.

| Folder | What it is |
|---|---|
| `winshell/godot` | **KILO-Shell**: the desktop, drawn natively with Godot 4 and C# (no browser inside). It uses the same API as the web app, so the server decides what each person may see. |
| `winshell/src/NexusAgent` | **KILO-Shell Agent**: a Windows service that keeps the PC connected to the dashboard (policy, updates, drivers, support). |
| `winshell/signin` | Optional sign-in screen (credential provider). Windows' own password sign-in always stays available. |
| `winshell/installer`, `tools/build.ps1` | The MSI (WiX v5) with the shell, the agent, licences and policy templates. |
| `winshell/admx` | Group Policy templates. |
| `winshell/apps` | Optional script that installs and sets up browsers, viewers and Office. |
| `filecore` | File engine in Rust (archives, duplicates, bulk rename), shared by Windows and Android. |
| `phonecore` | Sound engine for calls through your phone system. |

## Build

1. File engine: build `filecore` with Cargo for `x86_64-pc-windows-gnu` → `nexus_files.dll`.
2. Phone sound: build `phonecore` with CMake and mingw-w64 → `nexus_phone.dll` (sources listed in `phonecore/README.md`).
3. Calls: put LiveKit's published `livekit_ffi.dll` next to them.
4. Export `winshell/godot` with Godot 4 (.NET edition), preset *Windows*.
5. Optional sign-in screen: `winshell/signin/build.sh OUT KILO_PICTURES`.
6. On Windows: `tools\build.ps1 -Version 1.4.7 -ShellDir <exported folder>` → `KILO-Shell-1.4.7.msi`.
7. Sign the programs and the MSI with your own code-signing certificate and trust its root by Group Policy.

## Install

Create an enrolment token under **Consoles → Windows shell**, then:

```
msiexec /i KILO-Shell-1.4.7.msi ENROLLTOKEN=<token> DASHBOARDURL=https://home.company.com SERVERURL=https://home.company.com /qn
```

| Property | Meaning |
|---|---|
| `DASHBOARDURL` | Address people use for the dashboard. Other apps are expected next to it (`status.company.com`, `sso.company.com` …). |
| `SSOURL` | Single sign-on address, when it is not `sso.<your domain>`. |
| `SERVERURL`, `SERVERSPKI` | Address the agent uses, and optionally the pinned key of that server (base64 SHA-256 of its public key). Without a pin the normal certificate checks apply. |
| `LANSERVER`, `LANPIN` | Optional: the shell connects straight to this address in the office, and only to the server with this key. |
| `SIGNIN=1` | Also registers the sign-in screen and KILO's administrator prompt. |

Test on one PC in a separate OU first. Keep IT administrators outside the policy that replaces the desktop. An emergency exit
(Ctrl+Alt+Shift+E) opens the normal Windows desktop after a PIN that you set in the console; only its salted hash is stored.

## Updates

With the [update server](../tools/repo/README.md) the agent looks for a new version, checks its checksum and that it is signed with the same
certificate as itself, and installs it when the PC is not in use. Without that server nothing changes by itself.

Some virus scanners stop new builds from a small publisher. Allow your signing certificate in your own security product rather than whole folders.

## What was tested

The source in this repository compiles (shell, agent, Android variants). The installer has to be built and signed by you, so test it on
your own PCs before a roll-out.
