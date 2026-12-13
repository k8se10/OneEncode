import { useEffect, useState } from "react";
import {
  createLeg,
  createRendition,
  fetchConfig,
  updateLeg,
  type ConfigResponse,
  type LegConfigEntry,
} from "./configApi";
import {
  PLATFORMS,
  QUALITY_LABELS,
  findRendition,
  joinStreamUrl,
  qualitySpec,
  recommendQuality,
  renditionBody,
  uniqueLegId,
  type Platform,
  type Quality,
} from "./platforms";

const UPLOAD_KEY = "oneencode-upload-mbps";

/** What's already going up: every live destination uploads its own copy. */
function usedUploadKbps(config: ConfigResponse): number {
  return config.legs
    .filter((leg) => leg.type === "rtmp-push" && leg.enabled)
    .reduce((total, leg) => {
      const r = config.renditions.find((x) => x.id === leg.renditionId);
      return total + (r?.videoBitrateKbps ?? 0) + (r?.audioBitrateKbps ?? 0);
    }, 0);
}

export function AddPlatform({
  token,
  armed,
  onDone,
  onCancel,
}: {
  token: string;
  armed: boolean;
  onDone: () => void;
  onCancel?: () => void;
}) {
  const [config, setConfig] = useState<ConfigResponse | null>(null);
  const [platform, setPlatform] = useState<Platform | null>(null);
  const [server, setServer] = useState("");
  const [streamKey, setStreamKey] = useState("");
  const [upload, setUpload] = useState(() => localStorage.getItem(UPLOAD_KEY) ?? "");
  const [chosen, setChosen] = useState<Quality | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetchConfig(token)
      .then(setConfig)
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, [token]);

  const uploadMbps = Number(upload);
  const recommended =
    platform && config && uploadMbps > 0 ? recommendQuality(platform, uploadMbps, usedUploadKbps(config)) : null;
  const quality: Quality = chosen ?? recommended ?? "balanced";

  const pick = (next: Platform) => {
    setPlatform(next);
    setServer(next.server);
    setChosen(null);
    setError(null);
  };

  const save = async () => {
    if (!platform || !config) return;
    setSaving(true);
    setError(null);
    try {
      if (!/^rtmps?:\/\/[^\s/]+/i.test(server.trim())) {
        throw new Error("The server address should start with rtmp:// or rtmps://");
      }
      const spec = qualitySpec(platform, quality);
      let rendition = findRendition(config.renditions, spec, platform.audioBitrateKbps);
      if (!rendition) {
        rendition = renditionBody(spec, platform.audioBitrateKbps);
        await createRendition(token, rendition);
      }
      await createLeg(token, {
        id: uniqueLegId(
          platform.key,
          config.legs.map((l) => l.id),
        ),
        type: "rtmp-push",
        renditionId: rendition.id,
        enabled: true,
        secretValue: joinStreamUrl(server, streamKey),
      });
      localStorage.setItem(UPLOAD_KEY, upload);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="stack">
      <div className="choice-row">
        {PLATFORMS.map((p) => (
          <button key={p.key} className={`choice ${platform?.key === p.key ? "selected" : ""}`} onClick={() => pick(p)}>
            {p.name}
          </button>
        ))}
      </div>

      {platform && (
        <>
          {!platform.server && (
            <label className="field">
              Server address
              <input value={server} onChange={(e) => setServer(e.target.value)} placeholder="rtmps://…" />
            </label>
          )}
          <label className="field">
            Stream key
            <input
              type="password"
              autoComplete="new-password"
              value={streamKey}
              onChange={(e) => setStreamKey(e.target.value)}
            />
            <span className="hint">{platform.keyHelp}. Stored only on this PC.</span>
          </label>
          <label className="field">
            Your upload speed (Mbps)
            <input type="number" min="1" value={upload} onChange={(e) => setUpload(e.target.value)} placeholder="e.g. 20" />
            <span className="hint">From any speed test. Used to recommend a quality.</span>
          </label>
          <div className="choice-row">
            {(Object.keys(QUALITY_LABELS) as Quality[]).map((q) => {
              const spec = qualitySpec(platform, q);
              return (
                <button key={q} className={`choice ${quality === q ? "selected" : ""}`} onClick={() => setChosen(q)}>
                  <strong>{QUALITY_LABELS[q]}</strong>
                  <span className="readout">
                    {spec.height}p{spec.fps} · {(spec.videoBitrateKbps / 1000).toFixed(1)} Mbps
                  </span>
                  {recommended === q && <span className="tag">Recommended</span>}
                </button>
              );
            })}
          </div>
          {armed && <p className="hint warn">A quality you aren't using yet briefly interrupts streams that are already live.</p>}
        </>
      )}

      {error && <p className="error">{error}</p>}
      <div className="actions">
        <button className="btn primary" disabled={!platform || !streamKey.trim() || !server.trim() || saving} onClick={save}>
          {saving ? "Saving…" : "Add platform"}
        </button>
        {onCancel && (
          <button className="btn" onClick={onCancel} disabled={saving}>
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}

/** Replaces the stream key of an existing platform; everything else stays. */
export function ChangeKey({
  token,
  leg,
  onDone,
}: {
  token: string;
  leg: Extract<LegConfigEntry, { type: "rtmp-push" }>;
  onDone: () => void;
}) {
  const platform = PLATFORMS.find((p) => leg.id.startsWith(p.key));
  const [server, setServer] = useState(platform?.server ?? "");
  const [streamKey, setStreamKey] = useState("");
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    try {
      const { secretSet: _secretSet, ...body } = leg;
      await updateLeg(token, leg.id, { ...body, secretValue: joinStreamUrl(server, streamKey) });
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="stack">
      <label className="field">
        Server address
        <input value={server} onChange={(e) => setServer(e.target.value)} placeholder="rtmp://…" />
      </label>
      <label className="field">
        New stream key
        <input type="password" autoComplete="new-password" value={streamKey} onChange={(e) => setStreamKey(e.target.value)} />
      </label>
      {error && <p className="error">{error}</p>}
      <div className="actions">
        <button className="btn primary" disabled={!server.trim() || !streamKey.trim()} onClick={save}>
          Save key
        </button>
        <button className="btn" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}
