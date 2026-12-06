const RICH_TAGS = new Set([
  "P", "DIV", "SPAN", "BR", "HR", "B", "I", "EM", "STRONG", "U", "S",
  "CODE", "PRE", "KBD", "BLOCKQUOTE", "H1", "H2", "H3", "H4", "H5", "H6",
  "UL", "OL", "LI", "TABLE", "THEAD", "TBODY", "TR", "TH", "TD", "A", "IMG",
]);

export function escHtml(v: unknown): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function safeUrl(u: string | undefined | null): string {
  const s = (u || "").trim();
  return /^(https?:\/\/|\/(?!\/))/i.test(s) ? s : "";
}

export function sanitizeRichHtml(h: string): string {
  const doc = new DOMParser().parseFromString(`<body>${h}</body>`, "text/html");
  const out = document.createElement("div");
  const walk = (from: Node, to: Node) => {
    from.childNodes.forEach(n => {
      if (n.nodeType === Node.TEXT_NODE) {
        to.appendChild(document.createTextNode(n.textContent || ""));
        return;
      }
      if (n.nodeType !== Node.ELEMENT_NODE) return;
      const el = n as Element;
      if (el.tagName === "SCRIPT" || el.tagName === "STYLE" || el.tagName === "IFRAME" || el.tagName === "OBJECT") return;
      if (!RICH_TAGS.has(el.tagName)) {
        walk(el, to);
        return;
      }
      const c = document.createElement(el.tagName.toLowerCase());
      if (el.tagName === "A") {
        const href = (el.getAttribute("href") || "").trim();
        if (/^(https?:\/\/|\/(?!\/)|mailto:|#)/i.test(href)) {
          c.setAttribute("href", href);
          if (/^https?:/i.test(href)) {
            c.setAttribute("rel", "noopener noreferrer");
            c.setAttribute("target", "_blank");
          }
        }
      } else if (el.tagName === "IMG") {
        const src = (el.getAttribute("src") || "").trim();
        if (/^(https?:\/\/|\/(?!\/)|data:image\/(?:png|jpeg|gif|webp);base64,)/i.test(src)) {
          c.setAttribute("src", src);
          const alt = el.getAttribute("alt");
          if (alt) c.setAttribute("alt", alt);
        } else {
          return;
        }
      }
      walk(el, c);
      to.appendChild(c);
    });
  };
  walk(doc.body, out);
  return out.innerHTML;
}
