// A console is described by data (views, cards, actions); one framework draws all of them the same way.
export type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export type Fmt = "img" | "ago" | "date" | "bytes" | "pct" | "bool" | "num" | "list" | "secs" | "ms" | "money" | "text" | "epoch";
export type Tone = "ok" | "warn" | "crit" | "info" | "";

export interface Field { key: string | ((it: Item) => unknown); label: string; fmt?: Fmt }
export interface Suggest { route: string; pick: (d: Item) => Item[]; value: (x: Item) => string; label: (x: Item) => string; sub?: (x: Item) => string }
export interface FormField { key: string; label: string; type?: "text" | "number" | "password" | "textarea" | "checkbox" | "select" | "email"; options?: (data: Item, it?: Item) => [string, string][]; required?: boolean; init?: (it?: Item) => unknown; initData?: (data: Item) => unknown; hint?: string; placeholder?: string; suggest?: Suggest }
export interface Action {
  label: string; route: string; icon?: string;
  body?: (it: Item, form: Item) => Item;
  form?: FormField[];
  confirm?: "yes" | "type";          // "type": type the item's name
  confirmName?: (it: Item) => string;
  danger?: boolean;
  need?: "modify" | "full";
  when?: (it: Item) => boolean;
  open?: (res: Item, it: Item) => string | null; // the action returns something to open in a window (remote desktop, terminal)
  multi?: boolean;                  // available for a selection of several items
  custom?: "aduser" | "adpassword";                 // opens a purpose-built dialog instead of the generic form
  go?: (it: Item) => string;         // goes to another page of the app instead of calling the console
  quick?: boolean;                   // also shown as an icon button on the card itself
}
export interface Toggle {               // an on/off switch on the card (and in the details)
  label: string; route: string;
  on: (it: Item) => boolean;
  body: (it: Item, on: boolean) => Item;
  need?: "modify" | "full";
  when?: (it: Item) => boolean;
  confirmOff?: string;                 // ask before switching off
}
export interface View {
  key: string; label: string; icon?: string; section?: string;
  route: string | ((p: Item) => string);
  pick: (d: Item) => Item[];
  id: (it: Item) => string;
  title: (it: Item) => string;
  subtitle?: (it: Item) => string;
  status?: (it: Item) => [string, Tone] | null;
  badges?: (it: Item) => (string | [string, Tone])[];
  fields?: Field[];
  meter?: (it: Item) => [number, string] | null;  // a bar on the card, e.g. disk or battery
  filters?: [string, (it: Item) => boolean][];
  actions?: Action[];
  toolbar?: Action[];
  detail?: string;                   // GET route for more detail, ?id=
  detailParam?: (it: Item) => Record<string, string>;
  icon_of?: (it: Item) => string;
  empty?: string;
  map?: { lat: (it: Item) => number | null | undefined; lon: (it: Item) => number | null | undefined };   // show the items on a map
  trackRoute?: (it: Item, hours: number) => string;                                   // GET route that returns a route for one item
  tree?: boolean;                                                      // AD: browse OUs as a tree
  custom?: "nexusmdm" | "playback" | "enrol-windows" | "enrol-android" | "enrol-vpn" | "gpo" | "adadvanced" | "chart" | "power" | "scripts";   // a purpose-built view instead of cards
  toggles?: Toggle[];
  sorts?: [string, (a: Item, b: Item) => number][];                     // sort options for the cards
  groupBy?: [string, (it: Item) => string][];                           // group the cards under headings
  panels?: { title: string; route: (it: Item) => string | null; pick?: (d: Item) => unknown; cols?: string[] }[];   // extra sections in the details, loaded when opened
}
export interface Overview {
  route: string;
  tiles: (d: Item) => [string, unknown, Tone?, string?][];  // label, value, tone, view to open
  lists?: (d: Item) => { title: string; rows: [string, string, Tone?][] }[];
}
export interface Spec { area: string; title: string; sub: string; icon: string; color: [string, string]; group: string; overview?: Overview; views: View[]; web?: (d: Item) => string | undefined }
