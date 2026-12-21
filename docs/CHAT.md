# Chat & calls

The dashboard has its own chat and calling app (Chat & calls in the sidebar): direct chats, groups and team rooms,
files, photos and voice notes, reactions, replies, edits, forwarding, search, polls, pinned and saved messages,
threads, scheduled messages, status / Do not disturb, voice and video calls, screen sharing and group meetings, and
"!ticket" / "!task" from any chat. Messages are turned into tickets and tasks from the message menu too.

Two open-source servers do the work. NEXUS-GRID WORKSPACE does not include or install them; install them from their
own projects (links below) on a Debian machine or container you control:

- **Matrix Synapse** stores rooms and messages — https://element-hq.github.io/synapse/latest/setup/installation.html
- **LiveKit** carries voice, video and screen share — https://docs.livekit.io/home/self-hosting/deployment/

Synapse never has to be reachable from the internet: the dashboard talks to it for each person. Only LiveKit's call
signalling (a WebSocket under `/livekit/sfu/`) and its media ports must be reachable by browsers.

## 1. Synapse

`homeserver.yaml` (or a file in `conf.d/`) — the parts that matter:

```yaml
server_name: chat.example.com
public_baseurl: https://chat.example.com/
enable_registration: false
federation_domain_whitelist: []          # no federation
url_preview_enabled: false
max_upload_size: 100M
presence: {enabled: true}
user_directory: {enabled: true, search_all_users: false}
jwt_config:                               # the dashboard signs people in with a short JWT
  enabled: true
  secret: "<the JWT secret you also give the dashboard>"
  algorithm: HS256
  issuer: nexus-dashboard
rc_login:                                 # the dashboard signs many people in from one address
  address: {per_second: 2, burst_count: 30}
  account: {per_second: 1, burst_count: 20}
modules:                                  # keep teams apart (optional: only matters when teams are set up)
  - module: nexus_divisions.DivisionGate
    config: {bot: "@nexusbot:chat.example.com"}
```

Copy `tools/chat/nexus_divisions.py` into Synapse's Python environment (next to its other packages) and restart it.

Create the bot account and an access token for it (as a Synapse administrator, e.g. with `register_new_matrix_user
-a`, then log in once to get its token). The bot must be a Synapse **server admin**: it creates accounts and rooms.

Give the dashboard two addresses: the client API (e.g. `http://synapse.lan:8008`) and the admin API. Serve the admin API
(`/_synapse/admin/`) only to the dashboard server — never to anyone else.

## 2. LiveKit

Install LiveKit with an API key and secret. Put it behind your reverse proxy under `/livekit/sfu/` on the public
chat address, and open its media ports to the internet (by default UDP 50000–50100 and TCP 7881 for TURN/TCP fallback).
The dashboard mints call tokens itself; no separate token service is needed.

## 3. The dashboard

In **nexus-setup → Chat & calls** fill in:

| Setting | Example |
|---|---|
| Synapse client API (from this server) | `http://synapse.lan:8008` |
| Synapse admin API (from this server) | `http://synapse.lan:8448` |
| Matrix server name | `chat.example.com` |
| LiveKit address for browsers | `wss://chat.example.com/livekit/sfu` |
| LiveKit API (from this server) | `http://livekit.lan:7880` |
| JWT secret | same as Synapse's `jwt_config.secret` |
| Bot user / bot access token | `nexusbot` / token from step 1 |
| LiveKit API key / secret | from LiveKit's config |
| People who reach every team | optional, comma-separated sign-in names |

Restart the dashboard. Within five minutes the bot creates everyone's chat account, one room per team
(`settings.json` → `structure.divisions`), an "Everyone" announcements room and "IT Help".

The dashboard's web address must allow the microphone, camera and screen capture for itself (the shipped nginx
headers do: `Permissions-Policy: camera=(self), microphone=(self), display-capture=(self)`) and its Content Security
Policy must allow `wss://<your chat address>` in `connect-src`.

## Privacy

Rooms made by the dashboard are not end-to-end encrypted, so the bot, search, ticket hand-off and summaries work.
Messages live only on your Synapse server. "Summarise with AI" uses the private AI model you configured (module "ai");
nothing is sent to an outside service.
