import { useEffect, useState } from "react";
import { cancelSwitch, prepareVideo, switchTo, type Prepared, type RerunStatus } from "./rerunsApi";
import { clockTime } from "./Screens";
import { Overlay } from "./Overlay";

type Run = (action: () => Promise<unknown>) => Promise<void>;

const DELAYS: Array<[number, string]> = [
  [10, "10 seconds"],
  [30, "30 seconds"],
  [60, "1 minute"],
  [120, "2 minutes"],
  [300, "5 minutes"],
  [0, "Straight away"],
];
const KINDS = { starting: "Starting soon", brb: "Be right back", ending: "Ending" };

/** "Play now": check the video over, show what will be cut, then count viewers into it. */
export function ConfirmSwitch({ token, id, title, onAir, run, onClose }: { token: string; id: string; title: string; onAir: boolean; run: Run; onClose: () => void }) {
  const [found, setFound] = useState<Prepared | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [delay, setDelay] = useState(30);

  useEffect(() => {
    let stale = false;
    prepareVideo(token, id)
      .then((result) => !stale && setFound(result))
      .catch((err: Error) => !stale && setFailed(err.message));
    return () => {
      stale = true;
    };
  }, [token, id]);

  return (
    <Overlay>
    <div className="modal-back" onClick={onClose}>
      <div className="modal stack" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <h2>Put this on?</h2>
        <strong>{title}</strong>
        {failed ? (
          <p className="error">{failed}</p>
        ) : !found ? (
          <p className="hint">Scanning it for your waiting screens…</p>
        ) : found.skips.length ? (
          <div className="stack tight">
            <span className="hint">These parts will be skipped:</span>
            {found.skips.map((skip) => (
              <span key={skip.from} className="readout">
                {clockTime(skip.from)} – {clockTime(skip.to)} · {KINDS[skip.kind]}
              </span>
            ))}
          </div>
        ) : (
          <p className="hint warn">
            {found.screens
              ? "None of your screens were found, so it plays from the start. If it opens on a waiting screen, teach that one first."
              : "You haven't taught any waiting screens, so it plays from the start."}
          </p>
        )}
        {onAir ? (
          <>
            <label className="panel-row hint">
              Switch in
              <select value={delay} onChange={(e) => setDelay(Number(e.target.value))}>
                {DELAYS.map(([seconds, name]) => (
                  <option key={seconds} value={seconds}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <p className="hint">Viewers see a notice and a countdown before it changes.</p>
          </>
        ) : (
          <p className="hint">The channel is off air, so this will be first when you go live.</p>
        )}
        <div className="actions">
          <button
            className="btn primary"
            disabled={!found}
            onClick={() => {
              onClose();
              void run(() => switchTo(token, id, delay));
            }}
          >
            Confirm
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

/** The change that's counting down, with a way to call it off. */
export function PendingSwitch({ token, reruns, run }: { token: string; reruns: RerunStatus; run: Run }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  if (!reruns.switching) return null;
  const left = Math.max(0, Math.ceil((reruns.switching.at - now) / 1000));
  return (
    <section className="panel panel-row live-panel">
      <div className="card-body">
        <strong>
          Switching in {clockTime(left)} to {reruns.items.find((item) => item.id === reruns.switching!.id)?.title}
        </strong>
      </div>
      <button className="btn small" onClick={() => run(() => switchTo(token, reruns.switching!.id, 0))}>
        Switch now
      </button>
      <button className="btn small" onClick={() => run(() => cancelSwitch(token))}>
        Call it off
      </button>
    </section>
  );
}
