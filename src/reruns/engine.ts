import { pickMany, systemClock, type PickerClock, type SmartPick } from "./picker.js";
import type { LibraryItem, RerunStore } from "./store.js";

/**
 * The rerun channel's brain. The player page OBS loads is only a display: it
 * polls snapshot(), obeys it, and posts events back. All failure policy lives
 * here so it can be tested without a browser: retries with backoff, stall
 * watchdog, resume after a restart. A video is only flagged when YouTube says it
 * can never play; anything else (such as the internet dropping overnight) just
 * skips it, so an outage can't empty the library.
 */
export type Phase = "idle" | "loading" | "playing" | "paused";

export interface PlayerSnapshot {
  seq: number;
  reload: number;
  videoId: string | null;
  startSeconds: number;
  paused: boolean;
  title: string;
  publishedText: string;
  overlayEveryMinutes: number;
  next: { id: string; title: string } | null;
}

export type PlayerEvent = "playing" | "progress" | "duration" | "ended" | "error";

export interface EngineOptions {
  clock?: PickerClock;
  maxRetries?: number;
  stallSeconds?: number;
}

/** Without a poll for this long, no player is on screen: don't burn videos or retries. */
const PLAYER_GONE_MS = 15_000;

/** YouTube error codes that will never succeed on a retry. */
const PERMANENT_ERRORS: Record<number, string> = {
  100: "video removed or private",
  101: "the owner doesn't allow embedding",
  150: "the owner doesn't allow embedding",
  153: "the owner doesn't allow embedding",
};

