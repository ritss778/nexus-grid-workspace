// Ringing and dialling sounds for chat calls and phone calls. Respects the person's sound settings, quiet hours and do not disturb.
import { useEffect } from "react";
import { isDnd } from "../chat/ChatStore";
import { getSoundPrefs, isQuietActive } from "../core/sound";

export function useTone(kind: "ring" | "back" | null) {
  useEffect(() => {
    if (!kind) return;
    let ctx: AudioContext | null = null;
    try { ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)(); } catch { return; }
    const beep = () => {
      if (!ctx) return;
      const prefs = getSoundPrefs();
      if (!prefs.enabled || prefs.volume <= 0.001) return;
      if (kind === "ring" && (isDnd() || isQuietActive())) return;
      const freqs = kind === "ring" ? [880, 660] : [440];
      const peak = (kind === "ring" ? 0.12 : 0.05) * prefs.volume;
      freqs.forEach((f, i) => {
        const o = ctx!.createOscillator(), g = ctx!.createGain();
        const t = ctx!.currentTime + i * 0.35;
        const dur = kind === "ring" ? 0.3 : 0.45;
        o.frequency.value = f; o.type = "sine";
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(peak, t + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        o.connect(g); g.connect(ctx!.destination);
        o.start(t); o.stop(t + dur + 0.01);
      });
    };
    beep();
    const id = setInterval(beep, kind === "ring" ? 1600 : 3000);
    return () => { clearInterval(id); ctx?.close().catch(() => undefined); };
  }, [kind]);
}
