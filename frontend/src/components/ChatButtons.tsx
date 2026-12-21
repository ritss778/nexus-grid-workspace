// Chat / voice call / video call with a person — opens NEXUS-GRID Chat on the direct chat with them (21 Dec 2026).
import { Link } from "react-router-dom";
import { Icon } from "./bits";
import { useApp } from "../store";

export function ChatButtons({ username, name }: { username: string; name?: string }) {
  const { can } = useApp();
  if (!can("tab:chat")) return null;                  // chat module switched off
  const u = encodeURIComponent(username), who = name || username;
  return (
    <div className="chat-btns">
      <Link className="btn primary" to={`/chat?with=${u}`} title={`Message ${who}`}><Icon name="message" size={15} /> Chat</Link>
      <Link className="btn" to={`/chat?with=${u}&call=voice`} title={`Voice call ${who}`}><Icon name="phone" size={15} /> Call</Link>
      <Link className="btn" to={`/chat?with=${u}&call=video`} title={`Video call ${who}`}><Icon name="video" size={15} /> Video</Link>
    </div>
  );
}
