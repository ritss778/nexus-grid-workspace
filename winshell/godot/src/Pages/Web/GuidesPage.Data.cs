// Embedded how-to guides (made from frontend/src/guides.json).
namespace Nexus.Shell.Pages;

public partial class GuidesPage
{
    static readonly Guide[] AllGuides =
    {
        new("Getting started", "🔐|#5ef0e0|#0a84ff", "Sign in with single sign-on and two-factor", "all",
            "Your company account, protected by a code from your phone.",
            new[]
            {
                "Open the dashboard and click <b>Sign in with single sign-on</b>.",
                "Type your company user name (or e-mail) and your Windows/AD password.",
                "First time only: choose how to confirm it's you — an <b>authenticator app</b> (Microsoft Authenticator, Google Authenticator) — scan the QR code — or a <b>passkey / security key</b>.",
                "Every sign-in after that asks for the 6-digit code from the app (or your passkey).",
                "Add recovery codes: open <b>sso.example.com</b> → Settings → MFA devices → Static tokens, and keep them somewhere safe.",
            },
            "Lost or new phone? Ask IT (Need help) to reset your two-factor; you'll set it up again at the next sign-in."),
        new("Getting started", "🙋|#8fb4ff|#c36bff", "Ask IT or HR for help", "all",
            "The Need help button creates a ticket and keeps the conversation.",
            new[]
            {
                "Click <b>Need help?</b> at the top right of any dashboard page.",
                "Pick a quick topic or just type what's wrong, and send.",
                "A ticket is created in the Ticket system; replies appear in the same window (a red dot means a new reply).",
                "Reopen your earlier requests from the list in the same window.",
            },
            "Attach a screenshot when something shows an error — it saves a lot of back and forth."),
        new("Tickets & tasks", "📨|#5e5ce6|#0a84ff", "Send a task to anyone", "all",
            "Give a colleague something to do and be told when it's done.",
            new[]
            {
                "Press <b>Send a task</b> in the Ticket system (or in the <b>Tasks</b> panel at the top of your dashboard's right sidebar).",
                "Pick the person: type part of their name, username or department. The people you picked last are at the top.",
                "Write what needs doing, add a due date if it matters, and paste screenshots with <b>Ctrl+V</b>. Press <b>Send</b>.",
                "To pass an existing ticket on, open it and press <b>Send to…</b>.",
                "You get a small card in the top-right corner and a notification when they mark it done; press <b>OK</b> to clear it.",
            },
            "Tasks are visible only to you, the person you sent it to, and IT."),
        new("Tickets & tasks", "✅|#30d158|#00a86b", "Tasks you received", "all",
            "Where tasks show up and how to finish them.",
            new[]
            {
                "A new task pops up for a moment in the top-right corner and stays in the <b>Tasks</b> panel at the top of the right sidebar (and the task bell) until it's done.",
                "Open it to read the details, reply, add screenshots or tick off steps in its checklist.",
                "Press <b>Mark done</b> (or ✓ in the panel). It disappears from your list and the sender is told.",
                "Overdue tasks are shown in red. Done by mistake? Open it and press <b>Reopen</b>.",
            },
            "Replies on a task are seen by the sender and by you."),
        new("Tickets & tasks", "📸|#ff9f0a|#ff6a3d", "Share screenshots in tickets", "all",
            "Show IT or a colleague exactly what you see.",
            new[]
            {
                "Take a screenshot with <b>Win+Shift+S</b> (Windows) or <b>Cmd+Ctrl+Shift+4</b> (Mac), click in the reply box and press <b>Ctrl+V</b> — it's attached with a preview.",
                "Or press the 📷 <b>Screenshot</b> button and choose the window or screen to capture.",
                "You can also drag files onto the reply box. Up to 10 files, 10 MB each.",
                "Pictures show right in the conversation; click one to see it full size.",
            },
            "Check a screenshot doesn't show passwords or private data before sending."),
        new("Tickets & tasks", "📊|#64d2ff|#5e5ce6", "Ticket charts", "all",
            "How the help desk and tasks are doing.",
            new[]
            {
                "Open the Ticket system and choose <b>Charts</b> at the top. Pick 7, 30 or 90 days.",
                "You see open tickets, created vs solved per day, the backlog, time to first reply and to solve, and open / done tasks per person.",
                "IT sees every ticket (with owners and top requesters); everyone else sees their own tickets and tasks.",
                "Hover a bar or point for the exact number.",
            },
            ""),
        new("Passwords", "🗝️|#5ef0e0|#0a84ff", "Vault: your company password manager", "all",
            "Keep every work password safe and fill it in automatically.",
            new[]
            {
                "Open <b>vault.example.com</b> (also the Vault tab / card) and click <b>Log in with SSO</b>. If it asks for an SSO identifier, type your organisation's identifier (IT will tell you).",
                "Sign in with single sign-on (your AD password + two-factor code).",
                "First time only: create a <b>master password</b>. It encrypts your vault — it is <b>not</b> your Windows password and <b>IT cannot recover it</b>. Write a hint somewhere safe.",
                "Add logins with <b>New item</b>, or let the browser extension save them as you sign in to sites.",
                "Shared company passwords live in an <b>Organisation</b> — IT adds you to the right collection.",
            },
            "Never reuse your Windows password in the vault as a master password."),
        new("Passwords", "🧩|#5ef0e0|#0a84ff", "Install the Vault apps and extensions", "all",
            "Browser extensions, phone apps and the Windows app.",
            new[]
            {
                "Open the <b>Vault</b> tab (or your Downloads page) and pick your browser or phone: Firefox, Chrome, Edge, Safari/iPhone/iPad, Android (Google Play or F-Droid), or Windows.",
                "Install it, open it, and on the first screen choose <b>Self-hosted</b> (or the region menu → self-hosted).",
                "Server URL: <b>https://vault.example.com</b> → Save.",
                "Click <b>Log in with SSO</b>, sign in with single sign-on, then unlock with your master password.",
                "Turn on <b>auto-fill</b> in the extension's settings; on phones enable it in the system's password/auto-fill settings.",
            },
            "On Windows PCs IT can also install the app for you remotely."),
        new("Files", "📥|#ffe066|#ff9f0a", "Download files IT shares with you", "all",
            "Installers, forms, VPN profiles and ERP connection files.",
            new[]
            {
                "Open <b>Shared Downloads</b> (card on your dashboard, or /downloads).",
                "Files are grouped by category; use the search box to find one.",
                "Click a file to download it. Links to app stores open in a new tab.",
            },
            "Only files meant for your team are listed."),
        new("Dashboard", "🎨|#ff6ad5|#bf5af2", "Change the look: wallpaper, motion and display", "all",
            "Make the dashboard yours — saved in this browser.",
            new[]
            {
                "Click your name (top right) to open the menu.",
                "The dashboard uses one style now: <b>Android 17</b> (Material). The old iOS style was retired.",
                "<b>Wallpaper</b>: Living (seasons, festivals, holidays), Network, Aurora, Stars, or Off.",
                "<b>My wallpaper</b>: upload your own pictures or a video (.mp4/.mkv) and use one, a slideshow or a live video.",
                "<b>Motion / Effects</b>: calmer animations, or turn off blur on slow PCs. TVs, phones, tablets and kiosks adapt on their own.",
            },
            "Ctrl+Shift+C opens the control centre with quick toggles."),
        new("Getting started", "🚪|#ff453a|#ff9f0a", "Sign out safely on shared PCs", "all",
            "Always sign out when you're done on a shared computer.",
            new[]
            {
                "Click your name → <b>Sign out</b> (or the Sign out card).",
                "This also ends your single sign-on session, so other apps on that PC are signed out too.",
                "Close the browser afterwards.",
            },
            "Sessions end by themselves after 2 hours without activity."),
        new("ERP", "🏭|#ffb340|#ff6b1a", "Open the ERP in your browser", "site",
            "Works from anywhere — no installation.",
            new[]
            {
                "On your dashboard click <b>Open in Browser</b> on the ERP card.",
                "A new tab opens the ERP app; sign in with your <b>ERP Windows user name and password</b>.",
                "To print: print as usual — a PDF downloads in the browser; open it and print.",
                "To move files: use the <b>Transfer</b> drive inside the ERP session.",
            },
            "If the ERP card is red, the server is down — use Need help."),
        new("ERP", "🖥️|#ffb340|#ff6b1a", "Open the ERP with the Remote Desktop app", "site",
            "Best quality, with your printers, drives and USB devices.",
            new[]
            {
                "Open <b>Shared Downloads</b> and pick the ERP file: <b>in the office</b> or <b>outside the office</b> (tuned for slow connections).",
                "Double-click the downloaded .rdp file (Windows) or open it in Microsoft Remote Desktop / Windows App (Mac).",
                "Sign in with your ERP Windows user name and password.",
                "When you finish, close the ERP and choose <b>Sign out</b> — don't just close the window.",
            },
            "Sessions left disconnected for more than 8 hours are signed out automatically and unsaved work is lost."),
        new("Dashboard", "🏠|#64d2ff|#5e5ce6", "Read the Home tab and the Overview panel", "staff",
            "Health, alerts and live numbers for the whole company.",
            new[]
            {
                "<b>Estate health</b> scores services, alerts, backups and cloud copies.",
                "<b>Needs attention</b> lists current alerts — click one to open the related card.",
                "Each card: click the graph range (1h/6h/24h/7d), pin it to Home, or open it in a window.",
                "The right-hand <b>Overview</b> panel shows live pulse, backups and alerts; close or reopen it with the panel button.",
                "<b>Quick links</b> sit on Home as cards — press <b>Edit</b> to add, drag, recolour or remove your own; the icon follows the link.",
            },
            "Click any top-bar number (CPU, Internet, Services, Alerts) to jump to its details."),
        new("Help desk", "🎫|#8fb4ff|#c36bff", "Work tickets in the Ticket system", "admin",
            "IT and HR desk inside the dashboard.",
            new[]
            {
                "Open the <b>Ticket system</b> tab.",
                "Pick a view (Mine, Open, Unassigned), open a ticket, reply (public) or add an internal note.",
                "Set state, priority, group and owner; add tags, time spent, attachments, or merge duplicates.",
                "New ticket → choose a template (IT issue, access, hardware, HR new joiner / leaver / change).",
            },
            "Customers only see public replies."),
        new("Servers", "📊|#5cf08a|#64d2ff", "Use the Task Manager", "tm",
            "Who is signed in and what is running on each server.",
            new[]
            {
                "Open the <b>Task Manager</b> tab and pick a VM or container.",
                "<b>Users</b>: see Connected / Idle / Disconnected sessions; Message, Disconnect or Sign out.",
                "<b>Processes</b> and <b>Services</b>: sort, filter, End task, Start/Stop/Restart.",
                "<b>Sign-ins</b> and <b>Activity</b> show history and everything done from the Task Manager.",
            },
            "Every action asks for confirmation and is logged."),
        new("Consoles", "👥|#64d2ff|#bf5af2", "Manage AD users and groups (AD Manager)", "c:ad",
            "Create users, reset passwords, manage groups.",
            new[]
            {
                "Control centre → <b>AD Manager</b>. Click <b>Unlock</b> and enter your own password (changes are made as you).",
                "Find a user: reset password, enable/disable, unlock, edit details, add to groups.",
                "New user: fill the form; pick the right OU and groups (site groups decide which dashboard they get).",
            },
            "Delegated site admins only see their own OUs."),
        new("Consoles", "💻|#5ef0e0|#0a9fd8", "Windows MDM: remote control and fixes", "c:mdm",
            "Every Windows PC from Fleet and MeshCentral.",
            new[]
            {
                "Control centre → <b>Windows</b>. Search a PC or filter Online / Needs attention.",
                "<b>Remote desktop</b>, <b>Terminal</b> (Connect = command prompt; <b>right-click Connect → Admin PowerShell</b>), <b>Files</b>.",
                "Device panel tabs: System, Processes, Services, Notes &amp; sharing (guest support links), Software, Policies.",
                "Run script / Run command / Pop-up / Message / Power, for one PC or many (select cards → bulk bar).",
                "<b>Device groups</b>: installers and invite links that put new PCs in the right group.",
            },
            "Guest links expire and, by default, the person at the PC must click Allow."),
        new("Consoles", "📱|#5cf08a|#00b37e", "Android MDM (tablets and phones)", "c:android",
            "Headwind MDM devices and GPS.",
            new[]
            {
                "Control centre → <b>Android</b>.",
                "See devices online, battery and location; send messages; lock or locate a device.",
                "GPS units and history are in the Traccar view.",
            },
            ""),
        new("Consoles", "🛡️|#8e8cff|#4a3cff", "VPN for remote staff", "c:vpn",
            "Tailscale/Headscale access to the office network.",
            new[]
            {
                "Control centre → <b>VPN</b>: see nodes, who is online and last seen.",
                "To add a Windows PC: run the Fleet Tailscale scripts (install, then login / always-on).",
                "Remove a lost device's node so it can't reconnect.",
            },
            "Pre-auth keys expire — see the guide in the docs when scripts say 'authkey expired'."),
        new("Consoles", "🗄️|#ffb340|#ff6b1a", "Servers and ERP sessions", "c:servers",
            "ERP servers, services and Remote Desktop.",
            new[]
            {
                "Control centre → <b>Servers</b>: CPU, memory, disks, SQL and key services per ERP server.",
                "Open a remote desktop or terminal session through MeshCentral.",
                "For user sessions use the Task Manager (sign out stuck users).",
            },
            ""),
        new("Consoles", "⌨️|#5cf08a|#5ef0e0", "Terminal (shell on servers)", "c:terminal",
            "A browser shell on your containers, servers and VMs.",
            new[]
            {
                "Control centre → <b>Terminal</b>, pick a machine, Open.",
                "Linux: a root shell opens directly (every session is logged).",
                "Windows: MeshCentral terminal — Connect gives a command prompt; right-click Connect → Admin PowerShell.",
                "For one-click service restarts, logs and updates use <b>Linux hosts</b> instead of a shell.",
            },
            "Close the window to end the session."),
        new("Consoles", "💽|#5ef0e0|#0a84ff", "Storage and backups (TrueNAS)", "c:truenas",
            "Pools, snapshots, shares and OneDrive copies.",
            new[]
            {
                "Control centre → <b>TrueNAS</b>: pool health, disk temperatures, snapshots.",
                "Cloud sync tasks copy the ERP SQL backups to OneDrive hourly — check last run and failures.",
                "Use snapshots to restore an older version of a share.",
            },
            ""),
        new("Consoles", "📤|#ffe066|#ff9f0a", "Publish files to users (Downloads console)", "c:downloads",
            "Share installers, forms and profiles with the right teams.",
            new[]
            {
                "Control centre → <b>Downloads</b> → <b>Upload</b>.",
                "Give it a title, category and who should see it (everyone, admins, general or one division).",
                "Users find it on their Downloads page immediately.",
            },
            "Never upload files that contain passwords."),
        new("Consoles", "☁️|#ff9f0a|#ff6a3d", "Cloudflare, Entra, IP scanner, Assets, Imaging, Apps", "staff",
            "The other admin consoles at a glance.",
            new[]
            {
                "<b>Cloudflare</b>: DNS, tunnels and Access apps for *.example.com.",
                "<b>Microsoft Entra</b>: Microsoft 365 users, licences, sign-ins per tenant.",
                "<b>IP scanner</b>: what is on the network. <b>Assets</b>: Snipe-IT inventory.",
                "<b>Imaging</b>: FOG — image and deploy PCs. <b>Apps</b>: Docker apps on the Arch VM.",
            },
            "You only see the consoles your account is allowed to use."),
        new("Security", "📹|#ff6ad5|#bf5af2", "Watch the CCTV cameras", "cctv",
            "Live camera wall for owners and IT.",
            new[]
            {
                "Open <b>CCTV</b> from the control centre.",
                "Click a camera to enlarge it; use the grid buttons to change the layout.",
            },
            ""),
        new("Administration", "🧭|#5ef0e0|#64d2ff", "Set dashboard permissions", "perm",
            "Who may see or use each tab, console and feature.",
            new[]
            {
                "Click your name → <b>Dashboard administration</b> → <b>Permissions…</b>.",
                "Choose an AD group or one person, the area, and the level: Hidden, Read, Modify (no deleting/power/sign-out) or Full.",
                "A rule for a person wins over group rules; with no rule the normal role access applies.",
                "<b>Company switches…</b> turns features on/off for everyone (ERP in browser, downloads, CCTV, sign-in, notice banner).",
            },
            "Hidden tabs are a convenience; console and feature rules are enforced by the server."),
        new("Administration", "🔑|#5ef0e0|#0a84ff", "Vault console (Vaultwarden)", "c:vault",
            "Control Vault from the dashboard: people, organisations, settings, backups.",
            new[]
            {
                "Open it from <b>Consoles → Vault admin</b>, the <b>Vault admin</b> card on the Vault tab, or the control centre (<b>Admin consoles</b>). Unlock with your password like every console.",
                "<b>People</b>: everyone appears after their first SSO sign-in. ⋯ on a person: resend invitation, enable / disable, <b>Sign out everywhere</b> (lost laptop or phone), turn off their own two-step login (lost authenticator), unlink company sign-in, change organisation role, delete.",
                "<b>Invite</b> adds a person before their first sign-in (company e-mail domains only).",
                "<b>Organisations</b>: shared vaults with members and item counts. Create them in the vault itself (New → Organisation); delete here (type the name to confirm).",
                "<b>Settings</b>: open sign-up and allowed domains, invitations, SSO-only, master-password hints, Send, emergency access, website icons, trash, event logs, attachment limits. Changes apply at once.",
                "<b>Diagnostics</b>: versions and health; <b>Back up database</b> writes a dated copy on the vault server; <b>Make every app re-sync</b> after big changes.",
                "Push the Windows app with Fleet script <b>install-bitwarden.ps1</b>.",
            },
            "Master passwords can't be reset by IT — someone who forgets theirs loses their personal vault. Deleting a person deletes their own items for good."),
        new("Getting started", "🧭|#64d2ff|#5e5ce6", "Find your way: sidebar, Launcher and Control Center", "all",
            "Everything lives in the dashboard — you never need another login or address.",
            new[]
            {
                "The sidebar has a few headings: <b>Work</b>, <b>Company</b>, <b>Help</b>, <b>Me</b>, and for IT <b>Monitor</b>, <b>Consoles</b>, <b>Automate &amp; connect</b>, <b>Systems</b> and <b>Access</b>.",
                "Press the <b>Launcher</b> button (or <b>Ctrl+K</b>) to search every page, app and control centre; pin favourites and see recent ones.",
                "<b>Control Center</b> shows every admin console you may use, grouped: Identity &amp; access, Devices &amp; endpoints, Servers &amp; storage, Network, Office services.",
                "<b>App centre</b> lists all apps by what they do, with a live running dot.",
            },
            "Type a few letters in the Launcher — e.g. “wifi”, “vault”, “hosts” — and press Enter."),
        new("Files", "📄|#0a84ff|#5e5ce6", "Word, Excel and PowerPoint in the dashboard", "all",
            "Open and edit Office files from My files — no downloads.",
            new[]
            {
                "Open <b>My files</b> (or <b>Word / Excel / PowerPoint</b> in the sidebar) and click a file.",
                "Files open <b>read-only</b> first. Press <b>Edit</b> to change them (only where you may write).",
                "Press <b>New</b> to create a blank Word, Excel or PowerPoint file in the folder you are in.",
                "Changes save straight back to the company file server.",
                "The first time, the editors download about 10 MB (fonts and scripts). The Documents page fetches them quietly in the background and your browser keeps them, so later files open much faster.",
            },
            "If Edit is missing, the folder is read-only for you — ask IT."),
        new("Tickets & tasks", "✅|#30d158|#0a84ff", "Tasks & boards", "all",
            "Personal and team task boards, signed in with your dashboard account.",
            new[]
            {
                "Open <b>Tasks &amp; boards</b> in the sidebar.",
                "Create a project, add tasks, drag cards between columns, set due dates and assignees.",
                "Tasks you give to someone also show in their <b>Inbox</b>.",
            },
            "Use ticket for IT/HR requests and tasks for everyday to-dos."),
        new("Getting started", "💬|#bf5af2|#5e5ce6", "Ask the assistant, the Wiki and the How-to guides", "all",
            "Three places to find answers.",
            new[]
            {
                "<b>Ask the assistant</b> answers in plain words from the company’s guides and wiki; the model runs inside the company, nothing leaves.",
                "<b>Wiki</b> opens inside the dashboard (BookStack) — policies, procedures, notes.",
                "<b>How to</b> (this page) has step-by-step guides for your role.",
                "Still stuck? Use <b>Ask IT for help</b>.",
            },
            "You can ask in French, Arabic or Hindi — it is translated for you."),
        new("Consoles", "🖥️|#30d158|#0a84ff", "Linux hosts: services, logs and updates", "staff",
            "Every Linux container in one console — replaces opening Cockpit.",
            new[]
            {
                "Open <b>Control Center → Servers &amp; storage → Linux hosts</b>.",
                "Tiles show machines answering, failed services, updates waiting and disks nearly full; <b>Needs attention</b> lists the ones to look at.",
                "Open a machine: <b>Services</b> (failed first), <b>Updates waiting</b>, <b>Recent system log</b> and <b>Last update run</b>.",
                "Actions: <b>Restart / Start / Stop a service</b>, <b>Install updates</b> (runs in the background) and <b>Restart machine</b>.",
            },
            "Services that would cut the machine off (ssh, networking) are blocked on purpose. Every action is written to the audit log."),
        new("Consoles", "📶|#64d2ff|#0a84ff", "Wi-Fi, switches and IP addresses (Omada, NetBox, LAN watch)", "staff",
            "Network control centres, all inside the dashboard.",
            new[]
            {
                "<b>Wi-Fi &amp; switches</b> (Omada): access points, clients, SSIDs, ports, vouchers, firmware. The controller can run in its own container.",
                "<b>IP addresses</b> (NetBox): prefixes, addresses and devices; only NetBox admins can change records.",
                "<b>LAN watch</b>: every device seen on the office network; approve known ones, anything new is flagged.",
                "<b>IP scanner</b> finds what is on the network right now.",
            },
            "Access points keep finding their controller at the old address — it is passed on automatically."),
        new("Consoles", "🧩|#ff9f0a|#ff453a", "Workflows, scheduled jobs, AI models and workspaces", "staff",
            "The service control centres for automation and AI.",
            new[]
            {
                "<b>Workflows</b> (n8n, superadmins): list, run, enable or disable automations.",
                "<b>Scheduled jobs</b> (Healthchecks): which backups and jobs checked in on time.",
                "<b>AI models</b> (Ollama): models, memory use, try a prompt, download or remove.",
                "<b>Workspaces</b> (Kasm): browser and desktop sessions.",
            },
            "Open the console, then pick the item — the actions are on the right."),
        new("Consoles", "🖨️|#64d2ff|#30d158", "Printers and the document archive", "staff",
            "Toner, queues, test pages and scanned documents.",
            new[]
            {
                "<b>Printers</b>: status, toner/ink, queues and jobs; add a printer by IP; print a test page. The list refreshes in the background so it opens instantly.",
                "<b>Documents</b> (Paperless): search the archive, tags and inbox.",
            },
            "A printer shown offline may just be asleep — print a test page to wake it."),
        new("Administration", "🗺️|#5e5ce6|#64d2ff", "Monitor: map, incidents, maintenance, backups", "staff",
            "Is everything healthy, and what did we do about it?",
            new[]
            {
                "<b>Infrastructure map</b>: the whole estate, live and clickable.",
                "<b>Incidents</b>: what went down and how long it took. <b>Maintenance</b>: planned work that silences alerts.",
                "<b>Reliability &amp; backups</b> and <b>Capacity planner</b>: backups, certificates, storage and when it runs out.",
                "<b>Logs</b>, <b>Runbooks</b>, <b>IT checklist</b> and <b>Estate report</b> support the daily routine.",
            },
            "Put systems in Maintenance before planned work so nobody gets paged."),
        new("Administration", "🔗|#8e8cff|#4a3cff", "Automate & connect: SSO, API gateway, Ecosystem", "admin",
            "How the apps are joined together.",
            new[]
            {
                "<b>Single sign-on</b>: who signs in to what, and failures (Authentik).",
                "<b>API gateway</b>: every call between the dashboard and the apps goes through allow-lists, rate limits and a log.",
                "<b>Ecosystem</b>: all apps in one picture with status and how they connect.",
                "<b>Automations</b>: routines that message your phone (down watch, storage guard, morning digest).",
            },
            "Phone alerts use the ntfy app — subscribe once under Me → Phone alerts."),
        new("Administration", "🏗️|#ff9f0a|#30d158", "Where apps run: containers, domain join and backups", "admin",
            "Each app has its own container, joined to the domain and backed up nightly.",
            new[]
            {
                "Apps run in their own containers (Authentik 130, BookStack 131 … Vikunja 144; NetBox 116, Omada 117, Prometheus 119, Grafana 120, LAN watch 121, Traccar 122). The dashboard server only keeps the glue.",
                "Linux containers are in the <b>corp.example.com</b> domain (computer accounts LNX-…); domain admins can sign in with their AD password. Vaultwarden (Alpine) has the computer account only; the Arch VM needs its own join script.",
                "A nightly Proxmox backup at 03:30 covers containers 114–122, 124 and 130–144 (7 daily, 4 weekly copies).",
                "GPS devices report to your Traccar server.",
            },
            "Container firewalls only accept the dashboard server — to reach an app, use the dashboard."),
        new("Administration", "🗂️|#30d158|#0a84ff", "IT desk: approvals, renewals, backups and your daily log", "admin",
            "Automations that follow the paperwork side of IT, not just the servers.",
            new[]
            {
                "Open <b>Automations</b> (superadmins). Switch on <b>Phone alerts</b> first (Me → Phone alerts) — messages go to your phone.",
                "<b>Backup watch</b> replaces the nightly Proxmox e-mails: you hear only about a failed, stale or missing backup, plus one clean/not-clean line at 08:15.",
                "Under <b>IT desk</b>, add each <b>request waiting for approval</b> (printer, Wi-Fi extender, NAS, vendor invoice…) with the approver. <b>Purchase follow-up</b> reminds you after 3 days; change the status to Approved / Bought when answered.",
                "Add every <b>renewal or licence</b> (TallyPrime rental, SIM plans, domains, certificates) with its date. <b>Renewals &amp; licences</b> pushes 30, 14, 7 and 1 day before.",
                "<b>Daily work log</b> drafts today's activity from what you did in the dashboard at 17:30 — press <b>Copy</b> and paste it into the timesheet.",
            },
            "Each automation has Run now to try it straight away, and a log of what it sent."),
        new("Dashboard", "🖱️|#64d2ff|#5e5ce6", "The right-click menu", "all",
            "Right-click anywhere in the dashboard for the actions that fit what you clicked.",
            new[]
            {
                "On a <b>link or card</b>: Open, Open in new tab, Copy link address, Add to Quick links.",
                "On <b>selected text</b>: Copy, Ask the assistant, Translate, Search the web.",
                "In a <b>text box</b>: Cut, Copy, Paste, Select all.",
                "On an <b>empty area</b>: Back, Forward, Reload, Home, Launcher, Search everything, <b>Go to</b> (every section and page), <b>This page</b> (add to Quick links, copy link, print), <b>Dashboard</b> (style and wallpaper, full screen) and, for IT, <b>IT tools</b>.",
                "Use the arrow keys, Enter and Esc if you prefer the keyboard. Hold <b>Shift</b> while right-clicking to get the browser's own menu. The Office editors, terminal and maps keep their own menus.",
                "Press <b>?</b> anywhere for the keyboard cheat sheet. Handy: <b>g</b> then <b>h</b> (Home), <b>c</b> (Control Center), <b>a</b> (Alerts), <b>t</b> (Tasks), <b>d</b> (Documents), <b>i</b> (Infrastructure map).",
            },
            "On a phone or tablet, press and hold instead of right-clicking."),
        new("Consoles", "🔑|#8e8cff|#4a3cff", "Sign-in admin: people, groups and recovery links", "admin",
            "Manage who can sign in (Authentik) without opening it.",
            new[]
            {
                "Open <b>Control Center → Identity &amp; access → Sign-in admin</b> (asks for your password once every 30 minutes).",
                "<b>People</b>: everyone who can sign in, with groups and their signed-in sessions. Actions: <b>Switch off / on</b>, <b>Send recovery link</b> (shown once — give it to the person privately), <b>Sign out everywhere</b>, <b>Add to / Remove from a group</b>.",
                "<b>Apps</b> lists what sign-in protects; <b>Groups</b> the member counts; <b>Sign-in events</b> the latest successes and failures.",
                "Administrators, service accounts and the administrator groups are <b>protected</b> — they can't be changed here, by design.",
            },
            "Everything you do is written to the audit log with your name."),
        new("Dashboard", "🌙|#64d2ff|#5e5ce6", "Since yesterday: what happened overnight", "admin",
            "A card at the top of Home for superadmins.",
            new[]
            {
                "Lists what went down for more than 10 minutes and came back, what the automations told your phone, and notable changes (service restarts, Cloudflare, joiner/leaver jobs).",
                "Press <b>Show all</b> for the full list; it covers the last 16 hours.",
                "Above it the <b>IT desk</b> strip shows requests waiting, the next renewal and today's work log.",
            },
            "Nothing to show? The card hides itself."),
        new("People", "🔗|#30d158|#00a86b", "Share one link so people can ask for their accounts", "admin",
            "Send a single link to anyone. They fill in a form; you review it and the accounts are created everywhere.",
            new[]
            {
                "Open <b>Onboarding</b> and press <b>Sharable link</b>. Give the link a name, choose how many days it works and how many people may use it, then press <b>Create a link and copy it</b>.",
                "Send the link by e-mail or WhatsApp. It opens a simple form on any phone or PC — no sign-in needed. Nothing is created yet; each person who fills it in appears in your list as <b>Needs HR review</b> (you also get a task, and a card on Home).",
                "Open the request. Check their details, then choose the <b>company and department</b>, the <b>OU</b> in Active Directory, the <b>dashboard permission</b> (standard, read-only or site admin) and any <b>groups</b>. Press <b>Approve &amp; set up</b>.",
                "The automation creates the AD account in that OU with those groups, asks the sign-in system (Authentik) to read it straight away, and makes the Snipe-IT user, the HR ticket and IT tasks. The first password is shown to you once.",
                "Everyone else — Zammad, BookStack, Vikunja, Traccar and the other single-sign-on apps — creates their profile the first time the person signs in. Switch a link off or delete it at any time.",
                "<b>A senior person asked you for an account?</b> Press <b>Create account now</b> (IT administrators only). Fill in one screen, say who asked and why, tick the confirmation and press <b>Create now</b> — no form and no second review. The request is saved on the record, in the ticket and in the audit log.",
                "<b>Save time:</b> pick a <b>role preset</b> (Accounts executive, ERP user, HR, IT junior admin, Field staff, Manager — or save your own) and the department, groups, access, devices and software fill in. Use <b>Import list</b> to paste many people at once and <b>Export</b> to download the list.",
                "After approval the system also makes the follow-up tasks (devices, software, documents, buddy, first-week and 30-day check-ins, probation review), a VPN setup key if VPN was ticked, and a printable <b>welcome sheet</b>. The <b>Onboarding watch</b> automation reminds you about anything that stalls.",
            },
            "Administrator groups can never be given from this screen. If someone needs admin rights, use AD Manager."),
        new("People", "🚪|#ffb340|#ff453a", "Someone is leaving: share one link, or switch them off now", "admin",
            "The mirror of onboarding: managers report leavers through one link, you review, and the access is switched off everywhere.",
            new[]
            {
                "Open <b>Leaving</b> and press <b>Sharable link</b>. Create a link and send it to the managers. They say who is leaving, the last day, who takes over and what equipment they hold. <b>Nothing is switched off by the form.</b>",
                "Each answer appears at the top of Leaving as a <b>request</b> (and on Home). Press <b>Open for …</b> to turn it into a normal leaving process with the checklist, preview and schedule, or <b>Dismiss</b> it.",
                "When you schedule a leaving process, dated tasks are created: hand-over (2 days before), exit interview (3 days before), equipment collection (last day), mailbox and licences, final settlement and experience letter (day after).",
                "On the last day the system switches off AD, single sign-on, Snipe-IT, Zammad, the vault and the person's VPN devices (Headscale), signs them out everywhere and moves their NAS folder. Nothing is deleted.",
                "<b>A senior person asked you to remove someone right now?</b> Press <b>Switch off now</b> (IT administrators only): choose the person, say who asked and why, type their username and confirm. It starts at once and the request is kept on the record and in the audit log.",
                "The <b>Offboarding watch</b> automation nudges you about waiting requests, drafts close to the last day, a switch-off that did not happen and equipment still not returned a week later.",
            },
            "Administrators and service accounts can never be switched off from here — an administrator does that by hand."),
    };
}
