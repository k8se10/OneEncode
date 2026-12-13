import { useState } from "react";
import { upcomingPost, type RerunStatus } from "./rerunsApi";

type Run = (action: () => Promise<unknown>) => Promise<void>;

const when = (time: number) =>
  new Date(time).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Streams scheduled on YouTube. Only the streamer knows whether one is a live show or the rerun stream itself. */
export function Upcoming({ token, reruns, run }: { token: string; reruns: RerunStatus; run: Run }) {
  const [checking, setChecking] = useState(false);
  if (!reruns.owners.length) return null;
  const { suggestions, checkedAt, error } = reruns.youtube;

  const check = async () => {
    setChecking(true);
    await run(() => upcomingPost(token, "/upcoming/check"));
    setChecking(false);
  };

  return (
    <section className={`panel stack tight ${suggestions.length ? "live-panel" : ""}`}>
      <div className="panel-row">
        <span className="hint card-body">
          {suggestions.length
            ? "Scheduled on YouTube. Is it a live show of yours?"
            : checkedAt
              ? "No new scheduled streams on YouTube. Only public ones can be seen."
              : "Looking for scheduled streams on YouTube…"}
          {error && ` The last check failed: ${error}.`}
        </span>
        <button className="btn small" disabled={checking} onClick={check}>
          {checking ? "Checking…" : "Check now"}
        </button>
      </div>
      {suggestions.map((stream) => (
        <div key={stream.videoId} className="panel-row">
          <div className="card-body">
            <strong>{stream.title}</strong>
            <span className="readout">
              {when(stream.startsAt)} · {stream.channel}
            </span>
          </div>
          <button className="btn small primary" onClick={() => run(() => upcomingPost(token, `/upcoming/${stream.videoId}/accept`))}>
            It's a live show
          </button>
          <button className="btn small" onClick={() => run(() => upcomingPost(token, `/upcoming/${stream.videoId}/dismiss`))}>
            It's the rerun stream
          </button>
        </div>
      ))}
    </section>
  );
}
