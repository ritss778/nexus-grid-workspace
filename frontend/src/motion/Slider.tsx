import { useEffect, useRef, useState, type InputHTMLAttributes } from "react";
import { prefersReducedMotion } from "./useMagnetic";

export interface SliderProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  formatValue?: (val: number) => string;
  bubble?: boolean;
  wrapperClassName?: string;
}

/**
 * Range slider with a floating value bubble above the thumb that tilts
 * in the drag direction proportional to drag velocity and settles upright when still.
 */
export function Slider({
  formatValue,
  bubble = true,
  wrapperClassName = "",
  min = 0,
  max = 100,
  step,
  value,
  defaultValue,
  disabled,
  onInput,
  onChange,
  onPointerDown,
  onPointerUp,
  onPointerCancel,
  onFocus,
  onBlur,
  ...rest
}: SliderProps) {
  const wrapRef = useRef<HTMLSpanElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [active, setActive] = useState(false);
  const [tilt, setTilt] = useState(0);

  const widthRef = useRef(0);
  const lastRef = useRef<{ t: number; v: number }>({ t: 0, v: Number(value ?? defaultValue ?? min) });
  const settleTimer = useRef(0);
  const hideTimer = useRef(0);

  useEffect(() => () => {
    window.clearTimeout(settleTimer.current);
    window.clearTimeout(hideTimer.current);
  }, []);

  const minN = Number(min);
  const maxN = Number(max);
  const curVal = Number(value ?? inputRef.current?.value ?? defaultValue ?? minN);
  const ratio = Math.max(0, Math.min(1, (curVal - minN) / Math.max(1e-6, maxN - minN)));

  const measureWidth = () => {
    const w = inputRef.current?.clientWidth || wrapRef.current?.clientWidth || 160;
    widthRef.current = w;
    return w;
  };

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      measureWidth();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const trackW = widthRef.current || 160;
  const thumbHalf = 8;
  const bubbleX = ratio * Math.max(0, trackW - thumbHalf * 2) + thumbHalf;
  const display = formatValue ? formatValue(curVal) : String(curVal);

  const bumpVelocity = (nextVal: number) => {
    if (prefersReducedMotion()) {
      setTilt(0);
      return;
    }
    const now = performance.now();
    const prev = lastRef.current;
    const dt = Math.max(8, now - prev.t);
    const span = Math.max(1e-6, maxN - minN);
    const dr = (nextVal - prev.v) / span;
    lastRef.current = { t: now, v: nextVal };

    if (Math.abs(dr) > 1e-5) {
      // Velocity in fraction/sec scaled to +/- 22 deg
      const vel = (dr * 1000) / dt;
      const angle = Math.max(-22, Math.min(22, vel * 5.5));
      setTilt(angle);
    }
    window.clearTimeout(settleTimer.current);
    settleTimer.current = window.setTimeout(() => setTilt(0), 75);
  };

  return (
    <span
      ref={wrapRef}
      className={`gm-slider${active ? " is-active" : ""}${wrapperClassName ? ` ${wrapperClassName}` : ""}`}
      style={{
        ["--sl-x" as string]: `${bubbleX.toFixed(1)}px`,
        ["--sl-rot" as string]: `${prefersReducedMotion() ? 0 : tilt.toFixed(1)}deg`,
      }}
    >
      <input
        ref={inputRef}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        defaultValue={defaultValue}
        disabled={disabled}
        onPointerDown={e => {
          if (!disabled) {
            window.clearTimeout(hideTimer.current);
            measureWidth();
            lastRef.current = { t: performance.now(), v: curVal };
            setActive(true);
          }
          onPointerDown?.(e);
        }}
        onPointerUp={e => {
          setTilt(0);
          window.clearTimeout(hideTimer.current);
          hideTimer.current = window.setTimeout(() => setActive(false), 180);
          onPointerUp?.(e);
        }}
        onPointerCancel={e => {
          setTilt(0);
          setActive(false);
          onPointerCancel?.(e);
        }}
        onFocus={e => {
          if (!disabled && e.currentTarget.matches(":focus-visible")) {
            measureWidth();
            setActive(true);
          }
          onFocus?.(e);
        }}
        onBlur={e => {
          setTilt(0);
          setActive(false);
          onBlur?.(e);
        }}
        onInput={e => {
          const v = Number((e.target as HTMLInputElement).value);
          measureWidth();
          bumpVelocity(v);
          onInput?.(e);
        }}
        onChange={e => {
          const v = Number(e.target.value);
          measureWidth();
          bumpVelocity(v);
          onChange?.(e);
        }}
        {...rest}
      />
      {bubble && !disabled && (
        <span className="gm-slider-bubble" aria-hidden="true">
          {display}
        </span>
      )}
    </span>
  );
}
