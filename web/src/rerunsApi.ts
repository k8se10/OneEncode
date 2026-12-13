export interface RerunItem {
  id: string;
  title: string;
  durationSeconds: number;
  status: "ok" | "flagged";
  flagReason: string;
  file?: string;
  fileQuality?: string;
  genre?: string;
  label?: Label;
  upload?: boolean;
  benched?: boolean;
  skips?: Array<{ from: number; to: number; kind: ScreenKind }>;
}

export interface Airing {
  slotId: string;
  kind: "rerun" | "live";
  videoId: string | null;
  title: string;
  start: number;
  end: number;
  weekly: boolean;
  minutes: number;
}

export interface SlotDraft {
  kind: "rerun" | "live";
  startsAt: number;
  weekly: boolean;
  videoId: string | null;
  title: string;
  minutes: number;
}

export type Label = "repeat" | "music" | "none";
export type ScreenKind = "starting" | "brb" | "ending";
export interface Suggestion {
  from: number;
  to: number;
  picture: string;
}

export type StyleValue = string | number | boolean;

export interface StyleField {
  key: string;
  group: string;
  label: string;
  type: "select" | "range" | "colour" | "text" | "toggle";
  options?: Array<[string, string]>;
  min?: number;
  max?: number;
  step?: number;
}

export interface RerunStatus {
  onAir: boolean;
  leftOut: string[];
  openingSeconds: number;
  /** The stream ends itself once the queue runs out. */
  endWhenDone: boolean;
  switching: { id: string; at: number } | null;
  /** The size of each downloaded file. */
  fileBytes: Record<string, number>;
  /** Streams scheduled on YouTube that haven't been answered yet. */
  youtube: {
    checkedAt: number | null;
    error: string;
    suggestions: Array<{ videoId: string; title: string; startsAt: number; channel: string }>;
  };
  /** When the opening countdown ends, while it's running. */
  opening: number | null;
  screens: Array<{ id: string; kind: ScreenKind; picture: string }>;
  scanning: string | null;
  label: Label;
  look: { theme: string; overrides: Record<string, StyleValue> };
  lookOptions: {
    fields: StyleField[];
    current: Record<string, StyleValue>;
    themes: Array<{ key: string; name: string; kind: "colour" | "genre"; swatch: Record<string, StyleValue> }>;
  };
  detected: Record<string, string | null>;
  owners: Array<{ channelId: string; url: string; name: string }>;
  ownerCode: string | null;
  downloadFolder: string;
  quality: { height: number; fps: number };
  downloads: {
    job: { id: string; title: string; stage: "checking" | "downloading" | "converting"; percent: number; detail: string } | null;
    waiting: string[];
    failed: Record<string, string>;
  };
  terms: { version: number; accepted: boolean; title: string; points: string[]; agreement: string };
  phase: "idle" | "loading" | "playing" | "paused";
  current: string | null;
  position: number;
  playerConnected: boolean;
  upNext: Array<{ id: string; reason: string }>;
  queue: string[];
  items: RerunItem[];
  overlayEveryMinutes: number;
  channelName: string;
  channelBug: boolean;
  /** Version of the channel logo, or null without one. */
  logo: number | null;
  hold: { kind: "standby" | "live"; title: string } | null;
  schedule: Airing[];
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

export const fetchReruns = async (token: string, upNext: number): Promise<RerunStatus> => (await getFrom(token, `?upNext=${upNext}`)).json();

export const rerunAction = async (token: string, action: "skip" | "pause" | "resume" | "reshuffle"): Promise<void> => {
  await request(token, `/${action}`);
};

export const rerunItemAction = async (
  token: string,
  id: string,
  action: "play" | "queue" | "unqueue" | "unflag" | "bench" | "restore",
): Promise<void> => {
  await request(token, `/items/${encodeURIComponent(id)}/${action}`);
};

export const removeVideo = async (token: string, id: string, deleteFile: boolean): Promise<void> => {
  await request(token, `/items/${encodeURIComponent(id)}/remove`, { deleteFile });
};

export const addReruns = async (token: string, text: string): Promise<{ added: number; found: number }> =>
  (await request(token, "/add", { text })).json();

export const saveRerunSettings = async (
  token: string,
  settings: { endWhenDone?: boolean; overlayEveryMinutes?: number; channelName?: string; channelBug?: boolean; theme?: string; overrides?: Record<string, StyleValue>; label?: Label },
): Promise<void> => {
  await request(token, "/settings", settings);
};

export const saveSlot = async (token: string, id: string | null, slot: SlotDraft): Promise<void> => {
  await request(token, id ? `/slots/${encodeURIComponent(id)}` : "/slots", slot);
};

export const slotAction = async (token: string, id: string, action: "remove" | "skip", start?: number): Promise<void> => {
  await request(token, `/slots/${encodeURIComponent(id)}/${action}`, { start });
};

export const liveAction = async (token: string, action: "start" | "end"): Promise<void> => {
  await request(token, `/live/${action}`);
};

export const acceptTerms = async (token: string, version: number): Promise<void> => {
  await request(token, "/accept", { version });
};

export const downloadsPost = async (token: string, path: string, body?: unknown): Promise<{ added?: number }> =>
  (await request(token, path, body ?? {})).json();

export const setLabel = async (token: string, id: string, label: string): Promise<void> => {
  await request(token, `/items/${encodeURIComponent(id)}/label`, { label });
};

export const setGenre = async (token: string, id: string, genre: string): Promise<void> => {
  await request(token, `/items/${encodeURIComponent(id)}/genre`, { genre });
};

export const screensPost = async (token: string, path: string, body?: unknown): Promise<void> => {
  await request(token, path, body ?? {});
};

async function getFrom(token: string, path: string): Promise<Response> {
  const res = await fetch(`/api/reruns${path}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `request failed: ${res.status}`);
  return res;
}

export const fetchFrame = async (token: string, id: string, at: number): Promise<Blob> =>
  (await getFrom(token, `/items/${encodeURIComponent(id)}/frame?at=${at}`)).blob();

export const suggestScreens = async (token: string, id: string): Promise<Suggestion[]> =>
  ((await (await getFrom(token, `/items/${encodeURIComponent(id)}/suggestions`)).json()) as { suggestions: Suggestion[] }).suggestions;

export async function uploadScreen(token: string, file: File, kind: ScreenKind): Promise<void> {
  const res = await fetch(`/api/reruns/screens/upload?kind=${kind}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": file.type || "image/png" },
    body: file,
  });
  if (!res.ok) throw new Error("That picture couldn't be used. Try a PNG or JPG under 8 MB.");
}

