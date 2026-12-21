"""NEXUS-GRID WORKSPACE — Synapse module: people may only invite / start chats with people of their own team.

"all" (administrators, people without a team, the bot) may reach and be reached by anyone. The map is kept by the
dashboard in the bot's account data (type nexus.divisions): {"users": {"alice": "all", "bob": "sales", ...}}.
Install: copy into Synapse's Python environment and add to homeserver.yaml (docs/CHAT.md):

    modules:
      - module: nexus_divisions.DivisionGate
        config: {bot: "@nexusbot:chat.example.com"}
"""
import logging
import time
from collections.abc import Mapping   # Synapse hands account data back as an immutable mapping, not a dict

from synapse.module_api import NOT_SPAM, errors

log = logging.getLogger("nexus_divisions")


class DivisionGate:
    def __init__(self, config, api):
        self.api = api
        self.bot = config.get("bot", "@nexusbot:chat.example.com")
        self._m, self._t = {}, 0.0
        api.register_spam_checker_callbacks(user_may_invite=self.may_invite, user_may_create_room=self.may_create)

    @staticmethod
    def parse_config(config):
        return config or {}

    async def _map(self):
        if time.time() - self._t > 60:
            try:
                d = await self.api.account_data_manager.get_global(self.bot, "nexus.divisions")
                if d and isinstance(d.get("users"), Mapping):
                    self._m = dict(d["users"])
                self._t = time.time()
            except Exception as e:   # noqa: BLE001
                log.warning("team map: %r", e)
        return self._m

    async def _div(self, mxid):
        if mxid == self.bot or mxid.startswith("@livekit"):
            return "all"
        return (await self._map()).get(mxid.split(":", 1)[0].lstrip("@").lower(), "")

    async def may_invite(self, inviter, invitee, room_id):
        a, b = await self._div(inviter), await self._div(invitee)
        if "all" in (a, b) or (a and a == b):
            return NOT_SPAM
        return errors.Codes.FORBIDDEN

    async def may_create(self, user_id, room_config=None):
        return NOT_SPAM if await self._div(user_id) else errors.Codes.FORBIDDEN
