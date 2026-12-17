import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { prefersReducedMotion } from "./useMagnetic";

export interface HoldButtonProps {
  onConfirm: () => void | Promise<void>;
  durationMs?: number;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
  "aria-label"?: string;
  title?: string;
  type?: "button" | "submit" | "reset";
}

/**
 * Destructive action button requiring a ~1.2 s press (pointer, touch, or Space/Enter).
 * Releasing early smoothly drains progress back to 0 without firing.
 */
export function HoldButton({
  onConfirm,
  durationMs = 1200,
  disabled = false,
  className = "btn danger",
  children,
  "aria-label": ariaLabel,
  title,
  type = "button",
}: HoldButtonProps) {
  const btnRef = useRef<HTMLButtonElement>(null);
  const progressRef = useRef(0);
  const holdingRef = useRef(false);
  const firedRef = useRef(false);
  const rafRef = useRef(0);
  const lastTsRef = useRef(0);
  const [holding, setHolding] = useState(false);

  const onConfirmRef = useRef(onConfirm);
  onConfirmRef.current = onConfirm;

  const paintProgress = useCallback((p: number) => {
    progressRef.current = p;
    const el = btnRef.current;
    if (el) {
      el.style.setProperty("--hold-p", p.toFixed(4));
    }
  }, []);

  const stopRaf = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
  }, []);

  const step = useCallback((ts: number) => {
    const prevTs = lastTsRef.current || ts;
    lastTsRef.current = ts;
    const dt = Math.min(64, Math.max(0, ts - prevTs));

    if (holdingRef.current) {
      const next = Math.min(1, progressRef.current + dt / durationMs);
      paintProgress(next);
      if (next >= 1 && !firedRef.current) {
        firedRef.current = true;
        holdingRef.current = false;
        setHolding(false);
        stopRaf();
        paintProgress(0);
        void Promise.resolve(onConfirmRef.current());
        return;
      }
      rafRef.current = requestAnimationFrame(step);
    } else {
      const drainDur = 260;
      const next = Math.max(0, progressRef.current - dt / drainDur);
      paintProgress(next);
      if (next > 0) {
        rafRef.current = requestAnimationFrame(step);
      } else {
        stopRaf();
      }
    }
  }, [durationMs, paintProgress, stopRaf]);

  const startHold = useCallback(() => {
    if (disabled || holdingRef.current) return;
    firedRef.current = false;
    holdingRef.current = true;
    setHolding(true);
    lastTsRef.current = performance.now();
    stopRaf();
    rafRef.current = requestAnimationFrame(step);
  }, [disabled, step, stopRaf]);

  const cancelHold = useCallback(() => {
    if (!holdingRef.current) return;
    holdingRef.current = false;
    setHolding(false);
    lastTsRef.current = performance.now();
    if (progressRef.current > 0 && !rafRef.current) {
      rafRef.current = requestAnimationFrame(step);
    }
  }, [step]);

  useEffect(() => () => stopRaf(), [stopRaf]);

  useEffect(() => {
    if (disabled) {
      holdingRef.current = false;
      setHolding(false);
      stopRaf();
      paintProgress(0);
    }
  }, [disabled, paintProgress, stopRaf]);

  const reduced = prefersReducedMotion();
  const label = ariaLabel || (typeof children === "string" ? children : "Hold to confirm");

  return (
    <button
      ref={btnRef}
      type={type}
      disabled={disabled}
      data-hold-btn="1"
      data-holding={holding ? "1" : "0"}
      className={`gm-hold ${className}`}
      aria-label={label}
      title={title}
      onContextMenu={e => e.preventDefault()}
      onPointerDown={e => {
        if (disabled || (e.pointerType === "mouse" && e.button !== 0)) return;
        try {
          e.currentTarget.setPointerCapture?.(e.pointerId);
        } catch {
          /* ignore */
        }
        startHold();
      }}
      onPointerUp={() => cancelHold()}
      onPointerCancel={() => cancelHold()}
      onLostPointerCapture={() => cancelHold()}
      onKeyDown={e => {
        if (disabled) return;
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          if (!e.repeat) startHold();
        }
      }}
      onKeyUp={e => {
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          cancelHold();
        }
      }}
      onBlur={() => cancelHold()}
    >
      {!reduced && <span className="gm-hold-fill" aria-hidden="true" />}
      <span className="gm-hold-fg">{reduced && holding ? "Holding…" : children}</span>
      {!reduced && (
        <span className="gm-hold-hi" aria-hidden="true">
          {children}
        </span>
      )}
    </button>
  );
}
