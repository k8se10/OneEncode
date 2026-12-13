import { useCallback, useEffect, useState } from "react";
import { AuthError, fetchStatus, openLiveSocket, type LegStats, type StatusResponse } from "./api";

/** Live dashboard state: polled, with per-leg stats pushed over the socket in between. */
export function useStatus(token: string, onAuthLost: () => void) {
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setStatus(await fetchStatus(token));
      setError(null);
    } catch (err) {
      if (err instanceof AuthError) onAuthLost();
      else setError("Can't reach OneEncode — is it still running?");
    }
  }, [token, onAuthLost]);

  useEffect(() => {
    void refresh();
    const poll = setInterval(refresh, 2000);
    const ws = openLiveSocket(token, (legId: string, stats: LegStats) => {
      setStatus(
        (prev) =>
          prev && {
            ...prev,
            legs: prev.legs.map((leg) => (leg.id === legId && leg.state === "running" ? { ...leg, stats } : leg)),
          },
      );
    });
    return () => {
      clearInterval(poll);
      ws.close();
    };
  }, [token, refresh]);

  return { status, error, refresh };
}
