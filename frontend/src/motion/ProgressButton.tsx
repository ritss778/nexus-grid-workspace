import { useCallback, useEffect, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { Icon } from "../components/bits";

export type ProgressState = "idle" | "running" | "done" | "error";

export interface UseProgressActionReturn {
  state: ProgressState;
  progress: number | null;
  run: (fn: (setProgress: (pct: number | null) => void) => Promise<boolean | void>) => Promise<boolean>;
  reset: () => void;
}

/**
 * Manages idle -> running (with optional % progress) -> done check -> idle lifecycle
 * with unmount safety and interruptible timer cleanup.
 */
export function useProgressAction(doneDelayMs = 950): UseProgressActionReturn {
  const [state, setState] = useState<ProgressState>("idle");
  const [progress, setProgress] = useState<number | null>(null);
  const aliveRef = useRef(true);
  const timerRef = useRef(0);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      window.clearTimeout(timerRef.current);
    };
  }, []);

  const reset = useCallback(() => {
    window.clearTimeout(timerRef.current);
    if (!aliveRef.current) return;
    setState("idle");
    setProgress(null);
  }, []);

  const run = useCallback(
    async (fn: (setPct: (pct: number | null) => void) => Promise<boolean | void>): Promise<boolean> => {
      window.clearTimeout(timerRef.current);
      setState("running");
      setProgress(null);
      try {
        const res = await fn((pct) => {
          if (!aliveRef.current) return;
          setProgress(pct == null ? null : Math.max(0, Math.min(100, Math.round(pct))));
        });
        if (!aliveRef.current) return false;
        if (res === false) {
          setState("idle");
          setProgress(null);
          return false;
        }
        setProgress(100);
        setState("done");
        timerRef.current = window.setTimeout(() => {
          if (aliveRef.current) {
            setState("idle");
            setProgress(null);
          }
        }, doneDelayMs);
        return true;
      } catch {
        if (aliveRef.current) {
          setState("error");
          setProgress(null);
          timerRef.current = window.setTimeout(() => {
            if (aliveRef.current) setState("idle");
          }, 400);
        }
        return false;
      }
    },
    [doneDelayMs],
  );

  return { state, progress, run, reset };
}

export interface ProgressButtonProps {
  /** Controlled state. Omit when using `onAction` for automatic state management. */
  state?: ProgressState;
  /** Real progress 0..100, or null/undefined for indeterminate bar. */
  progress?: number | null;
  /** Optional async handler; when provided, ProgressButton manages running/done state itself. */
  onAction?: (setProgress: (pct: number | null) => void) => Promise<boolean | void>;
  /** Optional click handler for controlled usage (e.g. Upload buttons or Sync buttons). */
  onClick?: () => void;
  /** File-picker mode: renders as <label> containing a hidden <input type="file">. */
  onFiles?: (files: FileList, setProgress: (pct: number | null) => void) => Promise<boolean | void> | void;
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
  className?: string;
  title?: string;
  "aria-label"?: string;
  doneLabel?: ReactNode;
  type?: "button" | "submit" | "reset";
  children: ReactNode;
}

/**
 * Button that morphs into a thin progress track (% when known, indeterminate otherwise),
 * flashes a check on success, and morphs back to its idle face.
 */
export function ProgressButton({
  state: controlledState,
  progress: controlledProgress,
  onAction,
  onClick,
  onFiles,
  accept,
  multiple,
  disabled = false,
  className = "btn primary",
  title,
  "aria-label": ariaLabel,
  doneLabel = "Done",
  type = "button",
  children,
}: ProgressButtonProps) {
  const internal = useProgressAction();
  const state = controlledState ?? internal.state;
  const progress = controlledProgress !== undefined ? controlledProgress : internal.progress;
  const isRunning = state === "running";
  const isDone = state === "done";
  const pct = typeof progress === "number" && Number.isFinite(progress)
    ? Math.max(0, Math.min(100, Math.round(progress)))
    : null;

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const fl = e.target.files;
    if (!fl || fl.length === 0 || !onFiles) return;
    if (controlledState !== undefined) {
      void onFiles(fl, () => undefined);
    } else {
      void internal.run(setPct => Promise.resolve(onFiles(fl, setPct)));
    }
    e.target.value = "";
  };

  const handleClick = () => {
    if (disabled || isRunning) return;
    if (onAction) {
      void internal.run(onAction);
    } else {
      onClick?.();
    }
  };

  const body = (
    <>
      <span className="gm-pb-face">{children}</span>
      <span className="gm-pb-prog" aria-hidden={!isRunning}>
        <span className="gm-pb-track">
          {pct != null ? (
            <span className="gm-pb-fill" style={{ transform: `scaleX(${pct / 100})` }} />
          ) : (
            <span className="gm-pb-indet" />
          )}
        </span>
        {pct != null && <span className="gm-pb-pct">{pct}%</span>}
      </span>
      <span className="gm-pb-done" aria-hidden={!isDone}>
        <Icon name="check" size={14} />
        <span>{doneLabel}</span>
      </span>
    </>
  );

  const cls = `gm-pb ${className}${isRunning ? " is-running" : ""}${isDone ? " is-done" : ""}`;

  if (onFiles) {
    return (
      <label
        className={cls}
        title={title}
        aria-label={ariaLabel}
        aria-busy={isRunning}
        aria-disabled={disabled || isRunning}
        data-disabled={disabled || isRunning ? "1" : undefined}
        style={{ cursor: disabled || isRunning ? "default" : "pointer" }}
      >
        {body}
        <input
          type="file"
          accept={accept}
          multiple={multiple}
          hidden
          disabled={disabled || isRunning}
          onChange={handleFileChange}
        />
      </label>
    );
  }

  return (
    <button
      type={type}
      className={cls}
      disabled={disabled || isRunning}
      onClick={handleClick}
      title={title}
      aria-label={ariaLabel}
      aria-busy={isRunning}
    >
      {body}
    </button>
  );
}
