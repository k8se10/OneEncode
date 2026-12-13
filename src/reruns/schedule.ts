/**
 * Timed slots on the channel. A slot is either a rerun of a library video or a
 * live show. Weekly slots repeat at the same local time, across clock changes.
 */
export interface Slot {
  id: string;
  kind: "rerun" | "live";
  /** First (or only) start, epoch ms. */
  startsAt: number;
  weekly: boolean;
  /** Rerun slots only. */
  videoId: string | null;
  /** Live slots only. */
  title: string;
  /** Expected length; a rerun's real duration wins once it is known. */
  minutes: number;
  /** Weekly starts the user has called off. */
  skipped: number[];
  /** Set when the slot came from a stream scheduled on YouTube: its id, and the time YouTube last gave. */
  youtube?: string;
  youtubeAt?: number;
}

export interface Occurrence {
  /** Identifies this one airing, so it only ever starts once. */
  key: string;
  slot: Slot;
  start: number;
  end: number;
}

export function weekAfter(time: number, weeks: number): number {
  const date = new Date(time);
  date.setDate(date.getDate() + 7 * weeks);
  return date.getTime();
}

/** Airings that are on at some point between `from` and `to`, earliest first. */
export function occurrences(slots: Slot[], from: number, to: number, lengthMs: (slot: Slot) => number): Occurrence[] {
  const found: Occurrence[] = [];
  for (const slot of slots) {
    const length = lengthMs(slot);
    // Skip straight to the neighbourhood of `from` rather than walking years of weeks.
    let week = slot.weekly ? Math.max(0, Math.floor((from - length - slot.startsAt) / (7 * 86_400_000)) - 1) : 0;
    for (;;) {
      const start = week ? weekAfter(slot.startsAt, week) : slot.startsAt;
      if (start >= to) break;
      if (start + length > from && !slot.skipped.includes(start)) {
        found.push({ key: `${slot.id}@${start}`, slot, start, end: start + length });
      }
      if (!slot.weekly) break;
      week++;
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

/** "Thu 20:00", or just the time when it's today. */
export function airTime(time: number, now: number): string {
  const date = new Date(time);
  const clock = date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (date.toDateString() === new Date(now).toDateString()) return clock;
  return `${date.toLocaleDateString("en-GB", { weekday: "short" })} ${clock}`;
}
