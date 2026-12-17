import { useEffect, useRef, useState, type KeyboardEvent, type MutableRefObject, type RefObject } from "react";
import { Icon } from "../components/bits";

const isApple = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || "");

export interface SearchExpandProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  /** Optional shortcut hint badge shown inside the pill (e.g. "Ctrl K" / "⌘K" or "/"). */
  hint?: string | "palette";
  /** External ref to the <input> so existing keyboard shortcuts (like `/` or Ctrl+K) can focus it. */
  inputRef?: RefObject<HTMLInputElement> | MutableRefObject<HTMLInputElement | null>;
  /** Called on Enter key inside the expanded input. */
  onSubmit?: (value: string) => void;
  /** Called on Escape key; defaults to clearing value if non-empty or blurring to collapse. */
  onEscape?: () => void;
  /** Optional alignment side when expanding ("right" expands leftward, "left" expands rightward). */
  align?: "left" | "right";
  /** Compact variant for dense toolbars. */
  compact?: boolean;
  /** Additional className on root wrapper. */
  className?: string;
  /** Always start expanded when non-empty. */
  defaultExpanded?: boolean;
}

/**
 * Icon button that morphs into a pill search input with shortcut hint and placeholder,
 * and collapses back cleanly when empty and blurred.
 */
export function SearchExpand({
  value,
  onChange,
  placeholder = "Search…",
  ariaLabel = "Search",
  hint = "palette",
  inputRef: externalRef,
  onSubmit,
  onEscape,
  align = "right",
  compact = false,
  className = "",
  defaultExpanded = false,
}: SearchExpandProps) {
  const internalRef = useRef<HTMLInputElement>(null);
  const inputRef = externalRef || internalRef;
  const [focused, setFocused] = useState(false);
  const [expanded, setExpanded] = useState(defaultExpanded || value.length > 0);
  const [closing, setClosing] = useState(false);
  const closeTimer = useRef(0);

  useEffect(() => () => window.clearTimeout(closeTimer.current), []);

  useEffect(() => {
    if (value.length > 0 && !expanded) {
      window.clearTimeout(closeTimer.current);
      setClosing(false);
      setExpanded(true);
    }
  }, [value, expanded]);

  const openAndFocus = () => {
    window.clearTimeout(closeTimer.current);
    setClosing(false);
    setExpanded(true);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  };

  const handleBlur = () => {
    setFocused(false);
    if (!value.trim()) {
      setClosing(true);
      window.clearTimeout(closeTimer.current);
      closeTimer.current = window.setTimeout(() => {
        setClosing(false);
        setExpanded(false);
      }, 220);
    }
  };

  const handleFocus = () => {
    window.clearTimeout(closeTimer.current);
    setClosing(false);
    setExpanded(true);
    setFocused(true);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      onSubmit?.(value);
    } else if (e.key === "Escape") {
      e.stopPropagation();
      if (onEscape) {
        onEscape();
      } else if (value) {
        onChange("");
      } else {
        inputRef.current?.blur();
      }
    }
  };

  const kbdLabel = hint === "palette" ? (isApple() ? "⌘K" : "Ctrl K") : hint;
  const isOpen = expanded || focused || value.length > 0;

  return (
    <div
      className={`gm-search-exp ${align === "left" ? "align-left" : "align-right"}${compact ? " compact" : ""}${isOpen ? " is-open" : ""}${closing ? " is-closing" : ""}${className ? ` ${className}` : ""}`}
    >
      <button
        type="button"
        className="gm-search-trigger"
        onClick={openAndFocus}
        aria-label={ariaLabel}
        title={kbdLabel ? `${ariaLabel} (${kbdLabel})` : ariaLabel}
        tabIndex={isOpen ? -1 : 0}
        aria-hidden={isOpen}
      >
        <Icon name="search" size={compact ? 15 : 17} />
      </button>
      <div className="gm-search-pill">
        <Icon name="search" size={compact ? 14 : 15} />
        <input
          ref={inputRef as RefObject<HTMLInputElement>}
          type="search"
          value={value}
          onChange={e => onChange(e.target.value)}
          onFocus={handleFocus}
          onBlur={handleBlur}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          aria-label={ariaLabel}
          tabIndex={isOpen ? 0 : -1}
        />
        {value && (
          <button
            type="button"
            className="gm-search-clear"
            aria-label="Clear search"
            onMouseDown={e => e.preventDefault()}
            onClick={() => {
              onChange("");
              inputRef.current?.focus();
            }}
          >
            <Icon name="x" size={12} />
          </button>
        )}
        {kbdLabel && !value && <kbd className="gm-search-kbd">{kbdLabel}</kbd>}
      </div>
    </div>
  );
}