export interface Prepared {
  skips: Array<{ from: number; to: number; kind: ScreenKind }>;
  screens: number;
}

export const prepareVideo = async (token: string, id: string): Promise<Prepared> =>
  (await request(token, `/items/${encodeURIComponent(id)}/prepare`, {})).json();

export const switchTo = async (token: string, id: string, seconds: number): Promise<void> => {
  await request(token, `/items/${encodeURIComponent(id)}/switch`, { seconds });
};

export const cancelSwitch = async (token: string): Promise<void> => {
  await request(token, "/switch/cancel", {});
};

export const channelAir = async (token: string, action: "start" | "stop", openingSeconds?: number): Promise<void> => {
  await request(token, `/air/${action}`, { openingSeconds });
};

export const upcomingPost = async (token: string, path: string): Promise<void> => {
  await request(token, path, {});
};

export const seekChannel = async (token: string, to: number): Promise<void> => {
  await request(token, "/seek", { to });
};

export const skipOpening = async (token: string): Promise<void> => {
  await request(token, "/air/now", {});
};

export const setLeftOut = async (token: string, leftOut: string[]): Promise<void> => {
  await request(token, "/rotation", { leftOut });
};

export const removeLogo = async (token: string): Promise<void> => {
  await request(token, "/logo/remove");
};

export async function uploadLogo(token: string, file: File): Promise<void> {
  const res = await fetch("/api/reruns/logo", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": file.type || "application/octet-stream" },
    body: file,
  });
  if (!res.ok) {
    const failure = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(failure.error ?? "Use a PNG, JPG, WebP or GIF image under 4 MB.");
  }
}
