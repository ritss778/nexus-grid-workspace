# Guides — doing common jobs in NEXUS-GRID WORKSPACE

NEXUS-GRID WORKSPACE · Property of NEXUS-GRIDS · Author: Ritesh Vyas

Short, task-based guides. For what each module does see [FEATURES.md](FEATURES.md); for how the parts fit together see
[ARCHITECTURE.md](ARCHITECTURE.md). Commands run on the workspace server as an administrator (`sudo`).

- [First week after installing](#first-week-after-installing)
- [Back up the data encryption key](#back-up-the-data-encryption-key)
- [Set up teams, HR and divisions](#set-up-teams-hr-and-divisions)
- [Turn on chat & calls](#turn-on-chat--calls)
- [Connect KILO to a private AI model](#connect-kilo-to-a-private-ai-model)
- [Tell KILO about your organisation](#tell-kilo-about-your-organisation)
- [Enrol an Android phone (NEXUS-GRID-MDM)](#enrol-an-android-phone-nexus-grid-mdm)
- [Notifications and calls on every device](#notifications-and-calls-on-every-device)
- [KILO Store, updates and the VPN on PCs](#kilo-store-updates-and-the-vpn-on-pcs)
- [Collect employee details (data updates)](#collect-employee-details-data-updates)
- [Personal Home cards](#personal-home-cards)
- [Upgrade to a new version](#upgrade-to-a-new-version)
- [Something is wrong](#something-is-wrong)

---

## First week after installing

1. Run `sudo nexus-setup` (or open the wizard address it prints) and finish every step: organisation, web address,
   sign-in, then the modules you use. Switch off what you do not run — its pages and menus disappear for everyone.
2. Put your own TLS certificate in `/etc/nexus-grid/tls/workspace.crt` + `.key`, then `sudo systemctl reload nginx`.
3. [Back up the data encryption key](#back-up-the-data-encryption-key).
4. Sign in as a superadmin and open **Manage → Users** to check that people and groups came across from your directory.
5. Review **Manage → Rules**: the defaults follow job roles; add rules only where a team needs more (or less).
6. Set up [teams and HR](#set-up-teams-hr-and-divisions) so requests and approvals reach the right people.
7. Ask a few staff to try it for a week and send problems through **Report a bug** (`/bugs`).

## Back up the data encryption key

HR contact and bank fields, payslips, documents, request attachments and phone bills are stored encrypted. The key is
`/etc/nexus-grid/credentials/nexus-data.key` (created by the package on first install, never replaced).

```bash
sudo cat /etc/nexus-grid/credentials/nexus-data.key
```

Copy the one line it prints into your password manager **and** onto offline storage (a printed sheet in a safe is fine).
Never email it or put it in a ticket. To rebuild a server, restore the database and put the same line back in that file
(`root:nexus`, mode `0640`) before starting the workspace. Without the key, encrypted data cannot be read.

## Set up teams, HR and divisions

Edit `/etc/nexus-grid/settings.json`, then `sudo nexus-ctl restart`.

- `structure.divisions` — your business divisions (`[{"key": "sales", "name": "Sales"}, …]`). They also become chat
  rooms, and HR, approvals and chat keep divisions apart.
- `teams.HR` — who HR is: `"groups"` (organisation-wide HR, sees everyone) and `"group_templates"` such as
  `"HR {division}"` (division HR, sees only that division).
- `roles.superadmins`, `roles.junior_admins`, `roles.manager_group_prefix` — see [ARCHITECTURE.md](ARCHITECTURE.md#configuration-files-written-by-the-installer).

### Division options

Every entry of `structure.divisions` needs `key` and `label`. The rest is optional:

| Option | Use |
|---|---|
| `ous` | directory folders whose people belong to the division |
| `owner_groups` | groups whose members manage the division |
| `company_prefix` | asset register companies whose name starts with this belong to the division |
| `erp` | `{id, name, address, host, probe}` of its ERP server, for the health pages |
| `signin_domains`, `server_names` | recognise PCs and servers of the division |
| `phone_first` | first extension number of the division |

People see only their own division; administrators and organisation-wide HR see all. Without divisions nothing is split.
`org.currency` sets the default currency and `org.currencies` the list for request forms. Sites (name, division, time zone, map
position) are edited on the **Sites** page; the wallboard shows the clocks of the first six time zones.

## Turn on chat & calls

Chat needs two free programs on your own servers: **Matrix Synapse** (messages) and **LiveKit** (calls). Step-by-step
set-up, every setting and the privacy model are in **[CHAT.md](CHAT.md)**. In short:

1. Install Synapse with JWT login and the `nexus_divisions` module from `tools/chat/`.
2. Install LiveKit and open its UDP ports on your firewall for calls from outside the office.
3. In the setup wizard switch on **Chat & calls** and fill in the addresses and keys (stored in
   `/etc/nexus-grid/credentials/chat.env`). Use **Test connection**.
4. Chat appears in the sidebar and as Chat / Call / Video buttons on profiles. Browsers allow the microphone, camera and
   screen sharing for the workspace's own address only.

## Connect KILO to a private AI model

KILO works without a model (search, tasks, tickets). To let it answer questions, run [Ollama](https://ollama.com/download/linux)
on a machine in your network, pull a small instruct model, then tell the workspace where it is:

```bash
sudo systemctl edit nexus-app
#   [Service]
#   Environment=NEXUS_LLM_URL=http://ollama.lan:11434 NEXUS_LLM_MODEL=qwen2.5:3b-instruct
sudo systemctl restart nexus-app
```

Questions and answers stay on your servers and are not stored.

## Tell KILO about your organisation

- `settings.json` → `"org": {"about": "Two plants and a head office; working week Monday–Friday; …"}` — short, public,
  non-confidential facts.
- Optional, for groups of companies: `/etc/nexus-grid/org_profile.json` with
  `{"group": {"leadership", "holding", "summary", "founded", "presence"}, "companies": [{"name", "sector", "country", "summary", "facts": {}, "details": []}]}`.

Restart with `sudo nexus-ctl restart`. Never put personal data, salaries or passwords there: everyone can read it.

## Enrol an Android phone (NEXUS-GRID-MDM)

1. **Manage → Android launcher & kiosk → Enrolment QR**: give it a name, optional Wi-Fi and a profile, set an expiry or a use limit.
2. Factory-reset the phone, tap the welcome screen six times, scan the QR. Android downloads the app from your server and
   makes it the device owner — no Google account needed.
3. The phone shows up in **Unified MDM**: live map, remote screen, commands, geofences, profiles and files.
   Delete the QR when you have finished enrolling.

## Notifications and calls on every device

Every person does this once on each device:

- **Browser:** open the bell or **Preferences → Notifications** and press **Turn on**, then allow it. In Brave, also switch on *Use Google services for push messaging*.
- **Android app:** allow notifications and the exception from battery saving when the app asks.
- **Windows shell:** nothing to do.

The dashboard must have an `https` address that the browser trusts. Browsers deliver web push through their maker's servers, so the
server needs outgoing internet access; the text is encrypted for the device.

## KILO Store, updates and the VPN on PCs

The store and the update server are set up with the files in [tools/repo](../tools/repo/README.md). Settings in `settings.json`:

```json
"store": {"folder": "\\\\files\\KILO Store", "owners": ["alice"]},
"vpn": {"server": "https://vpn.example.com", "office_dns": ["192.168.1.5"], "office_networks": ["192.168.1.0/24"]},
"test_ous": ["Trial"]
```

| Setting | Use |
|---|---|
| `store.folder` | address of the folder, shown to the store's owners |
| `store.owners` | who may change how apps are offered (superadmins always may) |
| `vpn` | the Windows shell signs in to this Headscale server by itself when the Tailscale client is installed; on the office networks it uses the direct way |
| `test_ous` | top directory folders with trial accounts, which KILO does not mention |

## Collect employee details (data updates)

1. A superadmin opens **People → Data updates** and creates a link: who may fill it in (named HR people, or any HR)
   and how long it stays open.
2. HR fill in every employee's details through the link; nothing changes yet — each changed value waits as a pending change.
3. The superadmin approves or rejects per field, per person or everything at once (unlock the AD console first, so
   directory changes go through your own session). Approved values go to the directory, the HR record, the registers
   and the photo. New hires on the form get a **disabled** directory account.

Employees can also ask to change their own details from their profile; those requests need the same approval.

## Personal Home cards

Small action cards that only named people see on Home. In `settings.json`:

```json
"personal_cards": {
  "alice": [{"id": "gate", "title": "Car park gate", "icon": "lock",
             "action": {"label": "Open", "post": "/api/…", "confirm_title": "Open the gate?", "done": "Gate opened"}}]
}
```

At most 8 cards per person. People not listed get nothing and cannot tell the feature exists.

## Upgrade to a new version

```bash
sudo apt install ./nexus-grid-workspace_<version>_amd64.deb
```

Settings, keys and the database are kept; database changes run by themselves. Read the [CHANGELOG](../CHANGELOG.md)
first: it lists anything you need to do (for 0.11: back up the new encryption key; optionally turn on chat).

## Something is wrong

```bash
sudo nexus-ctl status
sudo journalctl -u nexus-app -n 100 --no-pager
```

Most problems are a module switched on with a wrong address or key — fix it in `sudo nexus-setup` and use
**Test connection**. Report security problems privately as described in [SECURITY.md](SECURITY.md).
