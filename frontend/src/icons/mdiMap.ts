// Dashboard cards were imported from Homepage with Material Design Icons ("mdi-…", filled glyphs). The rest of the app
// draws thin line icons, so every card icon is mapped to its line twin (component keys in components/bits.tsx ICONS).
// Anything not listed keeps a neutral "app" glyph.
export const MDI_TO_LINE: Record<string, string> = {
  "account-alert": "user", "account-cog": "user", "account-multiple": "users", android: "smartphone", apple: "smartphone",
  "application-cog": "settings", "backup-restore": "history", "barcode-scan": "barcode", "book-open-page-variant": "book-open",
  "book-open-variant": "book-open", cctv: "camera", "cellphone-cog": "smartphone", "cellphone-link": "smartphone",
  "chart-areaspline": "chart", "chart-timeline-variant": "activity", chip: "cpu", "cloud-outline": "cloud", "cloud-upload": "upload",
  console: "terminal", "cube-outline": "box", "database-arrow-up": "database", "database-check": "database", docker: "box",
  earth: "globe", "file-document-multiple": "file-text", "file-download-outline": "download", "file-pdf-box": "file-text",
  fire: "zap", firefox: "globe", "folder-download-outline": "download", "google-chrome": "globe", "google-play": "app",
  harddisk: "hard-drive", "harddisk-plus": "hard-drive", "heart-pulse": "activity", "help-circle-outline": "help", lan: "network",
  "lan-connect": "network", lifebuoy: "life-buoy", login: "key", "login-variant": "key", logout: "logout", "microsoft-edge": "globe",
  "microsoft-office": "file-text", "microsoft-onedrive": "cloud", "microsoft-windows": "monitor", "monitor-cellphone-star": "monitor",
  "monitor-multiple": "monitor", nas: "hard-drive", "package-variant-closed": "package", "phone-voip": "phone-call", pickaxe: "pickaxe",
  printer: "printer", radar: "signal", "remote-desktop": "monitor", "scale-balance": "scale", server: "server", "server-network": "server",
  "server-security": "shield", "shield-account": "shield", "shield-bug": "bug", "shield-crown": "shield-check", "shield-key": "key",
  "shield-lock": "lock", "shield-lock-outline": "lock", "shield-search": "search", sitemap: "network", "text-box-search": "search",
  "ticket-confirmation": "ticket", "view-dashboard-variant": "dashboard", vpn: "lock", "wall-fire": "shield", web: "globe", "web-check": "globe",
};
export const mdiToLine = (mdi: string) => MDI_TO_LINE[mdi.replace(/^mdi-/, "")] || "app";
