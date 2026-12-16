// Files: the rustyfiles-style file manager (Explorer: its own tabs, dual pane, views, DirectLook, Shelf, recycle bin …) for the
// NAS folders. "This device" in its sidebar switches to the browser-side file manager for the computer you're using, with a way back.
import { useState } from "react";
import { Icon } from "../components/bits";
import { PageHeader } from "../components/ui";
import Explorer from "./Explorer";
import LocalFiles from "./LocalFiles";

export default function Files() {
  const u = new URLSearchParams(location.search);
  const [device, setDevice] = useState(false);
  return (
    <div className="ftabs-page">
      <div hidden={device}>
        <Explorer onDevice={() => setDevice(true)} active={!device} initPlace={u.get("place") || undefined} initPath={u.get("path") || undefined} />
      </div>
      {device && (
        <div className="page fx">
          <PageHeader title="This device" sub="The files on the computer you're using — next to your NAS folders. Pick a drive or folder; send files to the NAS when you need them there."
            actions={<button className="btn" onClick={() => setDevice(false)}><Icon name="arrow-left" size={15} /> Back to NAS files</button>} />
          <LocalFiles />
        </div>
      )}
    </div>
  );
}