export function createEngine(store: RerunStore, options: EngineOptions = {}) {
  const clock = options.clock ?? systemClock;
  const maxRetries = options.maxRetries ?? 3;
  const stallMs = (options.stallSeconds ?? 25) * 1000;

  let seq = 0;
  let reload = 0;
  let current: LibraryItem | null = null;
  let phase: Phase = "idle";
  let position = 0;
  let startAt = 0;
  let attempts = 0;
  let lastProgress = 0;
  let retryAt: number | null = null;
  let lastPoll = -Infinity;
  /** The history entry for what's on now, until it has actually played. */
  let unplayed: object | null = null;
  let upcoming: SmartPick[] = [];

  const playable = (id: string) => store.get(id)?.status === "ok";
  const playerPresent = () => clock.now() - lastPoll <= PLAYER_GONE_MS;

  function begin(item: LibraryItem, from: number, record: boolean): void {
    current = item;
    startAt = position = from;
    attempts = reload = 0;
    phase = "loading";
    lastProgress = clock.now();
    retryAt = null;
    seq++;
    upcoming = upcoming.filter((pick) => pick.id !== item.id);
    unplayed = null;
    if (record) {
      const entry = { id: item.id, playedAt: clock.now() };
      store.data.history.push(entry);
      unplayed = entry;
    }
    store.data.currentId = item.id;
    store.data.resumeSeconds = from;
    store.save();
    console.log(`[oneencode] reruns: now playing ${item.id} "${item.title}"${from ? ` from ${from}s` : ""}`);
  }

  function stop(): void {
    current = null;
    phase = "idle";
    seq++;
  }

  function advance(): void {
    let next: LibraryItem | undefined;
    while (!next && store.data.queue.length) {
      const id = store.data.queue.shift()!;
      if (playable(id)) next = store.get(id);
    }
    if (!next) {
      const [first] = upNext(1);
      if (first) next = store.get(first.id);
    }
    // With a single playable video it repeats; with none the channel idles.
    next ??= store.data.items.find((item) => item.status === "ok");
    if (next) begin(next, 0, true);
    else stop();
  }

  /** Queued videos first, then smart picks that stay put until used or reshuffled. */
  function upNext(count: number): SmartPick[] {
    const queued = store.data.queue.filter(playable).map((id) => ({ id, reason: "queued by you" }));
    const busy = [...store.data.queue, ...(current ? [current.id] : [])];
    upcoming = upcoming.filter((pick) => playable(pick.id) && !busy.includes(pick.id));
    const need = count - queued.length - upcoming.length;
    if (need > 0) {
      const taken = [...busy, ...upcoming.map((pick) => pick.id)];
      upcoming.push(...pickMany(store.data.items, store.data.history, need, taken, clock));
    }
    return [...queued, ...upcoming].slice(0, count);
  }

  function retryOrSkip(why: string): void {
    if (!current) return;
    attempts++;
    if (attempts > maxRetries) {
      console.warn(`[oneencode] reruns: giving up on ${current.id} for now (${why})`);
      // It never made it on screen, so it shouldn't count as recently shown.
      store.data.history = store.data.history.filter((entry) => entry !== unplayed);
      advance();
      return;
    }
    retryAt = clock.now() + 3000 * 2 ** (attempts - 1);
    phase = "loading";
    console.warn(`[oneencode] reruns: ${why} on ${current.id}, retry ${attempts} of ${maxRetries}`);
  }

  /** Puts something on once a player is there to show it, resuming where a restart left off. */
  function wake(): void {
    if (current) return;
    const saved = store.data.currentId ? store.get(store.data.currentId) : undefined;
    if (saved && saved.status === "ok" && seq === 0) begin(saved, Math.max(0, store.data.resumeSeconds - 3), false);
    else if (store.data.items.some((item) => item.status === "ok")) advance();
  }

  return {
    snapshot(): PlayerSnapshot {
      lastPoll = clock.now();
      wake();
      const nextItem = current ? store.get(upNext(1)[0]?.id ?? "") : undefined;
      return {
        seq,
        reload,
        videoId: current?.id ?? null,
        startSeconds: startAt,
        paused: phase === "paused",
        title: current?.title ?? "",
        publishedText: current?.publishedText ?? "",
        overlayEveryMinutes: store.data.overlayEveryMinutes,
        next: nextItem ? { id: nextItem.id, title: nextItem.title } : null,
      };
    },

    event(eventSeq: number, type: PlayerEvent, value: number): void {
      // Events about a previous video are stale.
      if (!current || eventSeq !== seq) return;
      switch (type) {
        case "playing":
          lastProgress = clock.now();
          attempts = 0;
          unplayed = null;
          if (phase !== "paused") phase = "playing";
          break;
        case "progress":
          position = value;
          lastProgress = clock.now();
          if (phase === "loading") phase = "playing";
          if (position % 5 === 0) {
            store.data.resumeSeconds = position;
            store.save();
          }
          break;
        case "duration":
          if (value > 0 && current.durationSeconds !== value) {
            current.durationSeconds = value;
            store.save();
          }
          break;
        case "ended":
          advance();
          break;
        case "error": {
          const permanent = PERMANENT_ERRORS[value];
          if (permanent) {
            store.flag(current.id, permanent);
            advance();
          } else retryOrSkip(`player error ${value}`);
          break;
        }
      }
    },

    /** Call about once a second: drives retries and the stall watchdog. */
    tick(): void {
      if (!current || phase === "paused") return;
      const now = clock.now();
      if (!playerPresent()) {
        lastProgress = now;
        return;
      }
      if (retryAt !== null) {
        if (now < retryAt) return;
        retryAt = null;
        reload++;
        seq++;
        startAt = position;
        lastProgress = now;
        return;
      }
      // Loading gets longer: a cold start can be slow.
      if (now - lastProgress > stallMs + (phase === "loading" ? 15_000 : 0)) retryOrSkip("playback stalled");
    },

    skip: () => advance(),
    pause(): void {
      if (current) phase = "paused";
    },
    resume(): void {
      if (phase !== "paused") return;
      phase = "playing";
      lastProgress = clock.now();
    },
    playNow(id: string): boolean {
      const item = store.get(id);
      if (!item) return false;
      store.unflag(id);
      begin(item, 0, true);
      return true;
    },
    enqueue(id: string): void {
      if (!store.get(id) || store.data.queue.includes(id)) return;
      store.data.queue.push(id);
      store.save();
    },
    dequeue(id: string): void {
      store.data.queue = store.data.queue.filter((queued) => queued !== id);
      store.save();
    },
    reshuffle(): void {
      upcoming = [];
    },
    /** Drop a removed video if it is on air. */
    removed(id: string): void {
      if (current?.id === id) advance();
    },
    status() {
      return {
        phase,
        current: current?.id ?? null,
        position,
        playerConnected: playerPresent(),
        upNext: upNext(5),
      };
    },
  };
}

export type Engine = ReturnType<typeof createEngine>;
