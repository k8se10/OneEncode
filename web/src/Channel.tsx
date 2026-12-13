import { useCallback, useEffect, useState } from "react";
import { addReruns, setLeftOut, downloadsPost, fetchReruns, rerunAction, rerunItemAction, saveRerunSettings, setGenre, setLabel, type Label, type RerunStatus } from "./rerunsApi";
import { LiveControls, Schedule } from "./Schedule";
import { MyVideos } from "./MyVideos";
import { Look } from "./Look";
import { Screens } from "./Screens";
import { ChannelAir } from "./OnAir";
import type { StatusResponse } from "./api";
import { ConfirmSwitch, PendingSwitch } from "./Switch";

export function useReruns(token: string) {
  const [reruns, setReruns] = useState<RerunStatus | null>(null);
  const refresh = useCallback(async () => {
    try {
      setReruns(await fetchReruns(token));
    } catch {
      // The dashboard's own status poll already reports an unreachable server.
    }
  }, [token]);
  useEffect(() => {
    void refresh();
    const poll = setInterval(refresh, 2000);
    return () => clearInterval(poll);
  }, [refresh]);
  return { reruns, refresh };
}

const thumbnail = (id: string) => `https://i.ytimg.com/vi/${encodeURIComponent(id)}/mqdefault.jpg`;

