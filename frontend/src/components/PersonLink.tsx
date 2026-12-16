import { Link } from "react-router-dom";

/** A name anywhere in the app that opens the person's 360 page. */
export function PersonLink({ username, name, sub }: { username: string; name?: string; sub?: string }) {
  if (!username) return <>{name}</>;
  return (
    <Link className="plink" to={`/people/${encodeURIComponent(username)}`} onClick={e => e.stopPropagation()} title={`Open ${name || username} — everything about them`}>
      <b>{name || username}</b>
      {sub && <small>{sub}</small>}
    </Link>
  );
}
