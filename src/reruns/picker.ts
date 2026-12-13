import type { LibraryItem, PlayRecord } from "./store.js";

/**
 * Weighted random pick over the library: avoid recent repeats, keep variety,
 * fit the time of day, favour well-viewed streams. Every pick carries a
 * human-readable reason.
 */
export interface SmartPick {
  id: string;
  reason: string;
}

export interface PickerClock {
  now(): number;
  hour(): number;
  random(): number;
}

export const systemClock: PickerClock = {
  now: () => Date.now(),
  hour: () => new Date().getHours(),
  random: () => Math.random(),
};

const STOP_WORDS = new Set(["the", "a", "an", "and", "of", "to", "in", "on", "with", "for", "is", "part", "ep", "episode", "live", "stream", "day", "pt"]);
const DAY_MS = 86_400_000;

function tokens(title: string): Set<string> {
  return new Set(
    title
      .toLowerCase()
      .split(/[\s\-|:/[\](),.!?#]+/)
      .filter((word) => word.length > 2 && !STOP_WORDS.has(word) && !/^\d+$/.test(word)),
  );
}

/** Share of the shorter title's meaningful words that the other one also has. */
export function similarity(a: string, b: string): number {
  const first = tokens(a);
  const second = tokens(b);
  if (!first.size || !second.size) return 0;
  let shared = 0;
  for (const word of first) if (second.has(word)) shared++;
  return shared / Math.min(first.size, second.size);
}

function score(
  item: LibraryItem,
  lastPlayed: Map<string, number>,
  recentTitles: string[],
  maxViews: number,
  clock: PickerClock,
): { weight: number; reason: string } {
  let weight = 1;
  const why: string[] = [];

  const last = lastPlayed.get(item.id);
  if (last === undefined) {
    weight *= 1.6;
    why.push("not played yet");
  } else {
    const days = Math.max(0, (clock.now() - last) / DAY_MS);
    weight *= 0.05 + 0.95 * Math.min(1, days / 30);
    if (days < 3) why.push(`played ${Number(days.toFixed(1))} days ago`);
    else if (days >= 30) why.push("not played in a while");
  }

  const similar = Math.max(0, ...recentTitles.map((title, i) => similarity(item.title, title) * (i === 0 ? 1 : 0.5)));
  if (similar > 0.2) {
    weight *= 1 - 0.7 * Math.min(1, similar);
    why.push("similar to a recent pick");
  } else if (recentTitles.length) {
    why.push("different from the last few");
  }

  const minutes = item.durationSeconds / 60;
  const evening = clock.hour() >= 17;
  if (minutes > 0) {
    if (evening && minutes >= 60) {
      weight *= 1.25;
      why.push("long stream suits the evening");
    } else if (!evening && minutes <= 120) {
      weight *= 1.2;
      why.push("shorter stream suits this hour");
    } else if (evening && minutes < 30) {
      weight *= 0.8;
    }
  }

  if (item.views > 0) {
    const relative = Math.log10(1 + item.views) / Math.log10(1 + maxViews);
    weight *= 0.85 + 0.55 * relative;
    if (relative > 0.85) why.push("one of your most viewed");
  }

  return { weight, reason: why.join(", ") || "random pick" };
}

export function pickMany(
  library: LibraryItem[],
  history: PlayRecord[],
  count: number,
  exclude: Iterable<string> = [],
  clock: PickerClock = systemClock,
): SmartPick[] {
  const taken = new Set(exclude);
  const lastPlayed = new Map<string, number>();
  for (const record of history) lastPlayed.set(record.id, Math.max(record.playedAt, lastPlayed.get(record.id) ?? 0));

  const byId = new Map(library.map((item) => [item.id, item]));
  // Variety looks at what just played and what has already been picked in this batch.
  const recentTitles = history
    .slice(-3)
    .reverse()
    .flatMap((record) => byId.get(record.id)?.title ?? []);

  const picks: SmartPick[] = [];
  while (picks.length < count) {
    const candidates = library.filter((item) => item.status === "ok" && !taken.has(item.id));
    if (!candidates.length) break;
    const maxViews = Math.max(1, ...candidates.map((item) => item.views));
    const scored = candidates.map((item) => ({ item, ...score(item, lastPlayed, recentTitles, maxViews, clock) }));

    let roll = clock.random() * scored.reduce((sum, s) => sum + s.weight, 0);
    const chosen = scored.find((s) => (roll -= s.weight) <= 0) ?? scored[scored.length - 1];

    picks.push({ id: chosen.item.id, reason: chosen.reason });
    taken.add(chosen.item.id);
    recentTitles.unshift(chosen.item.title);
    recentTitles.length = Math.min(recentTitles.length, 3);
  }
  return picks;
}
