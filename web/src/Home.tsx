import { useState } from "react";
import { armBroadcast, disarmBroadcast, restartLeg, stopLeg, type LegRow, type StatusResponse } from "./api";
import { useReruns } from "./Channel";
import { legStatus, platformOfLeg } from "./platforms";
import { Overlay } from "./Overlay";

const legName = (leg: LegRow) => (leg.type === "local-file" ? "Recording" : (platformOfLeg(leg.id)?.name ?? leg.id));

function health(leg: LegRow): string | null {
  if (!leg.stats) return null;
  const rate = `${(leg.stats.bitrateKbps / 1000).toFixed(1)} Mbps · ${leg.stats.fps.toFixed(0)} fps`;
  if (leg.stats.speed > 0 && leg.stats.speed < 0.95) return `${rate} · falling behind`;
  return leg.stats.dropFrames > 0 ? `${rate} · ${leg.stats.dropFrames} dropped frames` : rate;
}

function Preview({ status }: { status: StatusResponse }) {
  const live = status.encode.state === "running";
  return (
    <div className="monitor">
      {live ? (
        <iframe title="Preview of what OBS is sending" src={status.previewUrl} allow="autoplay" />
      ) : (
        <div className="no-signal">
          <strong>No signal</strong>
          <span>Start streaming in OBS and your picture appears here.</span>
        </div>
      )}
      <span className="monitor-label">Preview · a few seconds behind</span>
    </div>
  );
}

export function Home({
  token,
  status,
  refresh,
  goToPlatforms,
  goToChannel,
}: {
  token: string;
  status: StatusResponse;
  refresh: () => Promise<void>;
  goToPlatforms: () => void;
  goToChannel: () => void;
}) {
  const { reruns } = useReruns(token);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const title = (id: string | null | undefined) => reruns?.items.find((item) => item.id === id)?.title;
  const platforms = status.legs.filter((l) => l.type === "rtmp-push" && l.enabled);
  const recordings = status.legs.filter((l) => l.type === "local-file" && l.enabled);
  const armed = status.broadcastArmed;
  const obsLive = status.encode.state === "running";
  const onAir = platforms.some((l) => l.state === "running");

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      await refresh();
    }
  };

  const goLive = () =>
    run(async () => {
      setConfirming(false);
      await armBroadcast(token);
      // One platform failing to start must not stop the others being tried.
      const results = await Promise.allSettled(platforms.map((leg) => restartLeg(token, leg.id)));
      const failed = platforms.filter((_, i) => results[i].status === "rejected").map(legName);
      if (failed.length) throw new Error(`Couldn't start: ${failed.join(", ")}`);
    });

  return (
    <div className="home">
      <div>
        <Preview status={status} />

        <div className="transport">
          <div className={`tally ${onAir ? "on" : armed ? "armed" : ""}`}>{onAir ? "ON AIR" : armed ? "STANDBY" : "OFF AIR"}</div>
          <span className="transport-note">
            {armed
              ? obsLive
                ? "Platforms stay live until you end the broadcast."
                : "Waiting for OBS. Platforms go live by themselves when it starts."
              : obsLive
                ? "OBS is connected."
                : "OBS isn't sending yet."}
          </span>
          {armed ? (
            <button className="btn big danger" disabled={busy} onClick={() => run(() => disarmBroadcast(token))}>
              End broadcast
            </button>
          ) : platforms.length === 0 ? (
            <button className="btn big primary" onClick={goToPlatforms}>
              Add a platform
            </button>
          ) : (
            <button className="btn big go" disabled={busy} onClick={() => setConfirming(true)}>
              Go Live
            </button>
          )}
        </div>
        {error && <div className="alert">{error}</div>}

        {reruns?.hold?.kind === "standby" && (
          <div className="panel panel-row live-panel">
            <div className="card-body">
              <strong>{reruns.hold.title} is due. Are you ready?</strong>
            </div>
            <button className="btn primary" onClick={goToChannel}>
              Open Channel
            </button>
          </div>
        )}

        {reruns && reruns.items.length > 0 && (
          <div className="panel panel-row">
            <div className="card-body">
              <h2>Rerun channel</h2>
              <span>Now: {title(reruns.current) ?? "nothing on"}</span>
              <span className="muted">Next: {title(reruns.upNext[0]?.id) ?? "nothing planned"}</span>
            </div>
            <button className="btn small" onClick={goToChannel}>
              Open
            </button>
          </div>
        )}
      </div>

      <div className="home-side">
        {[...platforms, ...recordings].map((leg) => {
          const { tone, label } = legStatus(leg);
          const stopped = leg.state === "stopped" || leg.state === "disk-full";
          // Platform controls only mean something while broadcasting.
          const showControl = leg.type === "local-file" || armed;
          return (
            <div key={leg.id} className={`card tone-${tone}`}>
              <span className="lamp" />
              <div className="card-body">
                <strong>{legName(leg)}</strong>
                <span>{label}</span>
                <span className="readout">{health(leg) ?? "—"}</span>
              </div>
              {showControl && (
                <button
                  className="btn small"
                  disabled={busy}
                  onClick={() => run(() => (stopped ? restartLeg(token, leg.id) : stopLeg(token, leg.id)))}
                >
                  {stopped ? "Start" : "Stop"}
                </button>
              )}
            </div>
          );
        })}
        {platforms.length === 0 && <p className="hint">No streaming platforms yet.</p>}
      </div>

      {confirming && (
        <Overlay>
        <div className="modal-back" onClick={() => setConfirming(false)}>
          <div className="modal stack" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <h2>Go live now?</h2>
            <p>You'll be broadcasting to:</p>
            <ul>
              {platforms.map((leg) => (
                <li key={leg.id}>{legName(leg)}</li>
              ))}
            </ul>
            {!obsLive && <p className="hint warn">OBS isn't sending yet. These go live as soon as it starts.</p>}
            <div className="actions">
              <button className="btn go" onClick={goLive}>
                Go Live
              </button>
              <button className="btn" onClick={() => setConfirming(false)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
        </Overlay>
      )}
    </div>
  );
}
