// KILO's little speeches. Keep them warm, short and workplace-friendly.
export const MOTIVATION = [
  "Small steps still count. Tick one thing off and I'll do a happy dance. 💃",
  "Hydration check! 💧 A glass of water is a tiny productivity hack.",
  "You're doing better than you think. Seriously. My sensors say so. 🤖",
  "Stuck? Break it into the smallest next step. Then do just that one.",
  "Two-minute rule: if it takes less than two minutes, do it now!",
  "Stretch break! Roll those shoulders — robots can't, so do it for me. 🙆",
  "Done is better than perfect. Ship it! 🚀",
  "Focus mode tip: close the tabs you don't need. I'll guard this one.",
  "Remember to thank a colleague today — it makes two people's day. 💙",
  "Great work deserves a shout-out. Who helped you this week?",
  "Eat the frog: do the hardest task first, the rest feels easy after.",
  "Got an idea to make work easier? Share it on the Ideas board! 💡",
  "Deep breath in… and out. Okay, let's crush the next task.",
  "Fun fact: robots don't need coffee, but you might. ☕ Just saying.",
  "Your future self will thank you for the task you finish right now.",
];
export const greeting = (first: string, hour: number) => {
  const g = hour < 5 ? "Burning the midnight oil" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  return `${g}, ${first}! 👋`;
};
export const statusLine = (m: { tasks_late?: number; tasks_today?: number; tickets_open?: number }) => {
  if ((m.tasks_late || 0) > 0) return `${m.tasks_late} task${m.tasks_late === 1 ? " is" : "s are"} overdue — want help picking where to start?`;
  if ((m.tasks_today || 0) > 0) return `${m.tasks_today} task${m.tasks_today === 1 ? "" : "s"} due today. You've got this! 💪`;
  if ((m.tickets_open || 0) > 0) return `You have ${m.tickets_open} open ticket${m.tickets_open === 1 ? "" : "s"}. I'm keeping an eye on them.`;
  return "Your plate looks clear. Perfect time for something you enjoy! ✨";
};
export const CHIPS: [string, string][] = [["🧭 Guide me around", "Give me a quick tour of the dashboard: the 5 most useful pages for me and what each is for."],
  ["📰 What's new in the company?", "What's going on in the company? Summarise the latest news and upcoming events."],
  ["⚡ Boost my productivity", "Look at my tasks and tickets and help me plan my day: what first, what next, and one focus tip."],
  ["🏆 My achievements", ""], ["🥱 I'm bored!", ""]];
