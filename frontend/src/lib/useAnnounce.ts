import { useEffect } from "react";
import { kiloAnnounce } from "./notifyDevice";

/** While something rings: KILO says who it is, now and every 9 seconds. */
export function useAnnounce(text: string, aloud = true) {
  useEffect(() => {
    if (!text) return;
    kiloAnnounce(text, aloud);
    const t = setInterval(() => kiloAnnounce(text, aloud), 9000);
    return () => { clearInterval(t); kiloAnnounce("", false); };
  }, [text, aloud]);
}
