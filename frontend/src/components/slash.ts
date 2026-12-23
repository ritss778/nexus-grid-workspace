// Slash commands for the command palette. Pure definitions + parsing/filtering; permissions mirror the menu via can() and searchEntries.
export interface SlashCommandDef {
  cmd: string;
  desc: string;
  example: string;
  icon: string;
  needsArg?: boolean;
  /** Return false when the person may not open the target page. */
  allow: (ctx: SlashPermCtx) => boolean;
}

export interface SlashPermCtx {
  can: (perm: string) => boolean;
  hasRoute: (prefix: string) => boolean;
  hasChat: boolean;
}

export const SLASH_COMMANDS: SlashCommandDef[] = [
  {
    cmd: "ticket",
    desc: "Ask KILO to open a ticket (empty: open form)",
    example: "/ticket printer offline",
    icon: "ticket",
    allow: c => c.can("tab:tickets"),
  },
  {
    cmd: "task",
    desc: "Add a task with KILO (empty: open Tasks)",
    example: "/task call supplier",
    icon: "check-square",
    allow: c => c.hasRoute("/tasks"),
  },
  {
    cmd: "remind",
    desc: "Set a reminder with KILO (empty: open Tasks)",
    example: "/remind send report at 4pm",
    icon: "bell",
    allow: c => c.hasRoute("/tasks"),
  },
  {
    cmd: "ask",
    desc: "Ask KILO a question",
    example: "/ask how do I reset VPN",
    icon: "sparkles",
    allow: () => true,
  },
  {
    cmd: "briefing",
    desc: "Open KILO and show your briefing card",
    example: "/briefing",
    icon: "sun",
    allow: () => true,
  },
  {
    cmd: "call",
    desc: "Call a colleague or extension number",
    example: "/call 104",
    icon: "phone-call",
    allow: () => true,
  },
  {
    cmd: "chat",
    desc: "Start a chat with a colleague",
    example: "/chat ali",
    icon: "message",
    allow: c => c.hasChat && c.hasRoute("/chat"),
  },
  {
    cmd: "request",
    desc: "Open a request form from the catalog",
    example: "/request laptop",
    icon: "file-text",
    allow: c => c.hasRoute("/requests"),
  },
  {
    cmd: "leave",
    desc: "Open Leave",
    example: "/leave",
    icon: "calendar",
    allow: c => c.hasRoute("/leave"),
  },
  {
    cmd: "room",
    desc: "Open room bookings",
    example: "/room",
    icon: "calendar-clock",
    allow: c => c.hasRoute("/bookings"),
  },
  {
    cmd: "note",
    desc: "Open Notes",
    example: "/note",
    icon: "pencil",
    allow: c => c.hasRoute("/notes"),
  },
  {
    cmd: "translate",
    desc: "Open Translate",
    example: "/translate",
    icon: "languages",
    allow: c => c.hasRoute("/translate"),
  },
  {
    cmd: "phone",
    desc: "Open the softphone",
    example: "/phone",
    icon: "phone",
    allow: () => true,
  },
  {
    cmd: "theme",
    desc: "Switch look to light or dark",
    example: "/theme dark",
    icon: "moon",
    allow: () => true,
  },
  {
    cmd: "status",
    desc: "Change your chat status",
    example: "/status busy",
    icon: "user",
    allow: c => c.hasChat,
  },
  {
    cmd: "help",
    desc: "List all commands",
    example: "/help",
    icon: "help",
    allow: () => true,
  },
];

export interface ParsedSlash {
  /** First token after "/" in lowercase (no spaces). */
  cmd: string;
  /** Everything after the first whitespace run, trimmed. */
  arg: string;
  /** True when the user has typed at least one space after the command name. */
  hasSpace: boolean;
}

export function parseSlash(raw: string): ParsedSlash {
  const body = raw.slice(1);
  const m = /^(\S*)(\s+([\s\S]*))?$/.exec(body);
  return {
    cmd: (m?.[1] || "").toLowerCase(),
    arg: (m?.[3] || "").trim(),
    hasSpace: Boolean(m?.[2]),
  };
}

export function allowedSlashCommands(
  can: (perm: string) => boolean,
  searchEntries: { to: string }[],
  hasChat: boolean,
): SlashCommandDef[] {
  const routes = new Set(searchEntries.map(e => e.to.split("?")[0]));
  const hasRoute = (prefix: string) => {
    for (const r of routes) {
      if (r === prefix || r.startsWith(prefix + "/")) return true;
    }
    return false;
  };
  const ctx: SlashPermCtx = { can, hasRoute, hasChat };
  return SLASH_COMMANDS.filter(c => c.allow(ctx));
}

export function filterSlashCommands(commands: SlashCommandDef[], prefix: string): SlashCommandDef[] {
  const p = prefix.toLowerCase();
  if (!p) return commands;
  return commands.filter(c => c.cmd.startsWith(p));
}
