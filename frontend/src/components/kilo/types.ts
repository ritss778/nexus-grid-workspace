// Shared types for KILO chat messages, action cards, sources, page offers and briefings.

export type TicketCard = {
  id: string;
  kind: "ticket";
  name: string;
  title: string;
  body: string;
};

export type TaskCard = {
  id: string;
  kind: "task";
  name: string;
  title: string;
  due: string;
};

export type RequestCard = {
  id: string;
  kind: "request";
  name: string;
  description: string;
  prefill: Record<string, unknown>;
  filled: { label: string; value: string }[];
};

export type AssetCardItem = {
  id: string | number;
  tag: string;
  name: string;
  model: string;
  serial: string;
  assigned: string;
  status: string;
  location: string;
};

export type AssetsCard = {
  id: string;
  kind: "assets";
  to: string;
  items: AssetCardItem[];
};

export type KiloCardData = TicketCard | TaskCard | RequestCard | AssetsCard;

export type CardState = {
  status: "open" | "done" | "cancelled" | "expired";
  say?: string;
  to?: string;
  error?: string;
  title?: string;
  body?: string;
  due?: string;
};

export type SourceKind = "guide" | "policy" | "document" | "wiki" | "company" | string;

export type KiloSource = {
  title: string;
  kind: SourceKind;
  to: string;
};

export type PlaceOffer = {
  label: string;
  say: string;
  edit?: boolean;
};

export type PlaceInfo = {
  page: string;
  record?: string | null;
  offers: PlaceOffer[];
};

export type BriefingItem = {
  icon: string;
  text: string;
  to: string;
  urgent?: boolean;
};

export type BriefingInfo = {
  date: string;
  hour: number;
  first: string;
  items: BriefingItem[];
};

export type ChatMsg = {
  id?: string;
  role: "user" | "assistant";
  content: string;
  nav?: { to: string; label: string }[];
  sources?: KiloSource[];
  card?: KiloCardData | null;
  cardState?: CardState;
  briefing?: BriefingInfo;
  fact?: Record<string, unknown>;
};
