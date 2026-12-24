// One dashboard design since 30 Nov 2026 (the Studio "classic" look was retired). The design's styles (next/next.css) are scoped
// to <html data-ui="next">, set here before React's first paint. The KILO-Workspace app reads the same flag from the theme message.
if (typeof document !== "undefined") document.documentElement.dataset.ui = "next";
export {};
