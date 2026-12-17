import { useEffect, useId, useRef, useState, type MouseEvent, type KeyboardEvent } from "react";

export type LiquidVariant = "heart" | "star" | "pin";

const PATHS: Record<LiquidVariant, string> = {
  heart: "M12 20.6l-1.45-1.32C5.4 14.56 2 11.46 2 7.65 2 4.55 4.42 2.2 7.5 2.2c1.74 0 3.41.81 4.5 2.09C13.09 3.01 14.76 2.2 16.5 2.2 19.58 2.2 22 4.55 22 7.65c0 3.81-3.4 6.91-8.55 11.64L12 20.6z",
  star: "M12 2.5l2.85 5.78 6.38.93-4.61 4.5 1.09 6.35L12 17.06l-5.71 3 1.09-6.35-4.61-4.5 6.38-.93L12 2.5z",
  pin: "M12 17v5M9 3h6l-1 6 3.5 3.5v1.5h-11v-1.5L10 9 9 3z",
};

const COLORS: Record<LiquidVariant, string> = {
  heart: "var(--st-crit, #ff2d55)",
  star: "#ffd60a",
  pin: "var(--st-accent, #2563eb)",
};

export interface LiquidHeartProps {
  active: boolean;
  onToggle: (e: MouseEvent | KeyboardEvent) => void;
  variant?: LiquidVariant;
  size?: number;
  color?: string;
  label: string;
  title?: string;
  className?: string;
  stopPropagation?: boolean;
  as?: "button" | "span";
}

/**
 * Favourite / pin / star toggle whose outline fills from the bottom like liquid
 * with a subtle wave wobble followed by a small pop.
 */
export function LiquidHeart({
  active,
  onToggle,
  variant = "heart",
  size = 16,
  color,
  label,
  title,
  className = "",
  stopPropagation = false,
  as = "button",
}: LiquidHeartProps) {
  const uid = useId().replace(/:/g, "");
  const [animating, setAnimating] = useState(false);
  const prevRef = useRef(active);
  const timerRef = useRef(0);

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  useEffect(() => {
    if (active && !prevRef.current) {
      setAnimating(true);
      window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setAnimating(false), 620);
    } else if (!active) {
      setAnimating(false);
    }
    prevRef.current = active;
  }, [active]);

  const fillCol = color || COLORS[variant];
  const d = PATHS[variant];
  const cls = `gm-lh${active ? " on" : ""}${animating ? " is-anim" : ""}${className ? ` ${className}` : ""}`;
  const svg = (
    <svg
      className="gm-lh-svg"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
    >
      <defs>
        <clipPath id={`lh-${uid}`}>
          <path
            className="gm-lh-wave"
            d="M-24 6 Q-18 2.5 -12 6 T0 6 T12 6 T24 6 T36 6 L36 32 L-24 32 Z"
          />
        </clipPath>
      </defs>
      <path
        d={d}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        className="gm-lh-fill"
        d={d}
        fill={fillCol}
        stroke={fillCol}
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
        clipPath={`url(#lh-${uid})`}
      />
    </svg>
  );

  if (as === "span") {
    return (
      <span
        role="button"
        tabIndex={0}
        className={cls}
        aria-pressed={active}
        aria-label={label}
        title={title || label}
        onClick={e => {
          if (stopPropagation) {
            e.preventDefault();
            e.stopPropagation();
          }
          onToggle(e);
        }}
        onKeyDown={e => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            if (stopPropagation) e.stopPropagation();
            onToggle(e);
          }
        }}
      >
        {svg}
      </span>
    );
  }

  return (
    <button
      type="button"
      className={cls}
      aria-pressed={active}
      aria-label={label}
      title={title || label}
      onClick={e => {
        if (stopPropagation) {
          e.preventDefault();
          e.stopPropagation();
        }
        onToggle(e);
      }}
    >
      {svg}
    </button>
  );
}
