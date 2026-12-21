// Guided tours (driver.js, MIT — pinned 1.11.0). A tour highlights one part of the page at a time with a short explanation.
// Steps point at stable data-tour anchors in the shell and pages, never at styling classes. A step whose element is not on screen
// (e.g. the sidebar on a phone, a card this person cannot see) is skipped, so one tour fits every role and screen size.
// Start a tour from anywhere with the address ?tour=<name> (the shell picks it up), or call startTour(name).
// driver.js and its stylesheet load only when a tour starts.

import "driver.js/dist/driver.css";          // small (~3 KB); the library itself loads only when a tour starts

type Step = { el?: string; alt?: string; title: string; text: string; side?: "top" | "bottom" | "left" | "right" | "over" };
const TOURS: Record<string, { name: string; steps: Step[] }> = {
  home: {
    name: "Dashboard basics",
    steps: [
      { title: "Welcome to NEXUS-GRID", text: "A one-minute tour of the dashboard. Use the arrow keys or the buttons to move; Esc ends it." },
      { el: "welcome", title: "Your day at a glance", text: "The greeting line shows what needs you right now — alerts, meetings, unread news." },
      { el: "home-views", title: "Views", text: "Switch between the full overview, your day and focus, live operations and the estate numbers." },
      { el: "home-search", title: "Ask or find anything", text: "Type to search pages, people and tickets. Ask AI answers questions; start with “?” to ask straight away." },
      { el: "quick-actions", title: "Quick actions", text: "The things people do most: raise a ticket, book a room, request leave, write a note, start a document." },
      { el: "kpis", title: "Live health", text: "Estate health, active alerts, services online and the newest SQL backup. Tap a number to open the details." },
      { el: "card:Priority Alerts", title: "Priority alerts", text: "The alerts that matter most, critical first. Filter them here or open the full Alerts Center." },
      { el: "card:Your Day & Schedule", title: "Your day", text: "Meetings, visitors, birthdays and who is away today." },
      { el: "card:My Tasks", title: "My tasks", text: "Tasks people sent you from the ticket system, late ones first." },
      { el: "card:Focus & Quick Notes", title: "Focus & notes", text: "A focus timer and quick notes that sync to every device." },
      { el: "quick-links", title: "Your quick links", text: "Your own shortcuts. Press Edit to add, rename, reorder or remove them." },
      { el: "omnibar", title: "Search everything", text: "Search every page, console and action from anywhere — or press Ctrl K." },
      { el: "new", title: "Create", text: "Make a ticket, task, booking, note or document from any page." },
      { el: "bell", title: "Notifications", text: "Alerts and things waiting for you. The colour shows the most serious one." },
      { el: "launcher", title: "App launcher", text: "Every app and console you can open, in one grid (Ctrl Space)." },
      { el: "theme", title: "Make it yours", text: "Themes, wallpapers, display size and smoothness — saved to your account." },
      { el: "sidebar", alt: "mobbar", title: "Everything else", text: "All pages, grouped by purpose. Only what your access allows is listed." },
      { el: "me", title: "You", text: "Your profile, equipment, phone alerts and settings. You can restart this tour from here." },
      { title: "That's it", text: "Press ? any time for keyboard shortcuts. More step-by-step help is in How-to guides." },
    ],
  },
  infra3d: {
    name: "Infrastructure 3D",
    steps: [
      { el: "i3-stage", title: "The estate as a stack", text: "Four tiers, top to bottom: internet & Cloudflare, firewall & LAN, the Proxmox host & storage, and every server grouped by purpose. Drag to turn it, scroll or pinch to zoom, click anything for details." },
      { el: "i3-bar", title: "Choose the links", text: "The blue line is the traffic path from the internet to the host. Add LAN, sign-in (AD) or public-site links to see who connects to what; find any system by name, IP or VM ID." },
      { el: "i3-tiers", title: "Jump to a tier", text: "Each tier with its system count. Red means something there is not responding. The full list of systems is underneath for keyboard and screen-reader use." },
    ],
  },
  explorer: {
    name: "Data Explorer",
    steps: [
      { el: "dx-sources", title: "Pick your data", text: "Live dashboard data you have access to — infrastructure, alerts, people, mobile bills — or your own CSV or JSON file (from Excel: Save As → CSV)." },
      { el: "dx-walker", title: "Drag to chart", text: "Drag fields onto X and Y, colour or size. Measures are numbers, dimensions are categories and dates." },
      { el: "dx-walker", title: "Nothing leaves your browser", text: "Charts are computed on this device. Uploaded files are never sent to the server." },
    ],
  },
};

const visible = (el: Element | null): el is HTMLElement => {
  if (!el) return false;
  const r = (el as HTMLElement).getBoundingClientRect(), cs = getComputedStyle(el as HTMLElement);
  return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none";
};
const find = (key?: string) => (key ? document.querySelector(`[data-tour="${CSS.escape(key)}"]`) : null);

let running = false;
export async function startTour(name: string) {
  const t = TOURS[name];
  if (!t || running) return;
  running = true;
  try {
    const { driver } = await import("driver.js");
    const steps = t.steps.flatMap(s => {
      if (!s.el) return [{ popover: { title: s.title, description: s.text } }];
      const el = [find(s.el), find(s.alt)].find(visible);
      return el ? [{ element: el, popover: { title: s.title, description: s.text, side: s.side } }] : [];
    });
    if (!steps.length) { running = false; return; }
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.effects === "light";
    const d = driver({
      steps, showProgress: true, progressText: "{{current}} of {{total}}", allowClose: true, animate: !reduce, smoothScroll: !reduce,
      overlayOpacity: 0.55, stagePadding: 6, stageRadius: 14, popoverClass: "nexus-tour",
      nextBtnText: "Next", prevBtnText: "Back", doneBtnText: "Done",
      onDestroyed: () => { running = false; try { localStorage.setItem(`ga-tour-${name}`, "done"); } catch { /* private */ } },
    });
    d.drive();
  } catch { running = false; }
}

/** True once a tour was finished or dismissed on this browser. */
export const tourSeen = (name: string) => { try { return !!localStorage.getItem(`ga-tour-${name}`); } catch { return true; } };
export const markTourSeen = (name: string) => { try { localStorage.setItem(`ga-tour-${name}`, "dismissed"); } catch { /* private */ } };
