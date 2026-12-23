// Voice helpers for KILO: read answers aloud (speechSynthesis) and speech-to-text (SpeechRecognition).
// Both features are OFF by default and persisted in localStorage.

export const TTS_KEY = "kilo-voice-tts";
export const STT_KEY = "kilo-voice-stt";

export function readBool(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

export function writeBool(key: string, val: boolean): void {
  try {
    localStorage.setItem(key, val ? "1" : "0");
  } catch {
    /* private mode */
  }
}

export type RecognitionResultLike = {
  transcript: string;
};

export type RecognitionEventLike = {
  results: ArrayLike<ArrayLike<RecognitionResultLike>>;
};

export type RecognitionErrorEventLike = {
  error: string;
};

export type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  onresult: ((e: RecognitionEventLike) => void) | null;
  onerror: ((e: RecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

export function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function hasSpeechRecognition(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

export function hasSpeechSynthesis(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
}

/** Strip markdown, internal [[/links]] and raw URLs so read-aloud sounds natural. */
export function stripForSpeech(text: string): string {
  return text
    .replace(/\[\[[^\]]*\]\]/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[*_`#>~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function stopSpeaking(): void {
  if (!hasSpeechSynthesis()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    /* ignore */
  }
}

export function speakText(text: string, onEnd?: () => void): boolean {
  if (!hasSpeechSynthesis()) return false;
  const clean = stripForSpeech(text);
  if (!clean) return false;
  stopSpeaking();
  try {
    const u = new SpeechSynthesisUtterance(clean);
    u.lang = "en-US";
    u.onend = () => onEnd?.();
    u.onerror = () => onEnd?.();
    window.speechSynthesis.speak(u);
    return true;
  } catch {
    onEnd?.();
    return false;
  }
}

export function recognitionErrorText(code: string): string {
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return "Microphone permission was blocked. Allow microphone access in your browser settings.";
    case "no-speech":
      return "I didn't hear anything. Please try again.";
    case "audio-capture":
      return "No microphone was found on this device.";
    case "network":
      return "Speech service had a network error. Please try again.";
    case "aborted":
      return "";
    default:
      return "Couldn't hear you clearly. Please try again.";
  }
}
