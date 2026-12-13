import { useState } from "react";
import { armBroadcast, disarmBroadcast, restartLeg, type StatusResponse } from "./api";
import { platformOfLeg } from "./platforms";
import { channelAir, saveRerunSettings, type RerunStatus } from "./rerunsApi";
import { Overlay } from "./Overlay";

type Run = (action: () => Promise<unknown>) => Promise<void>;

/** The channel's own Go Live: nothing plays, to anyone, until it's pressed. */
export function ChannelAir({ token, reruns, status, run }: { token: string; reruns: RerunStatus; status: StatusResponse; run: Run }) {
  const [confirming, setConfirming] = useState(false);
  const [opening, setOpening] = useState<number | null>(null);
  const openingSeconds = opening ?? reruns.openingSeconds;
  const platforms = status.legs.filter((leg) => leg.type === "rtmp-push" && leg.enabled);
  const names = platforms.map((leg) => platformOfLeg(leg.id)?.name ?? leg.id);
  const ready = reruns.items.some((item) => item.file);

  const goLive = () =>
    run(async () => {
      setConfirming(false);
      await channelAir(token, "start", openingSeconds);
      if (!platforms.length) return;
      await armBroadcast(token);
      // One platform failing to start must not stop the others being tried.
      const results = await Promise.allSettled(platforms.map((leg) => restartLeg(token, leg.id)));
      const failed = names.filter((_, i) => results[i].status === "rejected");
      if (failed.length) throw new Error(`Couldn't start: ${failed.join(", ")}`);
    });

  const stop = () =>
    run(async () => {
      await channelAir(token, "stop");
      if (status.broadcastArmed) await disarmBroadcast(token);
    });

  return (
    <div className="transport">
      <div className={`tally ${reruns.onAir ? "on" : ""}`}>{reruns.onAir ? "ON AIR" : "OFF AIR"}</div>
      <span className="transport-note">
        {reruns.onAir
          ? "The channel is playing."
          : ready
            ? "Nothing plays until you go live. Use the monitor below to check things first."
            : "Download a stream first."}
      </span>
      {reruns.onAir ? (
        <button className="btn big danger" onClick={stop}>
          Stop the channel
        </button>
      ) : (
        <button className="btn big go" disabled={!ready} onClick={() => setConfirming(true)}>
          Go Live
        </button>
      )}

      <label className="panel-row hint transport-end">
        <input type="checkbox" checked={reruns.endWhenDone} onChange={(e) => run(() => saveRerunSettings(token, { endWhenDone: e.target.checked }))} />
        End the stream when the queue runs out
        {reruns.endWhenDone && (
          <span className={platforms.length ? "" : "warn"}>
            {platforms.length
              ? `(${reruns.queue.length} queued. A closing card shows, then OneEncode stops sending.)`
              : "OneEncode isn't sending to any platform, so it can't end your stream. Add it under Platforms and stream from OBS into OneEncode."}
          </span>
        )}
      </label>

      {confirming && (
        <Overlay>
        <div className="modal-back" onClick={() => setConfirming(false)}>
          <div className="modal stack" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <h2>Start the channel?</h2>
            <p>The reruns start playing in OBS's Browser source.</p>
            <label className="panel-row hint">
              Opening countdown
              <select value={openingSeconds} onChange={(e) => setOpening(Number(e.target.value))}>
                {[0, 15, 30, 60, 120, 300].map((seconds) => (
                  <option key={seconds} value={seconds}>
                    {seconds === 0 ? "None" : seconds < 60 ? `${seconds} seconds` : `${seconds / 60} min`}
                  </option>
                ))}
              </select>
            </label>
            <p className="hint">Gives the stream time to reach viewers before the first video. Your live shows keep their own countdown in OBS.</p>
            {platforms.length ? (
              <>
                <p>OneEncode also starts sending to: {names.join(", ")}.</p>
                {status.encode.state !== "running" && <p className="hint warn">OBS isn't sending yet. Press Start Streaming in OBS.</p>}
              </>
            ) : (
              <p className="hint">No platforms are set up here, so start the stream from OBS yourself.</p>
            )}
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
