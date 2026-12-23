// The softphone's state for React. Loading this file does not load the calling library (that happens when a line signs in).
import { useSyncExternalStore } from "react";
import { phone, type PhoneState } from "./phone";

export const usePhone = (): PhoneState => useSyncExternalStore(phone.subscribe, phone.get, phone.get);
export const callTime = (since: number | null, now: number): string => {
  const s = since ? Math.max(0, Math.floor((now - since) / 1000)) : 0;
  const p = (n: number) => String(n).padStart(2, "0");
  return s >= 3600 ? `${Math.floor(s / 3600)}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}` : `${Math.floor(s / 60)}:${p(s % 60)}`;
};
