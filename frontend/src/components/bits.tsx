import {
  Activity, ActivitySquare, AppWindow, Bell, BellOff, BookOpen, Box, Camera, ChevronRight, CircleHelp, Cloud, Cpu, Database, Disc, Folder,
  Gauge, HardDrive, Home, KeyRound, Laptop, LayoutGrid, LifeBuoy, Lock, LogOut, Monitor, Network, PanelLeft, PanelRight, Phone,
  Search, Send, Server, Settings, Shield, ShieldCheck, Smartphone, Sparkles, SquareTerminal, Ticket, Users, Wifi, X, Circle,
  ArrowLeft, RefreshCw, ExternalLink, Maximize2, Minimize2, Plus, Filter, MoreHorizontal, Check, Unlock, Video, Globe, Router, Building2, Wrench, LayoutDashboard, MessageSquare, Paperclip, Star, ListChecks, ChevronDown, Play, Power, Trash2, Pencil, Eye, Download, Upload, Clock,
  SkipBack, SkipForward, Rewind, FastForward, Pause, Square, Calendar, QrCode, Copy, FileText, FolderPlus, FolderOpen, File, FileImage, FileVideo, FileArchive, FileCode, Music, ArrowUp, ArrowRight, Grid3x3, List, Columns3, Scissors, ClipboardPaste, Share2, Info, Tag, MapPin, Route, UserPlus, Key, ToggleRight, SlidersHorizontal, ArrowUpDown, Layers, Zap, Printer, PhoneCall, PhoneOff, History, CheckSquare, CircleCheck, CircleAlert,
  Cake, Link2, Bug, User, Factory, TriangleAlert, UserMinus, ArrowLeftRight, Mail, CreditCard, Receipt, Wallet, ChartColumn, ChartPie, TrendingUp, TrendingDown, ClipboardCheck, ClipboardList, FileUp, Package, Barcode, Wrench as WrenchIc, CalendarClock, SmartphoneNfc, Signal, BadgeCheck, Inbox, Undo2, Archive, ChevronLeft,
  ShoppingCart, Coins, Handshake, Calculator, Ship, Stamp, Landmark, Truck, Warehouse, Forklift, FlaskConical, Pill, HardHat, HeartPulse, Car, Utensils, Gavel, Scale, GraduationCap, Pickaxe, Fuel, Megaphone,
  MailOpen, Reply, ReplyAll, Forward, PenSquare, Flag, Mails, AtSign, CornerUpLeft, Sun, Moon, Volume2, VolumeX,
  Bluetooth, Flashlight, RotateCw, BatteryCharging, Plane, Cast, Radio, GripVertical, ArrowDown,
  type LucideIcon,
} from "lucide-react";

const ICONS: Record<string, LucideIcon> = {
  home: Home, "layout-grid": LayoutGrid, ticket: Ticket, activity: Activity, shield: Shield, "book-open": BookOpen, monitor: Monitor,
  folder: Folder, "life-buoy": LifeBuoy, users: Users, laptop: Laptop, server: Server, wifi: Wifi, database: Database, box: Box,
  "activity-square": ActivitySquare, sparkles: Sparkles, bell: Bell, "bell-off": BellOff, search: Search, settings: Settings, cpu: Cpu, gauge: Gauge,
  send: Send, x: X, lock: Lock, logout: LogOut, "panel-left": PanelLeft, "panel-right": PanelRight, camera: Camera, network: Network,
  terminal: SquareTerminal, phone: Phone, cloud: Cloud, key: KeyRound, smartphone: Smartphone, "hard-drive": HardDrive, disc: Disc,
  app: AppWindow, "shield-check": ShieldCheck, help: CircleHelp, chevron: ChevronRight, "arrow-left": ArrowLeft, refresh: RefreshCw,
  external: ExternalLink, maximize: Maximize2, minimize: Minimize2, plus: Plus, filter: Filter, more: MoreHorizontal, check: Check,
  unlock: Unlock, video: Video, globe: Globe, router: Router, building: Building2, wrench: Wrench, dashboard: LayoutDashboard,
  message: MessageSquare, clip: Paperclip, star: Star, tasks: ListChecks, "chevron-down": ChevronDown, play: Play, power: Power,
  grip: GripVertical, "arrow-down": ArrowDown, trash: Trash2, pencil: Pencil, eye: Eye, download: Download, upload: Upload, clock: Clock,
  "skip-back": SkipBack, "skip-forward": SkipForward, rewind: Rewind, "fast-forward": FastForward, pause: Pause, square: Square, calendar: Calendar,
  qr: QrCode, copy: Copy, "file-text": FileText, "folder-plus": FolderPlus, "folder-open": FolderOpen, file: File, "file-image": FileImage,
  "file-video": FileVideo, "file-archive": FileArchive, "file-code": FileCode, music: Music, "arrow-up": ArrowUp, "arrow-right": ArrowRight,
  grid: Grid3x3, list: List, columns: Columns3, cut: Scissors, paste: ClipboardPaste, share: Share2, info: Info, tag: Tag, pin: MapPin,
  route: Route, "user-plus": UserPlus, keyring: Key, toggle: ToggleRight, sliders: SlidersHorizontal, sort: ArrowUpDown, layers: Layers,
  zap: Zap, printer: Printer, "phone-call": PhoneCall, "phone-off": PhoneOff, history: History, "check-square": CheckSquare,
  "circle-check": CircleCheck, "circle-alert": CircleAlert,
  bluetooth: Bluetooth, flashlight: Flashlight, rotate: RotateCw, battery: BatteryCharging, plane: Plane, cast: Cast, hotspot: Radio,
  cake: Cake, link: Link2, bug: Bug, user: User, me: User, plant: Factory, factory: Factory, danger: TriangleAlert, alert: TriangleAlert, join: UserPlus, leave: UserMinus,
  swap: ArrowLeftRight, chat: MessageSquare, mail: Mail, card: CreditCard, receipt: Receipt, wallet: Wallet, chart: ChartColumn, pie: ChartPie,
  "trend-up": TrendingUp, "trend-down": TrendingDown, "clipboard-check": ClipboardCheck, clipboard: ClipboardList, "clipboard-list": ClipboardList, "file-up": FileUp,
  package: Package, barcode: Barcode, maintenance: WrenchIc, "calendar-clock": CalendarClock, sim: SmartphoneNfc, signal: Signal, badge: BadgeCheck,
  inbox: Inbox, undo: Undo2, archive: Archive, "chevron-left": ChevronLeft,
  "shopping-cart": ShoppingCart, coins: Coins, handshake: Handshake, calculator: Calculator, ship: Ship, stamp: Stamp, landmark: Landmark, truck: Truck,
  warehouse: Warehouse, forklift: Forklift, flask: FlaskConical, pill: Pill, hardhat: HardHat, heart: HeartPulse, car: Car, utensils: Utensils, gavel: Gavel,
  scale: Scale, graduation: GraduationCap, pickaxe: Pickaxe, fuel: Fuel, megaphone: Megaphone,
  "mail-open": MailOpen, reply: Reply, "reply-all": ReplyAll, forward: Forward, compose: PenSquare, flag: Flag, mails: Mails, at: AtSign, "corner-up-left": CornerUpLeft, sun: Sun, moon: Moon,
  volume: Volume2, "volume-x": VolumeX,
};
/** every line icon key, for the icon picker */
export const ICON_NAMES = Object.keys(ICONS);

