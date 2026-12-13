import { useState } from "react";
import { liveAction, saveSlot, slotAction, type Airing, type RerunStatus } from "./rerunsApi";

type Run = (action: () => Promise<unknown>) => Promise<void>;

/** The value a datetime-local input wants, in this PC's time. */
function inputTime(time: number): string {
  const date = new Date(time - new Date(time).getTimezoneOffset() * 60_000);
  return date.toISOString().slice(0, 16);
}

const clock = (time: number) => new Date(time).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const day = (time: number) => new Date(time).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" });

/** Going live always wins over reruns; these are the streamer's controls for it. */
export function LiveControls({ token, reruns, run }: { token: string; reruns: RerunStatus; run: Run }) {
  const hold = reruns.hold;
  return (
    <section className={`panel panel-row ${hold ? "live-panel" : ""}`}>
      <div className="card-body">
        <strong>
          {!hold ? "Doing a live show?" : hold.kind === "standby" ? `${hold.title} is due. Are you ready?` : `Live: ${hold.title}`}
        </strong>
        <span className="hint">
          {!hold
            ? "The rerun on air is split and finishes after your show. Switch scenes in OBS yourself."
            : hold.kind === "standby"
              ? "Reruns are held. They carry on by themselves if you don't confirm within 10 minutes."
              : "Switch OBS back to the channel scene, then go back to reruns."}
        </span>
      </div>
      {hold?.kind !== "live" && (
        <button className="btn primary" onClick={() => run(() => liveAction(token, "start"))}>
          {hold ? "I'm live" : "Start a live show"}
        </button>
      )}
      {hold && (
        <button className="btn" onClick={() => run(() => liveAction(token, "end"))}>
          {hold.kind === "live" ? "Back to reruns" : "Not today"}
        </button>
      )}
    </section>
  );
}

interface Draft {
  id: string | null;
  kind: "rerun" | "live";
  when: string;
  weekly: boolean;
  videoId: string;
  title: string;
  minutes: number;
}

const blank = (): Draft => ({
  id: null,
  kind: "rerun",
  when: inputTime(Date.now() + 3_600_000),
  weekly: false,
  videoId: "",
  title: "",
  minutes: 120,
});

export function Schedule({ token, reruns, run }: { token: string; reruns: RerunStatus; run: Run }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const change = (patch: Partial<Draft>) => setDraft((current) => current && { ...current, ...patch });

  const edit = (airing: Airing) =>
    setDraft({
      id: airing.slotId,
      kind: airing.kind,
      when: inputTime(airing.start),
      weekly: airing.weekly,
      videoId: airing.videoId ?? "",
      title: airing.kind === "live" ? airing.title : "",
      minutes: airing.minutes,
    });

  const save = () =>
    run(async () => {
      if (!draft) return;
      await saveSlot(token, draft.id, {
        kind: draft.kind,
        startsAt: new Date(draft.when).getTime(),
        weekly: draft.weekly,
        videoId: draft.kind === "rerun" ? draft.videoId : null,
        title: draft.kind === "live" ? draft.title : "",
        minutes: draft.minutes,
      });
      setDraft(null);
    });

  const days = new Map<string, Airing[]>();
  for (const airing of reruns.schedule) {
    const key = day(airing.start);
    days.set(key, [...(days.get(key) ?? []), airing]);
  }

  return (
    <section className="panel stack">
      <div className="panel-row">
        <h2>Schedule · next 7 days</h2>
        <button className="btn small push" onClick={() => setDraft(blank())}>
          Add a slot
        </button>
      </div>

      {draft && (
        <div className="slot-form">
          <select value={draft.kind} onChange={(e) => change({ kind: e.target.value as Draft["kind"] })}>
            <option value="rerun">Rerun</option>
            <option value="live">Live show</option>
          </select>
          <input type="datetime-local" value={draft.when} onChange={(e) => change({ when: e.target.value })} />
          {draft.kind === "rerun" ? (
            <select value={draft.videoId} onChange={(e) => change({ videoId: e.target.value })}>
              <option value="">Choose a video…</option>
              {reruns.items.filter((item) => item.file).map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
          ) : (
            <input value={draft.title} placeholder="Show name" onChange={(e) => change({ title: e.target.value })} />
          )}
          <label className="hint">
            <input type="number" min="1" max="1440" className="narrow-input" value={draft.minutes} onChange={(e) => change({ minutes: Number(e.target.value) })} />{" "}
            min
          </label>
          <label className="hint">
            <input type="checkbox" checked={draft.weekly} onChange={(e) => change({ weekly: e.target.checked })} /> Every week
          </label>
          <button className="btn primary small" onClick={save}>
            {draft.id ? "Save changes" : "Add"}
          </button>
          <button className="btn small" onClick={() => setDraft(null)}>
            Cancel
          </button>
        </div>
      )}

      {!days.size && <p className="hint">Nothing booked. The channel picks reruns itself until you book a slot.</p>}
      {[...days].map(([name, airings]) => (
        <div key={name} className="stack tight">
          <span className="readout">{name}</span>
          {airings.map((airing) => {
            const started = airing.start <= Date.now();
            return (
              <div key={`${airing.slotId}-${airing.start}`} className={`panel-row slot ${airing.kind}`}>
                <span className="readout">
                  {clock(airing.start)}–{clock(airing.end)}
                </span>
                <span className="card-body">
                  <span>
                    {airing.title}
                    {airing.weekly && <span className="hint"> · weekly</span>}
                  </span>
                </span>
                {started ? (
                  <span className="hint">on now</span>
                ) : (
                  <>
                    <button className="btn small" onClick={() => edit(airing)}>
                      Edit
                    </button>
                    {airing.weekly && (
                      <button className="btn small" onClick={() => run(() => slotAction(token, airing.slotId, "skip", airing.start))}>
                        Skip this one
                      </button>
                    )}
                    <button className="btn small danger" onClick={() => run(() => slotAction(token, airing.slotId, "remove"))}>
                      Remove
                    </button>
                  </>
                )}
              </div>
            );
          })}
        </div>
      ))}
      <p className="hint">Viewers see a notice on screen whenever the schedule changes.</p>
    </section>
  );
}
