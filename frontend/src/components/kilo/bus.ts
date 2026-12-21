// Open KILO from anywhere (palette, context menu, Home search, old /ask links).
export type KiloTab = "chat" | "tasks" | "tickets" | "hub";
export const openKilo = (tab: KiloTab = "chat", q?: string) => window.dispatchEvent(new CustomEvent("kilo-open", { detail: { tab, q } }));
