/**
 * Recognising the streamer's own "starting soon", break and ending screens in a
 * recording. A frame is boiled down to a 32x18 thumbnail and compared by its
 * pattern of light and dark, not its colours: these screens are often animated,
 * with cycling colours and a running countdown.
 */
export const WIDTH = 32;
export const HEIGHT = 18;
export const SIGNATURE_BYTES = WIDTH * HEIGHT * 3;
/** Seconds between sampled frames. */
export const STEP = 2;

export const SCREEN_KINDS = ["starting", "brb", "ending"] as const;
export type ScreenKind = (typeof SCREEN_KINDS)[number];

export interface Skip {
  from: number;
  to: number;
  kind: ScreenKind;
}

/** Each pixel's strongest channel, which stays put when a colour changes hue. */
function brightness(signature: Uint8Array): { values: number[]; mean: number; spread: number } {
  const values: number[] = [];
  for (let i = 0; i < SIGNATURE_BYTES; i += 3) values.push(Math.max(signature[i], signature[i + 1], signature[i + 2]));
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  const spread = Math.sqrt(values.reduce((sum, v) => sum + (v - mean) ** 2, 0));
  return { values, mean, spread };
}

/** Spread below this is a plain card with no pattern to compare. */
const PLAIN = 100;

/** How alike two frames' patterns are, up to 1. */
export function similarity(a: Uint8Array, b: Uint8Array): number {
  const first = brightness(a);
  const second = brightness(b);
  if (first.spread < PLAIN || second.spread < PLAIN) {
    return first.spread < PLAIN && second.spread < PLAIN && Math.abs(first.mean - second.mean) <= 16 ? 1 : 0;
  }
  let shared = 0;
  for (let i = 0; i < first.values.length; i++) shared += (first.values[i] - first.mean) * (second.values[i] - second.mean);
  return shared / (first.spread * second.spread);
}

export function splitSignatures(raw: Uint8Array): Uint8Array[] {
  const frames: Uint8Array[] = [];
  for (let at = 0; at + SIGNATURE_BYTES <= raw.length; at += SIGNATURE_BYTES) frames.push(raw.subarray(at, at + SIGNATURE_BYTES));
  return frames;
}

/** Measured on a real stream: its animated screen scored 0.80 to 0.94, everything else 0.63 at most. */
const MATCH = 0.72;
/** Samples a screen may be missed for (an alert popping over it) without ending the segment. */
const BRIDGE = 3;
const SHORTEST_SECONDS = 8;

/** The stretches of a video that show one of the taught screens. */
export function findSkips(frames: Uint8Array[], screens: Array<{ kind: ScreenKind; signature: Uint8Array }>): Skip[] {
  const found: Skip[] = [];
  let open: { first: number; last: number; kind: ScreenKind } | null = null;
  const close = () => {
    if (open && (open.last + 1 - open.first) * STEP >= SHORTEST_SECONDS) found.push({ from: open.first * STEP, to: (open.last + 1) * STEP, kind: open.kind });
    open = null;
  };
  frames.forEach((frame, index) => {
    let best: ScreenKind | null = null;
    let score = MATCH;
    for (const screen of screens) {
      const s = similarity(frame, screen.signature);
      if (s >= score) [best, score] = [screen.kind, s];
    }
    if (open && index - open.last > BRIDGE + 1) close();
    if (!best) return;
    if (open && open.kind !== best) close();
    if (open) open.last = index;
    else open = { first: index, last: index, kind: best };
  });
  close();
  return found;
}

const STILL = 0.97;

/** Long stretches where the picture barely changes: likely screens to offer the streamer. */
export function stillStretches(frames: Uint8Array[], shortestSeconds = 20, most = 12): Array<{ from: number; to: number }> {
  const runs: Array<{ from: number; to: number }> = [];
  let first = 0;
  for (let i = 1; i <= frames.length; i++) {
    if (i < frames.length && similarity(frames[i], frames[first]) >= STILL) continue;
    if ((i - first) * STEP >= shortestSeconds) runs.push({ from: first * STEP, to: i * STEP });
    first = i;
  }
  return runs
    .sort((a, b) => b.to - b.from - (a.to - a.from))
    .slice(0, most)
    .sort((a, b) => a.from - b.from);
}
