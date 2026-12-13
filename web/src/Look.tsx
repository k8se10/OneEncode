import { useState } from "react";
import { removeLogo, saveRerunSettings, uploadLogo, type RerunStatus } from "./rerunsApi";

type Run = (action: () => Promise<unknown>) => Promise<void>;

/** Swatches matching the themes in web/public/player-look.js. */
const THEMES: Array<[string, string, string]> = [
  ["auto", "From logo", "conic-gradient(#ff2e88, #ffd23f, #00ff87, #19e3ff, #7c3aed, #ff2e88)"],
  ["violet", "Violet", "linear-gradient(135deg, #7c3aed, #ff2e88)"],
  ["matchday", "Matchday", "linear-gradient(135deg, #3d0a52 40%, #00ff87)"],
  ["sunset", "Sunset", "linear-gradient(135deg, #ff2e63, #ffd23f)"],
  ["ice", "Ice", "linear-gradient(135deg, #1f7aff, #8ff4ff)"],
  ["mono", "Mono", "linear-gradient(135deg, #23262d, #f4f5f7)"],
];

const TRANSITIONS: Array<[string, string]> = [
  ["shuffle", "Mix it up"],
  ["slats", "Slats"],
  ["blades", "Blades"],
  ["iris", "Iris"],
  ["tiles", "Tiles"],
];

const origin = () => `http://localhost:${location.port || "4771"}`;

/** The channel's name, logo, colours and transitions, with a preview of the real graphics. */
export function Look({ token, reruns, run }: { token: string; reruns: RerunStatus; run: Run }) {
  const [preview, setPreview] = useState(0);
  const { look } = reruns;
  /** Saving restarts the preview so it shows the new choice. */
  const save = (settings: Parameters<typeof saveRerunSettings>[1]) =>
    run(async () => {
      await saveRerunSettings(token, settings);
      setPreview((n) => (n ? n + 1 : n));
    });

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

      <div className="choice-row">
        {THEMES.map(([key, label, swatch]) => (
          <button key={key} className={`choice swatch ${look.theme === key ? "selected" : ""}`} onClick={() => save({ theme: key })}>
            <span style={{ background: swatch }} />
            {label}
          </button>
        ))}
      </div>

      <div className="choice-row">
        {TRANSITIONS.map(([key, label]) => (
          <button key={key} className={`choice compact ${look.transition === key ? "selected" : ""}`} onClick={() => save({ transition: key })}>
            {label}
          </button>
        ))}
      </div>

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
              if (file) void run(() => uploadLogo(token, file)).then(() => setPreview((n) => (n ? n + 1 : n)));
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
        <input type="checkbox" checked={reruns.channelBug} onChange={(e) => save({ channelBug: e.target.checked })} /> Keep the logo in the top
        corner
      </label>
    </section>
  );
}
