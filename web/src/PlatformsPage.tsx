import { useCallback, useEffect, useState } from "react";
import { AddPlatform, ChangeKey } from "./AddPlatform";
import { deleteLeg, fetchConfig, updateLeg, type ConfigResponse, type LegConfigEntry } from "./configApi";
import { platformOfLeg } from "./platforms";

type PushLeg = Extract<LegConfigEntry, { type: "rtmp-push" }>;

export function Platforms({ token, armed }: { token: string; armed: boolean }) {
  const [config, setConfig] = useState<ConfigResponse | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setAdding(false);
    setEditing(null);
    try {
      setConfig(await fetchConfig(token));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [token]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const change = async (action: () => Promise<void>) => {
    try {
      await action();
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  if (!config) return <p className="hint">{error ?? "Loading…"}</p>;

  const platforms = config.legs.filter((l): l is PushLeg => l.type === "rtmp-push");

  const toggle = (leg: PushLeg) => {
    const { secretSet: _secretSet, ...body } = leg;
    return change(() => updateLeg(token, leg.id, { ...body, enabled: !leg.enabled }));
  };

  return (
    <div className="stack narrow">
      {error && <div className="alert">{error}</div>}
      {platforms.map((leg) => {
        const rendition = config.renditions.find((r) => r.id === leg.renditionId);
        const size = rendition && rendition.resolution !== "source" ? `${rendition.resolution.height}p${rendition.fps}` : "Source";
        return (
          <div key={leg.id} className="panel stack">
            <div className="panel-row">
              <div className="card-body">
                <strong>{platformOfLeg(leg.id)?.name ?? leg.id}</strong>
                <span className="readout">
                  {leg.id} · {size}
                  {rendition?.videoBitrateKbps ? ` · ${(rendition.videoBitrateKbps / 1000).toFixed(1)} Mbps` : ""}
                </span>
              </div>
              <button className="btn small" onClick={() => toggle(leg)}>
                {leg.enabled ? "Turn off" : "Turn on"}
              </button>
              <button className="btn small" onClick={() => setEditing(editing === leg.id ? null : leg.id)}>
                Change key
              </button>
              <button
                className="btn small danger"
                onClick={() => {
                  if (window.confirm(`Remove ${leg.id}? Its stream key is deleted from this PC.`)) {
                    void change(() => deleteLeg(token, leg.id));
                  }
                }}
              >
                Remove
              </button>
            </div>
            {editing === leg.id && <ChangeKey token={token} leg={leg} onDone={reload} />}
          </div>
        );
      })}

      {adding ? (
        <div className="panel stack">
          <h2>Add a platform</h2>
          <AddPlatform token={token} armed={armed} onDone={reload} onCancel={() => setAdding(false)} />
        </div>
      ) : (
        <button className="btn primary" onClick={() => setAdding(true)}>
          + Add a platform
        </button>
      )}
    </div>
  );
}
