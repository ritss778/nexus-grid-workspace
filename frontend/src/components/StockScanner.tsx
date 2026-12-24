import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import "../next/stores.css";
import { Icon } from "./bits";
import { Modal } from "./ui";

interface DetectedBarcode {
  rawValue?: string;
  format?: string;
}

interface BarcodeDetectorInstance {
  detect(source: HTMLVideoElement): Promise<DetectedBarcode[]>;
}

interface BarcodeDetectorCtor {
  new (options?: { formats?: string[] }): BarcodeDetectorInstance;
}

function getDetectorCtor(): BarcodeDetectorCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { BarcodeDetector?: BarcodeDetectorCtor };
  return typeof w.BarcodeDetector === "function" ? w.BarcodeDetector : null;
}

/** True when the browser exposes the native BarcodeDetector API. */
function hasBarcodeScanner(): boolean {
  return getDetectorCtor() !== null;
}

export interface StockLookupItem {
  id: number;
  sku: string;
  name: string;
  category: string;
  unit: string;
  barcode: string;
  min_qty: number;
  reorder_qty: number;
  critical: boolean;
  archived: boolean;
  supplier: string;
  notes: string;
  total: number;
  low: boolean;
  unit_cost?: number;
  currency?: string;
  value?: number;
  levels: {
    store_id: number;
    store: string;
    qty: number;
    bin: string;
    min_qty: number;
    low: boolean;
  }[];
}

export async function lookupStockByCode(code: string): Promise<StockLookupItem> {
  return api.get<StockLookupItem>(`/api/stock/lookup?code=${encodeURIComponent(code.trim())}`);
}

/** Camera modal using the browser BarcodeDetector API. */
function StockScannerModal({
  title = "Scan barcode or QR",
  onCode,
  onClose,
}: {
  title?: string;
  onCode: (code: string) => void;
  onClose: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;

  const [err, setErr] = useState("");
  const [status, setStatus] = useState("Starting camera…");

  useEffect(() => {
    const Ctor = getDetectorCtor();
    if (!Ctor) {
      setErr("Barcode scanning is not supported in this browser.");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setErr("Camera access is not available on this connection.");
      return;
    }

    let alive = true;
    let stream: MediaStream | null = null;
    let timer = 0;

    const stopStream = () => {
      if (timer) window.clearTimeout(timer);
      if (stream) {
        for (const tr of stream.getTracks()) tr.stop();
        stream = null;
      }
    };

    (async () => {
      try {
        let detector: BarcodeDetectorInstance;
        try {
          detector = new Ctor({
            formats: [
              "ean_13",
              "ean_8",
              "upc_a",
              "upc_e",
              "code_128",
              "code_39",
              "code_93",
              "itf",
              "qr_code",
              "data_matrix",
            ],
          });
        } catch {
          detector = new Ctor();
        }

        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        });
        if (!alive) {
          stopStream();
          return;
        }
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play().catch(() => undefined);
        }
        setStatus("Point the camera at a barcode or QR code");

        const scan = async () => {
          if (!alive) return;
          const v = videoRef.current;
          if (v && v.readyState >= 2 && v.videoWidth > 0) {
            try {
              const hits = await detector.detect(v);
              const hit = Array.isArray(hits)
                ? hits.find(h => typeof h.rawValue === "string" && h.rawValue.trim() !== "")
                : undefined;
              if (hit?.rawValue) {
                const code = hit.rawValue.trim();
                stopStream();
                onCodeRef.current(code);
                return;
              }
            } catch {
              // Ignore transient frame decode errors
            }
          }
          if (alive) timer = window.setTimeout(scan, 180);
        };
        timer = window.setTimeout(scan, 250);
      } catch (e) {
        if (!alive) return;
        const msg = e instanceof Error ? e.message : "Could not open camera";
        setErr(msg || "Camera permission denied or unavailable.");
      }
    })();

    return () => {
      alive = false;
      stopStream();
    };
  }, []);

  return (
    <Modal
      title={title}
      width={440}
      onClose={onClose}
      footer={
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
      }
    >
      <div className="st-scan-wrap">
        {err ? (
          <div className="st-alert">{err}</div>
        ) : (
          <>
            <div className="st-scan-box">
              <video ref={videoRef} playsInline muted autoPlay className="st-scan-video" />
              <div className="st-scan-frame" aria-hidden="true" />
            </div>
            <p className="faint" style={{ margin: 0, fontSize: 13, textAlign: "center" }}>
              {status}
            </p>
          </>
        )}
      </div>
    </Modal>
  );
}

/** Button that opens the camera scanner; renders nothing when BarcodeDetector is missing. */
export function StockScanButton({
  onCode,
  label = "Scan",
  className = "btn sm",
  title = "Scan barcode",
}: {
  onCode: (code: string) => void;
  label?: string;
  className?: string;
  title?: string;
}) {
  const [open, setOpen] = useState(false);

  if (!hasBarcodeScanner()) return null;

  return (
    <>
      <button type="button" className={className} title={title} aria-label={label || title} onClick={() => setOpen(true)}>
        <Icon name="barcode" size={16} />
        {label && <span>{label}</span>}
      </button>
      {open && (
        <StockScannerModal
          onClose={() => setOpen(false)}
          onCode={code => {
            setOpen(false);
            onCode(code);
          }}
        />
      )}
    </>
  );
}
