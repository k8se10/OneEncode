import { useState } from "react";
import { acceptTerms, downloadsPost, type RerunStatus } from "./rerunsApi";

type Run = (action: () => Promise<unknown>) => Promise<void>;

function Notice({ terms, onAccept }: { terms: RerunStatus["terms"]; onAccept: () => void }) {
  const [agreed, setAgreed] = useState(false);
  return (
    <section className="panel stack live-panel">
      <h2>{terms.title}</h2>
      {terms.points.map((point) => (
        <p key={point}>{point}</p>
      ))}
      <label>
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /> {terms.agreement}
      </label>
      <div className="actions">
        <button className="btn primary" disabled={!agreed} onClick={onAccept}>
          Accept and continue
        </button>
      </div>
    </section>
  );
}

/** The streamer's own channel: prove it's theirs, import its streams, download copies. */
export function MyVideos({ token, reruns, run }: { token: string; reruns: RerunStatus; run: Run }) {
  const [channel, setChannel] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { owners, ownerCode, quality, downloads } = reruns;
  const job = downloads.job;
  const notDownloaded = reruns.items.filter((item) => !item.file).map((item) => item.id);

  /** For the steps that wait on YouTube. */
  const slow = async (label: string, action: () => Promise<unknown>) => {
    setBusy(label);
    setNotice(null);
    await run(action);
    setBusy(null);
  };

  if (!reruns.terms.accepted) {
    return <Notice terms={reruns.terms} onAccept={() => void run(() => acceptTerms(token, reruns.terms.version))} />;
  }

  /** Proving a channel: the first one, or another while the rest carry on. */
  const proving = (
    <>
      {ownerCode ? (
        <>
          <p>1. In YouTube Studio, add this code anywhere in that channel's description and publish:</p>
          <div className="copyable">
            <code>{ownerCode}</code>
            <button className="btn small" onClick={() => void navigator.clipboard.writeText(ownerCode)}>
              Copy
            </button>
          </div>
          <p>2. Enter the channel and check it. You can remove the code afterwards.</p>
          <div className="panel-row">
            <input className="wide-input" value={channel} onChange={(e) => setChannel(e.target.value)} placeholder="@yourchannel or its address" />
            <button
              className="btn primary"
              disabled={!channel.trim() || busy !== null}
              onClick={() =>
                void slow("Checking…", async () => {
                  await downloadsPost(token, "/owner/verify", { channel });
                  setChannel("");
                })
              }
            >
              {busy ?? "Verify"}
            </button>
            <button className="btn" onClick={() => run(() => downloadsPost(token, "/owner/cancel"))}>
              Cancel
            </button>
          </div>
        </>
      ) : (
        <div className="actions">
          <button className={owners.length ? "btn small" : "btn primary"} onClick={() => run(() => downloadsPost(token, "/owner/code"))}>
            {owners.length ? "Add another channel" : "Get a code"}
          </button>
        </div>
      )}
    </>
  );

  if (!owners.length) {
    return (
      <section className="panel stack">
        <h2>Your channel</h2>
        <p className="hint">Prove a channel is yours to import its past streams and download them. You don't sign in.</p>
        {proving}
      </section>
    );
  }

  const save = (settings: object) => run(() => downloadsPost(token, "/downloads/options", settings));

  return (
    <section className="panel stack">
      <h2>Your {owners.length === 1 ? "channel" : "channels"}</h2>
      {owners.map((owner) => (
        <div key={owner.channelId} className="panel-row">
          <span className="card-body">{owner.name}</span>
          <button className="btn small" onClick={() => run(() => downloadsPost(token, "/owner/forget", { channelId: owner.channelId }))}>
            Remove
          </button>
        </div>
      ))}
      {proving}

      <div className="actions">
        <button
          className="btn"
          disabled={busy !== null}
          onClick={() =>
            void slow("Importing…", async () => {
              const result = await downloadsPost(token, "/import");
              setNotice(`Added ${result.added ?? 0} new videos.`);
            })
          }
        >
          {busy ?? "Import my streams and videos"}
        </button>
        <button
          className="btn"
          disabled={!notDownloaded.length}
          onClick={() => run(() => downloadsPost(token, "/downloads/start", { ids: notDownloaded }))}
        >
          Download all {notDownloaded.length || ""}
        </button>
        {notice && <span className="hint">{notice}</span>}
      </div>

      <label className="panel-row hint">
        Quality
        <select value={quality.height} onChange={(e) => save({ height: Number(e.target.value), fps: quality.fps })}>
          <option value={0}>Source (best available)</option>
          {[2160, 1440, 1080, 720].map((height) => (
            <option key={height} value={height}>
              Up to {height}p
            </option>
          ))}
        </select>
        Frame rate
        <select value={quality.fps} onChange={(e) => save({ height: quality.height, fps: Number(e.target.value) })}>
          <option value={0}>Source</option>
          <option value={60}>Up to 60 fps</option>
          <option value={30}>Up to 30 fps</option>
        </select>
      </label>
      {quality.fps === 30 && <p className="hint">A 60 fps stream is converted to 30 after downloading, at the same resolution. This takes a while.</p>}

      <label className="panel-row hint">
        Save to
        <input className="wide-input" key={reruns.downloadFolder} defaultValue={reruns.downloadFolder} onBlur={(e) => save({ folder: e.target.value })} />
      </label>
      <p className="hint">4K60 is roughly 9 GB an hour. Avoid downloading while you're live: it shares your connection.</p>

      {job && (
        <div className="stack tight">
          <div className="panel-row">
            <span className="card-body">
              <span>{job.title}</span>
              <span className="readout">
                {job.stage}
                {job.stage !== "checking" && ` ${Math.floor(job.percent)}%`} {job.detail}
                {downloads.waiting.length > 0 && ` · ${downloads.waiting.length} waiting`}
              </span>
            </span>
            <button className="btn small danger" onClick={() => run(() => downloadsPost(token, "/downloads/cancel"))}>
              Cancel
            </button>
          </div>
          <div className="bar">
            <i style={{ width: `${job.percent}%` }} />
          </div>
        </div>
      )}
    </section>
  );
}