function clockTime(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return `${h}:${String(m).padStart(2, "0")}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}

/** The player page on this same server. "localhost" because YouTube's embed expects a real host name. */
const playerUrl = () => `http://localhost:${location.port || "4771"}/player`;
const LABELS: Array<[Label, string]> = [
  ["repeat", "Repeat"],
  ["music", "Music"],
  ["none", "No label"],
];

export function Channel({ token, status }: { token: string; status: StatusResponse }) {
  const { reruns, refresh } = useReruns(token);
  const [links, setLinks] = useState("");
  const [search, setSearch] = useState("");
  // A large channel has a thousand videos; drawing them all every couple of seconds crawls.
  const [shown, setShown] = useState(40);
  const [notice, setNotice] = useState<string | null>(null);
  /** null is closed; "" follows the channel; otherwise a video's id. */
  const [preview, setPreview] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!reruns) return <p className="hint">Loading…</p>;

  const byId = new Map(reruns.items.map((item) => [item.id, item]));
  const current = reruns.current ? byId.get(reruns.current) : undefined;

  const run = async (action: () => Promise<unknown>) => {
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    await refresh();
  };

  const add = () =>
    run(async () => {
      const result = await addReruns(token, links);
      setNotice(`Added ${result.added} video${result.added === 1 ? "" : "s"}.`);
      setLinks("");
    });

  const matches = reruns.items
    .filter((item) => item.title.toLowerCase().includes(search.toLowerCase()))
    // What can actually play comes first.
    .sort((a, b) => Number(!!b.file) - Number(!!a.file));

  return (
    <div className="stack">
      {error && <div className="alert">{error}</div>}

      {preview !== null && (
        <div className="modal-back" onClick={() => setPreview(null)}>
          <div className="modal preview-modal stack" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="panel-row">
              <h2>{preview ? (byId.get(preview)?.title ?? "Preview") : "Channel preview"}</h2>
              <button className="btn small push" onClick={() => setPreview(null)}>
                Close
              </button>
            </div>
            <div className="monitor">
              <iframe title="Channel preview" allow="autoplay" src={`${playerUrl()}?preview=1${preview ? `&video=${encodeURIComponent(preview)}` : ""}`} />
            </div>
            <span className="hint">Click the picture for sound. This doesn't change what OBS is showing.</span>
          </div>
        </div>
      )}

      {confirming && (
        <ConfirmSwitch key={confirming} token={token} id={confirming} title={byId.get(confirming)?.title ?? ""} onAir={reruns.onAir} run={run} onClose={() => setConfirming(null)} />
      )}
      <PendingSwitch token={token} reruns={reruns} run={run} />

      <ChannelAir token={token} reruns={reruns} status={status} run={run} />
      {reruns.onAir && <LiveControls token={token} reruns={reruns} run={run} />}

      <section className="panel stack">
        <div className="panel-row">
          <h2>On the channel</h2>
          <button className="btn small push" disabled={!reruns.items.some((item) => item.file)} onClick={() => setPreview("")}>
            Preview
          </button>
        </div>
        {current ? (
          <div className="panel-row">
            <img className="thumb" src={thumbnail(current.id)} alt="" />
            <div className="card-body">
              <strong>{current.title}</strong>
              <span className="readout">
                {reruns.phase} · {clockTime(reruns.position)}
                {current.durationSeconds ? ` / ${clockTime(current.durationSeconds)}` : ""}
              </span>
            </div>
            <button className="btn" onClick={() => run(() => rerunAction(token, reruns.phase === "paused" ? "resume" : "pause"))}>
              {reruns.phase === "paused" ? "Resume" : "Pause"}
            </button>
            <button className="btn" onClick={() => run(() => rerunAction(token, "skip"))}>
              Skip
            </button>
          </div>
        ) : (
          <p className="hint">
            {reruns.items.length ? "Nothing on. Press Go Live when you're ready." : "Import and download some of your past streams to get started."}
          </p>
        )}
        <div className={`check ${reruns.playerConnected ? "ok" : ""}`}>
          <span className="lamp" />
          {reruns.playerConnected ? "OBS is showing the channel." : "Player not open. In OBS add a Browser source (1920×1080) with this address:"}
        </div>
        <div className="copyable">
          <code>{playerUrl()}</code>
          <button className="btn small" onClick={() => void navigator.clipboard.writeText(playerUrl())}>
            Copy
          </button>
        </div>
        <label className="panel-row hint">
          Show the now and next bar every
          <input
            type="number"
            min="0"
            max="240"
            className="narrow-input"
            defaultValue={reruns.overlayEveryMinutes}
            onBlur={(e) => run(() => saveRerunSettings(token, { overlayEveryMinutes: Number(e.target.value) }))}
          />
          minutes (0 turns it off)
        </label>
        <div className="panel-row hint">
          On-screen label
          {LABELS.map(([value, name]) => (
            <button key={value} className={`choice compact ${reruns.label === value ? "selected" : ""}`} onClick={() => run(() => saveRerunSettings(token, { label: value }))}>
              {name}
            </button>
          ))}
        </div>
        <span className="hint">For your live shows, add a second Browser source over your camera. It carries the logo and shows LIVE only while you're live:</span>
        <div className="copyable">
          <code>{playerUrl()}?overlay=1</code>
          <button className="btn small" onClick={() => void navigator.clipboard.writeText(`${playerUrl()}?overlay=1`)}>
            Copy
          </button>
        </div>
      </section>

      <Schedule token={token} reruns={reruns} run={run} />

      <MyVideos token={token} reruns={reruns} run={run} />

      <Screens token={token} reruns={reruns} run={run} />

      <Look token={token} reruns={reruns} run={run} />

      <section className="panel panel-row">
        <span className="hint">The channel picks from</span>
        {[
          ["games", "Games"],
          ["music", "Music"],
          ["talk", "Talk and tech"],
        ].map(([key, name]) => {
          const off = reruns.leftOut.includes(key);
          return (
            <button
              key={key}
              className={`choice compact ${off ? "" : "selected"}`}
              aria-pressed={!off}
              onClick={() => run(() => setLeftOut(token, off ? reruns.leftOut.filter((k) => k !== key) : [...reruns.leftOut, key]))}
            >
              {off ? "" : "✓ "}
              {name}
            </button>
          );
        })}
      </section>

      {reruns.upNext.length > 0 && (
        <section className="panel stack">
          <div className="panel-row">
            <h2>Up next</h2>
            <button className="btn small push" onClick={() => run(() => rerunAction(token, "reshuffle"))}>
              Reshuffle
            </button>
          </div>
          {reruns.upNext.map((pick, index) => (
            <div key={pick.id} className="panel-row">
              <span className="readout">{index + 1}</span>
              <div className="card-body">
                <span>{byId.get(pick.id)?.title ?? pick.id}</span>
                <span className="readout">{pick.reason}</span>
              </div>
              <button
                className="btn small"
                onClick={() => run(() => rerunItemAction(token, pick.id, reruns.queue.includes(pick.id) ? "unqueue" : "queue"))}
              >
                {reruns.queue.includes(pick.id) ? "Unqueue" : "Lock in"}
              </button>
              <button className="btn small danger" title="Take it out of rotation" onClick={() => run(() => rerunItemAction(token, pick.id, "bench"))}>
                Remove
              </button>
            </div>
          ))}
        </section>
      )}

      <section className="panel stack">
        <h2>Library · {reruns.items.length}</h2>
        <textarea
          rows={3}
          value={links}
          onChange={(e) => setLinks(e.target.value)}
          placeholder="Paste YouTube links to your past streams, one per line"
        />
        <div className="actions">
          <button className="btn primary" disabled={!links.trim()} onClick={add}>
            Add videos
          </button>
          {notice && <span className="hint">{notice}</span>}
        </div>
        {reruns.items.length > 8 && <input value={search} onChange={(e) => (setSearch(e.target.value), setShown(40))} placeholder="Search" />}
        {matches.slice(0, shown).map((item) => (
          <div key={item.id} className="panel-row">
            <img className="thumb small" src={thumbnail(item.id)} alt="" loading="lazy" />
            <div className="card-body">
              <span>{item.title}</span>
              <span className={item.status === "flagged" ? "readout error" : "readout"}>
                {item.status === "flagged" ? `skipped: ${item.flagReason}` : item.durationSeconds ? clockTime(item.durationSeconds) : ""}
                {item.file ? ` · downloaded ${item.fileQuality ?? ""}` : " · not downloaded, so it won't play"}
                {reruns.downloads.failed[item.id] && ` · ${reruns.downloads.failed[item.id]}`}
                {item.benched && " · out of rotation"}
                {` · ${item.upload ? "video" : "stream"}`}
              </span>
            </div>
            {item.benched && (
              <button className="btn small" onClick={() => run(() => rerunItemAction(token, item.id, "restore"))}>
                Put back
              </button>
            )}
            {item.status === "flagged" && (
              <button className="btn small" onClick={() => run(() => rerunItemAction(token, item.id, "unflag"))}>
                Try again
              </button>
            )}
            <select className="genre" title="How this video is labelled on screen" value={item.label ?? ""} onChange={(e) => run(() => setLabel(token, item.id, e.target.value))}>
              <option value="">Label: auto</option>
              {LABELS.map(([value, name]) => (
                <option key={value} value={value}>
                  {name}
                </option>
              ))}
            </select>
            <select
              className="genre"
              title="Which theme this video gets"
              value={item.genre ?? ""}
              onChange={(e) => run(() => setGenre(token, item.id, e.target.value))}
            >
              <option value="">
                {reruns.lookOptions.themes.find((theme) => theme.key === reruns.detected[item.id])?.name ?? "No genre"} (auto)
              </option>
              {reruns.lookOptions.themes
                .filter((theme) => theme.kind === "genre")
                .map((theme) => (
                  <option key={theme.key} value={theme.key}>
                    {theme.name}
                  </option>
                ))}
            </select>
            {reruns.owners.length > 0 && reruns.terms.accepted && !item.file && (
              <button
                className="btn small"
                disabled={reruns.downloads.job?.id === item.id || reruns.downloads.waiting.includes(item.id)}
                onClick={() => run(() => downloadsPost(token, "/downloads/start", { ids: [item.id] }))}
              >
                Download
              </button>
            )}
            <button className="btn small" disabled={!item.file} onClick={() => setPreview(item.id)}>
              Preview
            </button>
            <button className="btn small" disabled={!item.file} onClick={() => setConfirming(item.id)}>
              Play now
            </button>
            <button className="btn small" onClick={() => run(() => rerunItemAction(token, item.id, "queue"))}>
              Queue
            </button>
            <button className="btn small danger" onClick={() => run(() => rerunItemAction(token, item.id, "remove"))}>
              Remove
            </button>
          </div>
        ))}
        {matches.length > shown && (
          <button className="btn" onClick={() => setShown(shown + 100)}>
            Show more ({matches.length - shown} left)
          </button>
        )}
      </section>
    </div>
  );
}
