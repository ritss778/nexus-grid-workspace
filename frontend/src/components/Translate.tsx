import { useRef, useState, type MouseEvent } from "react";
import { api } from "../api";
import { sanitizeRichHtml } from "../core/sanitize";
import { Icon } from "./bits";
import "./translate.css";

type LangCode = "en" | "fr" | "ar" | "hi";

const LANG_KEY = "ga-tr-lang";
const MAX_CHARS = 20000;

const LANGS: { code: LangCode; label: string; enName: string }[] = [
  { code: "en", label: "English", enName: "English" },
  { code: "fr", label: "Français", enName: "French" },
  { code: "ar", label: "العربية", enName: "Arabic" },
  { code: "hi", label: "हिन्दी", enName: "Hindi" },
];

const LANG_NAME: Record<string, string> = {
  en: "English",
  fr: "French",
  ar: "Arabic",
  hi: "Hindi",
  es: "Spanish",
  de: "German",
  it: "Italian",
  pt: "Portuguese",
  ru: "Russian",
  zh: "Chinese",
  ja: "Japanese",
  ko: "Korean",
  tr: "Turkish",
  nl: "Dutch",
  ur: "Urdu",
  ml: "Malayalam",
  ta: "Tamil",
  te: "Telugu",
  bn: "Bengali",
  pa: "Punjabi",
  fa: "Persian",
  id: "Indonesian",
  tl: "Tagalog",
  sw: "Swahili",
};

function isLangCode(v: string | null | undefined): v is LangCode {
  return v === "en" || v === "fr" || v === "ar" || v === "hi";
}

function getDefaultLang(): LangCode {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (isLangCode(saved)) return saved;
  } catch {
    /* private mode */
  }
  if (typeof navigator !== "undefined" && navigator.language) {
    const short = navigator.language.toLowerCase().slice(0, 2);
    if (isLangCode(short)) return short;
  }
  return "en";
}

function saveLang(code: LangCode) {
  try {
    localStorage.setItem(LANG_KEY, code);
  } catch {
    /* private mode */
  }
}

function formatDetected(code: string | undefined): string {
  const k = (code || "").toLowerCase().split("-")[0];
  return LANG_NAME[k] || (k ? k.toUpperCase() : "unknown language");
}

interface TranslateResponse {
  text: string;
  detected?: string;
  confidence?: number;
}

export function TranslateButton({
  text,
  html = false,
  compact = false,
}: {
  text: string;
  html?: boolean;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = useState<LangCode>(() => getDefaultLang());
  const [result, setResult] = useState<TranslateResponse | null>(null);
  const [err, setErr] = useState("");
  const [truncated, setTruncated] = useState(false);
  const reqId = useRef(0);

  const raw = (text || "").trim();
  if (!raw) return null;

  const stop = (e: MouseEvent) => {
    e.stopPropagation();
  };

  const runTranslate = async (lang: LangCode, allowAutoSwap: boolean) => {
    const id = ++reqId.current;
    const clipped = raw.length > MAX_CHARS;
    const q = clipped ? raw.slice(0, MAX_CHARS) : raw;
    setTruncated(clipped);
    setBusy(true);
    setErr("");
    setOpen(true);

    try {
      const res = await api.post<TranslateResponse>("/api/translate", {
        q,
        source: "auto",
        target: lang,
        format: html ? "html" : "text",
      });
      if (id !== reqId.current) return;

      const det = (res.detected || "").toLowerCase().split("-")[0];
      if (allowAutoSwap && det && det === lang) {
        const alt: LangCode = lang === "en" ? "fr" : "en";
        setTarget(alt);
        const res2 = await api.post<TranslateResponse>("/api/translate", {
          q,
          source: "auto",
          target: alt,
          format: html ? "html" : "text",
        });
        if (id !== reqId.current) return;
        setResult(res2);
        return;
      }

      setTarget(lang);
      setResult(res);
    } catch (e) {
      if (id !== reqId.current) return;
      setResult(null);
      setErr((e as Error).message || "Could not translate right now.");
    } finally {
      if (id === reqId.current) setBusy(false);
    }
  };

  const onToggle = (e: MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    if (open) {
      setOpen(false);
      reqId.current++;
      return;
    }
    const lang = getDefaultLang();
    setTarget(lang);
    void runTranslate(lang, true);
  };

  const onPickLang = (next: LangCode) => {
    saveLang(next);
    setTarget(next);
    void runTranslate(next, false);
  };

  const onHide = (e: MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    reqId.current++;
    setOpen(false);
  };

  const detectedLabel = result?.detected ? formatDetected(result.detected) : "—";
  const dir = target === "ar" ? "rtl" : "ltr";

  return (
    <div className={`tr-wrap${compact ? " compact" : ""}`} onClick={stop}>
      <div className="tr-bar">
        <button
          type="button"
          className="tr-trigger"
          onClick={onToggle}
          disabled={busy && !open}
          aria-expanded={open}
        >
          <Icon name="languages" size={compact ? 13 : 14} />
          <span>{open ? "Hide translation" : "Translate"}</span>
        </button>
      </div>

      <div aria-live="polite">
        {open && (
          <div className="tr-box" onClick={stop}>
            <div className="tr-box-head">
              <span className="tr-meta">
                <Icon name="languages" size={13} />
                <span>
                  {busy
                    ? "Translating…"
                    : result
                      ? `Translated from ${detectedLabel} · automatic`
                      : "Translation"}
                </span>
              </span>
              <div className="tr-controls">
                <select
                  className="tr-select"
                  aria-label="Translate to language"
                  value={target}
                  disabled={busy}
                  onClick={stop}
                  onChange={e => onPickLang(e.target.value as LangCode)}
                >
                  {LANGS.map(l => (
                    <option key={l.code} value={l.code}>
                      {l.label}
                    </option>
                  ))}
                </select>
                <button type="button" className="tr-hide" onClick={onHide}>
                  Hide
                </button>
              </div>
            </div>

            {busy && <div className="tr-loading">Translating…</div>}
            {!busy && err && (
              <div className="tr-err" role="alert">
                {err}
              </div>
            )}
            {!busy && !err && result && (
              html ? (
                <div
                  className="tr-content tr-html"
                  dir={dir}
                  lang={target}
                  dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(result.text || "") }}
                />
              ) : (
                <div className="tr-content" dir={dir} lang={target}>
                  {result.text || "—"}
                </div>
              )
            )}
            {truncated && !err && (
              <div className="tr-note">
                Only the first 20,000 characters were translated.
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
