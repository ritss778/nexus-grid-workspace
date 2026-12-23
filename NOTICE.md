# NEXUS-GRID WORKSPACE — credits and notices

**NEXUS-GRID WORKSPACE** is the property of **NEXUS-GRIDS**.
Designed and written by **Ritesh Vyas**.
© 2026 NEXUS-GRIDS. All rights reserved. See [LICENSE](LICENSE).

## Third-party components

The workspace ships open-source libraries and icon sets, each under its own licence — the full list with versions
and licences is in [docs/THIRD-PARTY.md](docs/THIRD-PARTY.md) (generated from the packages themselves).

Two server libraries are licensed under the GNU LGPL v3 (`psycopg`, `ldap3`). They are shipped unmodified as separate,
replaceable packages in the workspace's Python environment (`/opt/nexus-grid/venv`); you may replace them with
compatible versions of your choice.

The Windows shell and the file and phone engines (source only) build on Godot, .NET, LiveKit, rustyfiles, libdatachannel, libjuice,
libsrtp, usrsctp, plog and Mbed TLS. Their licences are in `winshell/licenses/`; the file engine keeps the MIT notice of rustyfiles in
`filecore/crates/LICENSE-rustyfiles`.

## Third-party applications

The apps the workspace connects to (sign-in servers, directories, help desks, monitoring, storage, network gear …)
are **not** part of NEXUS-GRID WORKSPACE and are not distributed or installed by it. They are made by their own
publishers and used under those publishers' licences. The setup wizard and [docs/DEPENDENCIES.md](docs/DEPENDENCIES.md)
only link to the publishers' official instructions and to the community-maintained Proxmox VE Helper-Scripts.
Product names and logos belong to their owners and are shown only to identify each app.
