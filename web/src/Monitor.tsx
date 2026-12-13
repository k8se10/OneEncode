import { useEffect, useRef, useState } from "react";
import { rerunAction, seekChannel, skipOpening, type RerunStatus, type ScreenKind } from "./rerunsApi";
import { clockTime } from "./Screens";

type Run = (action: () => Promise<unknown>) => Promise<void>;

/** What the player inside the monitor says about itself. */
interface Report {
  videoId: string | null;
  title: string;
  time: number;
  duration: number;
  paused: boolean;
  sound: boolean;
  skips: Array<{ from: number; to: number; kind: ScreenKind }>;
}

/** "localhost" so it is the same address OBS is given. */
export const playerUrl = () => `http://localhost:${location.port || "4771"}/player`;

/**
 * The one screen for the channel. On air it shows what viewers get, and its controls move the
 * channel itself. Looking at anything else, the controls only move the monitor.
 *
 * `look` is null to follow the channel, "" to watch what would play, or a video's id.
 */
export function Monitor({
  token,
  reruns,
  run,
  look,
  setLook,
  onPutOn,
}: {
  token: string;
  reruns: RerunStatus;
  run: Run;
  look: string | null;
  setLook: (look: string | null) => void;
  onPutOn: (id: string) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [hidden, setHidden] = useState(() => localStorage.getItem("monitor-hidden") === "1");
  const [sound, setSound] = useState(false);
  /** Where the slider is held while it's being dragged. */
  const [dragged, setDragged] = useState<number | null>(null);
  /** A jump just sent to the channel, shown until the server catches up. */
  const [sent, setSent] = useState<{ id: string; to: number; at: number } | null>(null);

  // Going on or off air puts the monitor back on the channel.
  const wasOnAir = useRef(reruns.onAir);
  useEffect(() => {
    if (wasOnAir.current !== reruns.onAir) setLook(null);
    wasOnAir.current = reruns.onAir;
  }, [reruns.onAir, setLook]);

  const channel = reruns.onAir && look === null;
  const showing = (channel && !hidden) || look !== null;
  const src = `${playerUrl()}?preview=1${look ? `&video=${encodeURIComponent(look)}` : ""}`;
  const send = (message: object) => frame.current?.contentWindow?.postMessage(message, new URL(playerUrl()).origin);

  useEffect(() => {
    setReport(null);
    setDragged(null);
  }, [src, showing]);
  useEffect(() => {
    const listen = (event: MessageEvent) => {
      if (event.origin !== new URL(playerUrl()).origin || event.source !== frame.current?.contentWindow) return;
      if (event.data?.from !== "monitor") return;
      setReport(event.data as Report);
      setSound((event.data as Report).sound);
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, []);

  const current = reruns.items.find((item) => item.id === reruns.current);
  const watched = report?.videoId ? reruns.items.find((item) => item.id === report.videoId) : undefined;
  const item = channel ? current : watched;
  const duration = channel ? (current?.durationSeconds || report?.duration || 0) : (report?.duration ?? 0);
  const jumped = sent && sent.id === reruns.current && Date.now() - sent.at < 3000 ? sent.to : null;
  const time = dragged ?? (channel ? (jumped ?? reruns.position) : (report?.time ?? 0));
  const paused = channel ? reruns.phase === "paused" : !!report?.paused;
  /** A live show or the opening countdown has the screen, so there's nothing to move through. */
  const held = channel && (!!reruns.hold || !!reruns.opening);
  const usable = !held && !!item && (channel || showing);
  const skips = item?.skips ?? [];

  const seek = (to: number) => {
    const target = Math.max(0, duration ? Math.min(to, duration - 2) : to);
    setDragged(null);
    if (!channel) return send({ cmd: "seek", to: target });
    setSent({ id: reruns.current!, to: target, at: Date.now() });
    void run(() => seekChannel(token, target));
  };
  const playPause = () => {
    if (!channel) return send({ cmd: paused ? "play" : "pause" });
    void run(() => rerunAction(token, paused ? "resume" : "pause"));
  };
  const next = () => (channel ? void run(() => rerunAction(token, "skip")) : send({ cmd: "next" }));
  const commit = () => dragged !== null && seek(dragged);
  const hide = (value: boolean) => {
    localStorage.setItem("monitor-hidden", value ? "1" : "0");
    setHidden(value);
  };

  return (
    <section className="panel stack" id="monitor">
      <div className="panel-row">
        <h2>{channel ? "On the channel" : look === null ? "Monitor" : "Just looking"}</h2>
        <span className="hint">
          {channel
            ? reruns.playerConnected
              ? "This is what viewers see. The controls change it for them too."
              : "OBS isn't showing the channel yet. Add the Browser source below."
            : look !== null
              ? "Only this monitor. OBS is not affected."
              : "Off air. Nothing is playing."}
        </span>
        {look !== null && (
          <button className="btn small push" onClick={() => setLook(null)}>
            {reruns.onAir ? "Back to the channel" : "Close"}
          </button>
        )}
        {channel && (
          <button className="btn small push" onClick={() => hide(!hidden)}>
            {hidden ? "Show picture" : "Hide picture"}
          </button>
        )}
      </div>

      {showing ? (
        <div className="monitor monitor-main">
          <iframe key={src} ref={frame} title="Channel monitor" allow="autoplay" src={src} onLoad={() => send({ cmd: "hello" })} />
        </div>
      ) : (
        !reruns.onAir && (
          <div className="monitor monitor-main monitor-idle">
            <button className="btn" disabled={!reruns.items.some((entry) => entry.file)} onClick={() => setLook("")}>
              Watch what would play
            </button>
          </div>
        )
      )}

      {channel && reruns.opening && (
        <div className="panel-row">
          <span className="hint">The opening countdown is running.</span>
          <button className="btn small" onClick={() => run(() => skipOpening(token))}>
            Start now
          </button>
        </div>
      )}
      {channel && reruns.hold && <span className="hint">A live show has the channel. The rerun carries on afterwards, from just before it was cut.</span>}

      {(channel || look !== null) && (
        <>
          <div className="scrub">
            <div className="scrub-track">
              {duration > 0 &&
                skips.map((skip) => (
                  <span
                    key={skip.from}
                    className="scrub-skip"
                    title="Skipped: waiting screen"
                    style={{ left: `${(skip.from / duration) * 100}%`, width: `${(Math.min(skip.to, duration) - skip.from) / duration * 100}%` }}
                  />
                ))}
              <input
                type="range"
                aria-label="Position in the video"
                min="0"
                max={Math.max(1, Math.floor(duration))}
                value={Math.floor(time)}
                disabled={!usable || !duration}
                onChange={(e) => setDragged(Number(e.target.value))}
                onPointerUp={commit}
                onKeyUp={commit}
              />
            </div>
            <span className="readout">
              {clockTime(time)}
              {duration ? ` / ${clockTime(duration)}` : ""}
            </span>
          </div>
          <div className="panel-row">
            <button className="btn small" disabled={!usable} onClick={() => seek(0)}>
              From the start
            </button>
            {[-60, -10].map((step) => (
              <button key={step} className="btn small" disabled={!usable} onClick={() => seek(time + step)}>
                −{-step}s
              </button>
            ))}
            <button className="btn small primary" disabled={!usable} onClick={playPause}>
              {paused ? "Play" : "Pause"}
            </button>
            {[10, 60].map((step) => (
              <button key={step} className="btn small" disabled={!usable} onClick={() => seek(time + step)}>
                +{step}s
              </button>
            ))}
            <button className="btn small" disabled={!usable} onClick={next}>
              Next video
            </button>
            {showing && (
              <button className="btn small push" onClick={() => send({ cmd: "sound", on: !sound })}>
                {sound ? "Mute monitor" : "Hear monitor"}
              </button>
            )}
          </div>
          <div className="panel-row">
            <span className="card-body">{item?.title ?? (channel ? "Nothing on." : "")}</span>
            {!channel && item && item.id !== reruns.current && (
              <button className="btn small" onClick={() => onPutOn(item.id)}>
                Put this on
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
