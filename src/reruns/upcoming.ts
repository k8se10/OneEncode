import type { Engine } from "./engine.js";
import type { RerunStore } from "./store.js";

/**
 * Streams the streamer has scheduled on YouTube, read from their channel's
 * public Live tab (no sign-in). They are only ever offered: a scheduled stream
 * may just as well be the rerun broadcast itself, so nothing enters the
 * schedule until the streamer says it is a live show.
 */
export interface Upcoming {
  videoId: string;
  title: string;
  startsAt: number;
  channel: string;
}

export type FetchPage = (url: string) => Promise<string>;

/** A live show's length is unknown ahead of time. */
const LIVE_MINUTES = 120;
/** A stream this far past its time without starting was abandoned. */
const STALE_MS = 10 * 60_000;
const MAX_IGNORED = 200;

export const fetchPage: FetchPage = async (url) => {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(20_000),
    headers: {
      "Accept-Language": "en",
      // Skips the cookie notice shown to visitors in the UK and EU, declining the optional ones.
      Cookie: "SOCS=CAI",
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36",
    },
  });
  if (!res.ok) throw new Error(`YouTube answered ${res.status}`);
  return res.text();
};

type Node = Record<string, any>;

/** The videos on a Live tab that are marked as not started yet. */
export function parseLiveTab(html: string): Array<{ videoId: string; title: string }> {
  const json = /var ytInitialData\s*=\s*(\{.*?\});<\/script>/s.exec(html)?.[1];
  if (!json) throw new Error("YouTube's page wasn't in the expected form");
  const found: Array<{ videoId: string; title: string }> = [];
  (function walk(node: unknown): void {
    if (!node || typeof node !== "object") return;
    const tile = (node as Node).lockupViewModel as Node | undefined;
    if (tile && typeof tile.contentId === "string" && /"text":"Upcoming"|Scheduled for /.test(JSON.stringify(tile))) {
      found.push({ videoId: tile.contentId, title: String(tile.metadata?.lockupMetadataViewModel?.title?.content ?? tile.contentId) });
    }
    Object.values(node).forEach(walk);
  })(JSON.parse(json));
  return found.filter((video) => /^[A-Za-z0-9_-]{11}$/.test(video.videoId));
}

/** When a stream is due, from its own page. The Live tab only words it in YouTube's time zone. */
export function parseStartTime(html: string): number | null {
  const seconds = Number(/"scheduledStartTime":"(\d+)"/.exec(html)?.[1]);
  return seconds > 0 ? seconds * 1000 : null;
}

export function createUpcoming(store: RerunStore, engine: Engine, read: FetchPage = fetchPage, now = () => Date.now()) {
  let found: Upcoming[] = [];
  let checkedAt: number | null = null;
  let error = "";
  let running: Promise<void> | null = null;

  /** An accepted stream that was moved on YouTube moves here too. */
  function follow(stream: Upcoming): void {
    const slot = store.data.slots.find((s) => s.youtube === stream.videoId);
    if (!slot || slot.youtubeAt === stream.startsAt) return;
    try {
      engine.updateSlot(slot.id, { kind: "live", startsAt: stream.startsAt, weekly: false, videoId: null, title: stream.title.slice(0, 100), minutes: slot.minutes });
      slot.youtubeAt = stream.startsAt;
      store.save();
    } catch (err) {
      console.warn(`[oneencode] reruns: couldn't move "${stream.title}" with YouTube: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function look(): Promise<void> {
    const next: Upcoming[] = [];
    let failed = "";
    for (const owner of store.data.owners) {
      try {
        for (const video of parseLiveTab(await read(`https://www.youtube.com/channel/${encodeURIComponent(owner.channelId)}/streams?hl=en`))) {
          const startsAt = parseStartTime(await read(`https://www.youtube.com/watch?v=${video.videoId}&hl=en`));
          if (startsAt) next.push({ ...video, startsAt, channel: owner.name });
        }
      } catch (err) {
        failed = err instanceof Error ? err.message : String(err);
        console.warn(`[oneencode] reruns: couldn't check ${owner.name} for scheduled streams: ${failed}`);
        // Keep what was known about this channel rather than dropping it.
        next.push(...found.filter((stream) => stream.channel === owner.name));
      }
    }
    found = next.sort((a, b) => a.startsAt - b.startsAt);
    error = failed;
    checkedAt = now();
    found.forEach(follow);
  }

  return {
    /** One look at a time, however many ask. */
    check(): Promise<void> {
      running ??= look().finally(() => (running = null));
      return running;
    },
    status() {
      const taken = new Set([...store.data.ignoredUpcoming, ...store.data.slots.flatMap((slot) => slot.youtube ?? [])]);
      return {
        checkedAt,
        error,
        suggestions: found.filter((stream) => !taken.has(stream.videoId) && stream.startsAt > now() - STALE_MS),
      };
    },
    /** The streamer says this one is a live show of theirs. */
    accept(videoId: string): void {
      const stream = found.find((entry) => entry.videoId === videoId);
      if (!stream) throw new Error("That stream is no longer scheduled on YouTube.");
      if (store.data.slots.some((slot) => slot.youtube === videoId)) return;
      engine.addSlot({
        kind: "live",
        startsAt: stream.startsAt,
        weekly: false,
        videoId: null,
        title: stream.title.slice(0, 100),
        minutes: LIVE_MINUTES,
        youtube: videoId,
        youtubeAt: stream.startsAt,
      });
    },
    /** Not a live show (usually the rerun stream itself): don't offer it again. */
    dismiss(videoId: string): void {
      if (store.data.ignoredUpcoming.includes(videoId)) return;
      store.data.ignoredUpcoming = [...store.data.ignoredUpcoming, videoId].slice(-MAX_IGNORED);
      store.save();
    },
  };
}
