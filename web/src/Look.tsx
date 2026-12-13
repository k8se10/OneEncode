import { useEffect, useState } from "react";
import { removeLogo, saveRerunSettings, uploadLogo, type RerunStatus, type StyleField, type StyleValue } from "./rerunsApi";

type Run = (action: () => Promise<unknown>) => Promise<void>;

const origin = () => `http://localhost:${location.port || "4771"}`;

/** A text or colour box that saves when you're done with it, not on every keystroke. */
function Draft({ type, value, onSave }: { type: "text" | "color"; value: string; onSave: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return <input type={type} value={draft} maxLength={40} onChange={(e) => setDraft(e.target.value)} onBlur={() => draft !== value && onSave(draft)} />;
}

function Control({ field, value, onSave }: { field: StyleField; value: StyleValue; onSave: (value: StyleValue) => void }) {
  const [sliding, setSliding] = useState<number | null>(null);
  switch (field.type) {
    case "select":
      return (
        <select value={String(value)} onChange={(e) => onSave(e.target.value)}>
          {field.options!.map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      );
    case "range": {
      const commit = () => {
        if (sliding !== null) onSave(sliding);
        setSliding(null);
      };
      return (
        <span className="slider">
          <input type="range" min={field.min} max={field.max} step={field.step} value={sliding ?? Number(value)} onChange={(e) => setSliding(Number(e.target.value))} onPointerUp={commit} onKeyUp={commit} onBlur={commit} />
          <span className="readout">{sliding ?? Number(value)}</span>
        </span>
      );
    }
    case "toggle":
      return <input type="checkbox" checked={!!value} onChange={(e) => onSave(e.target.checked)} />;
    case "colour":
      return <Draft type="color" value={String(value)} onSave={onSave} />;
    default:
      return <Draft type="text" value={String(value)} onSave={onSave} />;
  }
}

/** The channel's name, logo and theme, every setting of the theme, and a preview of the real graphics. */
export function Look({ token, reruns, run }: { token: string; reruns: RerunStatus; run: Run }) {
  const [preview, setPreview] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const { look, lookOptions } = reruns;
  const restart = () => setPreview((n) => (n ? n + 1 : n));
  /** Saving restarts the preview so it shows the new choice. */
  const save = (settings: Parameters<typeof saveRerunSettings>[1]) =>
    run(async () => {
      await saveRerunSettings(token, settings);
      restart();
    });
  const change = (key: string, value: StyleValue) => save({ overrides: { ...look.overrides, [key]: value } });
  const reset = (key: string) => {
    const rest = { ...look.overrides };
    delete rest[key];
    void save({ overrides: rest });
  };

  const groups = [...new Set(lookOptions.fields.map((field) => field.group))];
  const changed = Object.keys(look.overrides).length;
  const swatch = (style: Record<string, StyleValue>) => `linear-gradient(135deg, ${style.deep2} 35%, ${style.primary} 60%, ${style.accent})`;
  const card = (key: string, name: string, background: string) => (
    <button key={key} className={`choice swatch ${look.theme === key ? "selected" : ""}`} onClick={() => save({ theme: key })}>
      <span style={{ background }} />
      {name}
    </button>
  );

  return (
    <section className="panel stack">
      <div className="panel-row">
        <h2>On-screen look</h2>
        <button className="btn small push" onClick={() => setPreview(preview ? 0 : 1)}>
          {preview ? "Close preview" : "Preview"}
        </button>
      </div>

      {preview > 0 && (
        <div className="monitor preview">
          <iframe key={preview} title="Preview of the channel graphics" src={`${origin()}/player?demo=1`} />
        </div>
      )}

      <span className="hint">Automatic</span>
      <div className="choice-row">
        {card("genre", "Match each video", "conic-gradient(#8b0000, #3457ff, #00ff87, #ffe600, #ff00a0, #8b0000)")}
        {card("auto", "From your logo", "linear-gradient(135deg, #7c3aed, #ff2e88)")}
      </div>
      <span className="hint">Colour themes</span>
      <div className="choice-row">{lookOptions.themes.filter((t) => t.kind === "colour").map((t) => card(t.key, t.name, swatch(t.swatch)))}</div>
      <span className="hint">Genre themes</span>
      <div className="choice-row">{lookOptions.themes.filter((t) => t.kind === "genre").map((t) => card(t.key, t.name, swatch(t.swatch)))}</div>

      <div className="panel-row">
        <span className="hint">Fine-tune anything. {changed ? `${changed} changed from the theme.` : "Your changes apply on top of the theme."}</span>
        {changed > 0 && (
          <button className="btn small push" onClick={() => save({ overrides: {} })}>
            Reset all
          </button>
        )}
      </div>
      <div className="choice-row">
        {groups.map((group) => (
          <button key={group} className={`choice compact ${open === group ? "selected" : ""}`} onClick={() => setOpen(open === group ? null : group)}>
            {group}
          </button>
        ))}
      </div>
      {open && (
        <div className="tune">
          {lookOptions.fields
            .filter((field) => field.group === open)
            .map((field) => (
              <label key={field.key} className={field.key in look.overrides ? "own" : ""}>
                <span>{field.label}</span>
                <Control field={field} value={lookOptions.current[field.key]} onSave={(value) => change(field.key, value)} />
                {field.key in look.overrides && (
                  <button type="button" className="btn small" onClick={() => reset(field.key)}>
                    Reset
                  </button>
                )}
              </label>
            ))}
        </div>
      )}

      <label className="panel-row hint">
        Channel name
        <input maxLength={40} defaultValue={reruns.channelName} onBlur={(e) => save({ channelName: e.target.value })} />
      </label>

      <div className="panel-row">
        {reruns.logo ? (
          <img className="logo-preview" src={`${origin()}/player-api/logo?v=${reruns.logo}`} alt="Channel logo" />
        ) : (
          <span className="hint">No logo yet. A PNG with a transparent background looks best.</span>
        )}
        <label className="btn small">
          {reruns.logo ? "Change logo" : "Choose logo"}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void run(() => uploadLogo(token, file)).then(restart);
            }}
          />
        </label>
        {reruns.logo && (
          <button className="btn small" onClick={() => run(() => removeLogo(token))}>
            Remove
          </button>
        )}
      </div>

      <label className="hint">
        <input type="checkbox" checked={reruns.channelBug} onChange={(e) => save({ channelBug: e.target.checked })} /> Keep the logo on screen in a
        corner
      </label>
    </section>
  );
}
