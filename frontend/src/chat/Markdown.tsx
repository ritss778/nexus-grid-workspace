// Safe message formatting (21 Dec 2026): **bold**, *italic* / _italic_, ~~strike~~, `code`, ```code blocks```, "> " quotes,
// "- " and "1. " lists, links and @mentions. Builds React elements only — never raw HTML.
import { ReactNode, useState } from "react";
import { Icon } from "../components/bits";

const INLINE = /(\*\*[^*\n]+\*\*|~~[^~\n]+~~|`[^`\n]+`|(?<![A-Za-z0-9])_[^_\n]+_(?![A-Za-z0-9])|(?<![*A-Za-z0-9])\*[^*\n]+\*(?![*A-Za-z0-9])|https?:\/\/[^\s<]+|@[A-Za-zÀ-ÿ]+(?: [A-Z][A-Za-zÀ-ÿ]+)?)/g;

function inline(s: string, me: string, k: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0, i = 0;
  for (const m of s.matchAll(INLINE)) {
    const t = m[0], at = m.index ?? 0;
    if (at > last) out.push(s.slice(last, at));
    const key = `${k}-${i++}`;
    if (t.startsWith("**")) out.push(<b key={key}>{inline(t.slice(2, -2), me, key)}</b>);
    else if (t.startsWith("~~")) out.push(<s key={key}>{inline(t.slice(2, -2), me, key)}</s>);
    else if (t.startsWith("`")) out.push(<code key={key} className="im-code">{t.slice(1, -1)}</code>);
    else if (t.startsWith("_") || t.startsWith("*")) out.push(<i key={key}>{inline(t.slice(1, -1), me, key)}</i>);
    else if (t.startsWith("http")) {
      const clean = t.replace(/[.,;:!?)]+$/, "");
      out.push(<a key={key} href={clean} target="_blank" rel="noopener noreferrer">{clean}</a>);
      if (clean.length < t.length) out.push(t.slice(clean.length));
    } else out.push(<mark key={key} className={"im-mention" + (me && t.toLowerCase().includes(me.split(" ")[0].toLowerCase()) ? " me" : "")}>{t}</mark>);
    last = at + t.length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

function CodeBlock({ code }: { code: string }) {
  const [ok, setOk] = useState(false);
  return (
    <div className="im-pre">
      <button className="ib xs" aria-label="Copy code" title="Copy code" onClick={e => { e.stopPropagation(); navigator.clipboard?.writeText(code).then(() => { setOk(true); setTimeout(() => setOk(false), 1200); }, () => undefined); }}>
        <Icon name={ok ? "check" : "copy"} size={12} /></button>
      <pre>{code}</pre>
    </div>
  );
}

/** Renders a message body with the formatting subset. `me` = my display name (for @mention highlight). */
export function Rich({ s, me }: { s: string; me: string }) {
  const blocks: ReactNode[] = [];
  const parts = s.split(/```/);
  parts.forEach((part, pi) => {
    if (pi % 2 === 1) { blocks.push(<CodeBlock key={"c" + pi} code={part.replace(/^[a-z0-9+-]*\n/i, "").replace(/\n$/, "")} />); return; }
    const lines = part.split("\n");
    let list: { ordered: boolean; items: ReactNode[] } | null = null, quote: ReactNode[] | null = null, para: ReactNode[] = [];
    const flush = (k: string) => {
      if (para.length) { blocks.push(<span key={"p" + k} className="im-para">{para}</span>); para = []; }
      if (list) { blocks.push(list.ordered ? <ol key={"l" + k}>{list.items}</ol> : <ul key={"l" + k}>{list.items}</ul>); list = null; }
      if (quote) { blocks.push(<blockquote key={"q" + k}>{quote}</blockquote>); quote = null; }
    };
    lines.forEach((ln, li) => {
      const k = `${pi}-${li}`;
      const ul = /^\s*[-•]\s+(.*)$/.exec(ln), ol = /^\s*\d+[.)]\s+(.*)$/.exec(ln), q = /^>\s?(.*)$/.exec(ln);
      if (ul || ol) {
        const ordered = !!ol;
        if (para.length || quote || (list && list.ordered !== ordered)) flush(k);
        list = list || { ordered, items: [] };
        list.items.push(<li key={k}>{inline((ul || ol)![1], me, k)}</li>);
      } else if (q) {
        if (para.length || list) flush(k);
        quote = quote || [];
        if (quote.length) quote.push(<br key={"b" + k} />);
        quote.push(...inline(q[1], me, k));
      } else {
        if (list || quote) flush(k);
        if (para.length) para.push(<br key={"b" + k} />);
        para.push(...inline(ln, me, k));
      }
    });
    flush(`${pi}-end`);
  });
  return <>{blocks}</>;
}

/** Wrap the textarea selection in a marker (Ctrl+B / Ctrl+I). Returns the new value and caret. */
export function wrapSel(el: HTMLTextAreaElement, mark: string): { v: string; a: number; b: number } {
  const { selectionStart: a, selectionEnd: b, value: v } = el;
  const inner = v.slice(a, b) || "text";
  return { v: v.slice(0, a) + mark + inner + mark + v.slice(b), a: a + mark.length, b: a + mark.length + inner.length };
}
