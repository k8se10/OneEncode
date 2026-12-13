import { useState } from "react";
import { restartEncode, restartLeg, stopEncode, stopLeg, type LegStats, type StatusResponse } from "./api";
import { ConfigManager } from "./ConfigManager";

function StatsCell({ stats }: { stats: LegStats | null }) {
  if (!stats) return <span className="muted">—</span>;
  const dropWarn = stats.dropFrames > 0 || stats.dupFrames > 0;
  return (
    <span className={`readout ${dropWarn ? "stats-warn" : ""}`}>
      {stats.fps.toFixed(0)}fps · {(stats.bitrateKbps / 1000).toFixed(1)}Mbps · drop={stats.dropFrames} dup=
      {stats.dupFrames} · {stats.speed.toFixed(2)}x
    </span>
  );
}

/** Advanced view: the pipeline as it really is, with every control and the raw config editor. */
export function Pipeline({ token, status, refresh }: { token: string; status: StatusResponse; refresh: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      await refresh();
    }
  };

  return (
    <div className="stack">
      {error && <div className="alert">{error}</div>}
      <section className="panel stack">
        <div className="panel-row">
          <h2>Encode pipeline</h2>
          <span className={`badge badge-${status.encode.state}`}>{status.encode.state}</span>
          <span className="muted">Decode and every rendition share one process.</span>
          <div className="controls">
            <button disabled={busy} onClick={() => run(() => stopEncode(token))}>
              Stop
            </button>
            <button disabled={busy} onClick={() => run(() => restartEncode(token))}>
              Restart
            </button>
          </div>
        </div>
        <table className="legs-table">
          <thead>
            <tr>
              <th>Leg</th>
              <th>Rendition</th>
              <th>Type</th>
              <th>State</th>
              <th>Stats</th>
              <th>Controls</th>
            </tr>
          </thead>
          <tbody>
            {status.legs.map((leg) => (
              <tr key={leg.id}>
                <td>{leg.id}</td>
                <td>{leg.renditionId}</td>
                <td>{leg.type}</td>
                <td>
                  <span className={`badge badge-${leg.state}`}>{leg.state}</span>
                </td>
                <td>
                  <StatsCell stats={leg.stats} />
                </td>
                <td>
                  <div className="controls">
                    <button disabled={busy} onClick={() => run(() => stopLeg(token, leg.id))}>
                      Stop
                    </button>
                    <button
                      disabled={busy || (leg.type === "rtmp-push" && !status.broadcastArmed)}
                      title={leg.type === "rtmp-push" && !status.broadcastArmed ? "Go live first" : undefined}
                      onClick={() => run(() => restartLeg(token, leg.id))}
                    >
                      Restart
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <ConfigManager token={token} onConfigChanged={() => void refresh()} />
    </div>
  );
}
