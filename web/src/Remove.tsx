import { useState } from "react";
import { removeVideo } from "./rerunsApi";
import { Overlay } from "./Overlay";

type Run = (action: () => Promise<unknown>) => Promise<void>;

const size = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`);

/** Deleting a download can't be undone, so removing a video says what will go. */
export function ConfirmRemove({ token, id, title, bytes, run, onClose }: { token: string; id: string; title: string; bytes: number | undefined; run: Run; onClose: () => void }) {
  const [deleteFile, setDeleteFile] = useState(true);
  return (
    <Overlay>
    <div className="modal-back" onClick={onClose}>
      <div className="modal stack" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <h2>Remove this video?</h2>
        <strong>{title}</strong>
        {bytes !== undefined ? (
          <>
            <label className="panel-row">
              <input type="checkbox" checked={deleteFile} onChange={(e) => setDeleteFile(e.target.checked)} />
              Delete the downloaded file too ({size(bytes)})
            </label>
            <p className={`hint ${deleteFile ? "warn" : ""}`}>
              {deleteFile ? "It is deleted for good, not moved to the Recycle Bin." : "The file stays on your drive."}
            </p>
          </>
        ) : (
          <p className="hint">It comes off the list. Nothing is downloaded for it.</p>
        )}
        <div className="actions">
          <button
            className="btn danger"
            onClick={() => {
              onClose();
              void run(() => removeVideo(token, id, bytes !== undefined && deleteFile));
            }}
          >
            {bytes !== undefined && deleteFile ? "Remove and delete" : "Remove"}
          </button>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
    </Overlay>
  );
}
