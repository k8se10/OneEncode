import { useEffect, useState } from "react";
import { fetchFrame, screensPost, suggestScreens, uploadScreen, type RerunStatus, type ScreenKind, type Suggestion } from "./rerunsApi";

type Run = (action: () => Promise<unknown>) => Promise<void>;

const KINDS: Array<[ScreenKind, string]> = [
  ["starting", "Starting soon"],
  ["brb", "Be right back"],
  ["ending", "Ending"],
];
const kindName = (kind: ScreenKind) => KINDS.find(([key]) => key === kind)![1];

export function clockTime(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return `${h}:${String(m).padStart(2, "0")}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}

/** Teach the channel your "starting soon", break and ending screens so reruns skip them. */
export function Screens({ token, reruns, run }: { token: string; reruns: RerunStatus; run: Run }) {
  const downloaded = reruns.items.filter((item) => item.file);
  const [chosen, setChosen] = useState("");
  const video = downloaded.find((item) => item.id === chosen) ?? downloaded[0];
  const [at, setAt] = useState(0);
  const [shownAt, setShownAt] = useState(0);
  const [frame, setFrame] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (!video) return;
    let url: string | null = null;
    let stale = false;
    fetchFrame(token, video.id, shownAt)
      .then((blob) => {
        if (stale) return;
        url = URL.createObjectURL(blob);
        setFrame(url);
      })
      .catch(() => setFrame(null));
    return () => {
      stale = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [token, video?.id, shownAt]);

  if (!video) {
    return (
      <section className="panel stack">
        <h2>Skip your waiting screens</h2>
        <p className="hint">Download one of your streams first, then point out your "starting soon" and break screens here.</p>
      </section>
    );
  }

  const length = video.durationSeconds || 1;
  const go = (seconds: number) => {
    const next = Math.min(length - 1, Math.max(0, seconds));
    setAt(next);
    setShownAt(next);
  };
  const slow = async (label: string, action: () => Promise<unknown>) => {
    setBusy(label);
    await run(action);
    setBusy(null);
  };
  const mark = (seconds: number, kind: ScreenKind) => slow("Learning that screen…", () => screensPost(token, "/screens/mark", { id: video.id, at: seconds, kind }));
  const skips = video.skips ?? [];

  return (
    <section className="panel stack">
      <h2>Skip your waiting screens</h2>
      <p className="hint">
        Find a moment where one of your screens is showing and say which it is. The channel then skips every stretch that looks like it.
      </p>

      {downloaded.length > 1 && (
        <select value={video.id} onChange={(e) => (setChosen(e.target.value), go(0), setSuggestions(null))}>
          {downloaded.map((item) => (
            <option key={item.id} value={item.id}>
              {item.title}
            </option>
          ))}
        </select>
      )}

      <div className="monitor screen-frame">{frame && <img src={frame} alt={`Your stream at ${clockTime(shownAt)}`} />}</div>
      <input
        type="range"
        className="scrub"
        min={0}
        max={length}
        step={2}
        value={at}
        onChange={(e) => setAt(Number(e.target.value))}
        onPointerUp={() => setShownAt(at)}
        onKeyUp={() => setShownAt(at)}
      />
      <div className="actions">
        <button className="btn small" onClick={() => go(at - 60)}>
          −1 min
        </button>
        <button className="btn small" onClick={() => go(at - 10)}>
          −10 s
        </button>
        <span className="readout">
          {clockTime(at)} / {clockTime(length)}
        </span>
        <button className="btn small" onClick={() => go(at + 10)}>
          +10 s
        </button>
        <button className="btn small" onClick={() => go(at + 60)}>
          +1 min
        </button>
      </div>

      <div className="actions">
        <span className="hint">This is my</span>
        {KINDS.map(([kind, name]) => (
          <button key={kind} className="btn primary small" disabled={busy !== null} onClick={() => void mark(shownAt, kind)}>
            {name} screen
          </button>
        ))}
        {busy && <span className="hint">{busy}</span>}
      </div>

      <div className="actions">
        <button
          className="btn small"
          disabled={busy !== null}
          onClick={() => void slow("Looking through the stream…", async () => setSuggestions(await suggestScreens(token, video.id)))}
        >
          Find likely screens for me
        </button>
        {KINDS.map(([kind, name]) => (
          <label key={kind} className="btn small">
            Upload {name.toLowerCase()} art
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void slow("Learning that screen…", () => uploadScreen(token, file, kind));
              }}
            />
          </label>
        ))}
      </div>

      {suggestions && (
        <>
          <span className="hint">
            {suggestions.length ? "Still stretches in this stream. Pick out your screens:" : "Nothing stayed still for long. Scrub to a screen instead."}
          </span>
          <div className="screen-grid">
            {suggestions.map((s) => (
              <figure key={s.from}>
                <img src={`data:image/jpeg;base64,${s.picture}`} alt="" onClick={() => go((s.from + s.to) / 2)} />
                <figcaption>
                  {clockTime(s.from)} – {clockTime(s.to)}
                </figcaption>
                <select value="" onChange={(e) => void mark(Math.round((s.from + s.to) / 2), e.target.value as ScreenKind)}>
                  <option value="" disabled>
                    This is my…
                  </option>
                  {KINDS.map(([kind, name]) => (
                    <option key={kind} value={kind}>
                      {name} screen
                    </option>
                  ))}
                </select>
              </figure>
            ))}
          </div>
        </>
      )}

      {reruns.screens.length > 0 && (
        <>
          <span className="hint">Screens it knows</span>
          <div className="screen-grid">
            {reruns.screens.map((screen) => (
              <figure key={screen.id}>
                <img src={`data:image/jpeg;base64,${screen.picture}`} alt="" />
                <figcaption>{kindName(screen.kind)}</figcaption>
                <button className="btn small danger" onClick={() => run(() => screensPost(token, `/screens/${screen.id}/remove`))}>
                  Forget
                </button>
              </figure>
            ))}
          </div>
          <div className="stack tight">
            <span className="hint">
              {reruns.scanning
                ? "Scanning…"
                : skips.length
                  ? `The channel will skip ${clockTime(skips.reduce((sum, s) => sum + s.to - s.from, 0))} of this video:`
                  : "Nothing in this video matches yet."}
            </span>
            {skips.map((skip) => (
              <div key={skip.from} className="panel-row">
                <button className="btn small" onClick={() => go(skip.from)}>
                  {clockTime(skip.from)} – {clockTime(skip.to)}
                </button>
                <span className="card-body">{kindName(skip.kind)}</span>
                <button className="btn small" onClick={() => run(() => screensPost(token, `/items/${video.id}/keep`, { from: skip.from }))}>
                  Don't skip
                </button>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
