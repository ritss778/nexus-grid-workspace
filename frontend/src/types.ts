export type Level = "none" | "read" | "modify" | "full";

export interface Theme { style?: "ios" | "android"; accent?: string; accent2?: string; wallpaper?: string; lock?: boolean; effects?: "full" | "balanced" | "light" }
export interface CardGroup { name: string; cards: string[] }
export interface Tab { key: string; label: string; icon: string; section: string; groups: CardGroup[] }
export interface Layout { name?: string; tabs: Tab[]; home_panels: string[]; theme?: Theme; greeting?: string; quick_links?: QuickLink[] }
export interface QuickLink { label: string; href: string; folder?: string }
export interface CardInfo { name: string; icon: string; description: string; href: string; live: boolean }

export interface Me {
  user: {
    username: string; name: string; first_name: string; email: string; title: string; role: string; role_label: string;
    division: string; division_label: string; department: string; department_name: string; superadmin: boolean; manager: boolean; hr?: boolean; photo?: string | null;
  };
  csrf: string;
  divisions?: { key: string; name: string }[];
  notice?: string;
  perms: Record<string, Level>;
  consoles: Record<string, { label: string; level: Level }>;
  layout: Layout;
  layout_source: Record<string, unknown>;
  cards: Record<string, CardInfo>;
  prefs: Prefs;
  home_layout_default?: HomeLayout | null;   // company-wide Home arrangement set by a manager
}

export interface HomeLayout { left: string[]; right: string[]; top?: string[]; hidden?: string[]; compact?: string[] }   // top = full width; compact = fixed small height
export interface Prefs {
  home_layout?: HomeLayout | null;            // the person's own arrangement of the Home cards
  theme?: Theme;
  hidden_panels?: string[];
  panel_order?: string[];
  quick_links?: QuickLink[];
  sidebar_collapsed?: boolean;
  overview_open?: boolean;
  compact?: boolean;
  sidebar_mode?: "full" | "mini";            // the left rail: full width or an icon strip
  overview_panels?: string[];                 // which Overview panels are shown, in order
  overview_folded?: string[];                 // panels folded to their title
  notes?: string;                             // the Overview's scratch notes (follow the account)
  recent?: { to: string; label: string; icon: string }[];   // recently opened pages
  classic?: boolean;                          // use the previous (legacy) shell
}

export interface Alert { key: string; cat: string; sev: "critical" | "warning" | "info"; title: string; detail: string; value?: string; link?: string; src?: string; since?: number; rule?: string; example?: string }
export interface Alerts { items: Alert[]; counts: Record<string, number>; cats: Record<string, string>; errors: string[]; generated?: number; resolved?: { title: string; at: number; since: number }[] }
