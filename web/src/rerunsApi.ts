export interface RerunItem {
  id: string;
  title: string;
  durationSeconds: number;
  status: "ok" | "flagged";
  flagReason: string;
}

export interface RerunStatus {
  phase: "idle" | "loading" | "playing" | "paused";
  current: string | null;
  position: number;
  playerConnected: boolean;
  upNext: Array<{ id: string; reason: string }>;
  queue: string[];
  items: RerunItem[];
  overlayEveryMinutes: number;
}

async function request(token: string, path: string, body?: unknown): Promise<Response> {
  const res = await fetch(`/api/reruns${path}`, {
    method: path ? "POST" : "GET",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const failure = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(failure.error ?? `request failed: ${res.status}`);
  }
  return res;
}

export const fetchReruns = async (token: string): Promise<RerunStatus> => (await request(token, "")).json();

export const rerunAction = async (token: string, action: "skip" | "pause" | "resume" | "reshuffle"): Promise<void> => {
  await request(token, `/${action}`);
};

export const rerunItemAction = async (
  token: string,
  id: string,
  action: "play" | "queue" | "unqueue" | "unflag" | "remove",
): Promise<void> => {
  await request(token, `/items/${encodeURIComponent(id)}/${action}`);
};

export const addReruns = async (token: string, text: string): Promise<{ added: number; found: number }> =>
  (await request(token, "/add", { text })).json();

export const saveRerunSettings = async (token: string, overlayEveryMinutes: number): Promise<void> => {
  await request(token, "/settings", { overlayEveryMinutes });
};