export function Icon({ name, size = 16 }: { name: string; size?: number }) {
  const I = ICONS[name] || Circle;
  return <I size={size} strokeWidth={2} />;
}

export function Spark({ pts, color = "var(--accent)", className = "spark" }: { pts: number[]; color?: string; className?: string }) {
  if (!pts || pts.length < 2) return null;
  const max = Math.max(...pts), min = Math.min(...pts), r = max - min || 1;
  const d = pts.map((v, i) => `${i ? "L" : "M"}${((i / (pts.length - 1)) * 100).toFixed(2)} ${(24 - ((v - min) / r) * 22).toFixed(2)}`).join("");
  return (
    <svg className={className} viewBox="0 0 100 26" preserveAspectRatio="none">
      <path d={`${d}L100 26L0 26Z`} fill={color} opacity=".18" />
      <path d={d} fill="none" stroke={color} strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function Ring({ value, size = 84, label }: { value: number | null; size?: number; label?: string }) {
  const v = value ?? 0, C = 2 * Math.PI * 34;
  const k = v >= 85 ? "var(--st-ok, #30d158)" : v >= 65 ? "var(--st-warn, #ffd60a)" : "var(--st-crit, #ff453a)";   // the theme's own status colours
  return (
    <svg viewBox="0 0 84 84" width={size} height={size} style={{ flex: "none" }}>
      <circle cx="42" cy="42" r="34" fill="none" stroke="rgba(128,128,128,.18)" strokeWidth="8" />
      <circle cx="42" cy="42" r="34" fill="none" strokeWidth="8" strokeLinecap="round" strokeDasharray={`${(C * v) / 100} ${C}`}
        transform="rotate(-90 42 42)" className="ga-ring-arc" style={{ stroke: k, filter: `drop-shadow(0 0 6px ${k})`, transition: "stroke-dasharray .8s ease" }} />
      <text x="42" y="44" textAnchor="middle" fill="currentColor" fontSize="20" fontWeight="800" style={{ fontVariantNumeric: "tabular-nums" }}>{value == null ? "—" : Math.round(v)}</text>
      <text x="42" y="58" textAnchor="middle" fill="var(--muted)" fontSize={(label?.length || 0) > 8 ? 5.4 : 7.5} fontWeight="700" letterSpacing=".06em">
        {label ?? (value == null ? "" : v >= 85 ? "HEALTHY" : v >= 65 ? "CHECK" : "AT RISK")}
      </text>
    </svg>
  );
}

export const initials = (n = "") => (n || "").split(/\s+/).filter(Boolean).slice(0, 2).map(s => s[0]!.toUpperCase()).join("") || "?";
export const ago = (t: number) => {
  const s = Math.max(0, Date.now() / 1000 - t);
  return s < 60 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`;
};
export const fmt = (v: number | null | undefined, digits = 0) => (v == null || !isFinite(v) ? "—" : v.toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: digits }));
