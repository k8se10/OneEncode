import { describe, expect, it } from "vitest";
import { findSkips, SIGNATURE_BYTES, similarity, splitSignatures, stillStretches } from "../../src/screens/match.js";

/** A frame with a reproducible pattern of light and dark, in the given colour. */
function frame(seed: number, tint: [number, number, number] = [1, 1, 1]): Uint8Array {
  const out = new Uint8Array(SIGNATURE_BYTES);
  let state = seed * 7919 + 1;
  for (let i = 0; i < SIGNATURE_BYTES; i += 3) {
    state = (state * 48271) % 2147483647;
    const light = state % 256;
    out.set(tint.map((t) => light * t), i);
  }
  return out;
}

const screen = frame(1);
/** The same screen with a countdown running over part of it. */
const busy = () => {
  const changed = frame(1);
  changed.fill(255, 0, SIGNATURE_BYTES / 10);
  return changed;
};
const video = (...parts: Array<[Uint8Array | "game", number]>) =>
  parts.flatMap(([part, count]) => Array.from({ length: count }, (_, i) => (part === "game" ? frame(100 + i) : part)));

describe("screen matching", () => {
  it("still knows a screen whose colours cycle or whose countdown moves", () => {
    expect(similarity(frame(1, [1, 0.2, 0.2]), frame(1, [0.2, 0.2, 1]))).toBeGreaterThan(0.95);
    expect(similarity(screen, busy())).toBeGreaterThan(0.72);
    expect(similarity(screen, frame(2))).toBeLessThan(0.3);
  });

  it("compares plain cards by how bright they are", () => {
    const plain = (value: number) => new Uint8Array(SIGNATURE_BYTES).fill(value);
    expect(similarity(plain(0), plain(4))).toBe(1);
    expect(similarity(plain(0), plain(200))).toBe(0);
    expect(similarity(plain(0), screen)).toBe(0);
  });

  it("finds each stretch showing a taught screen", () => {
    const frames = video([screen, 10], ["game", 20], [busy(), 6], [frame(3), 2], [screen, 6], ["game", 5]);
    expect(findSkips(frames, [{ kind: "brb", signature: screen }])).toEqual([
      { from: 0, to: 20, kind: "brb" },
      { from: 60, to: 88, kind: "brb" },
    ]);
  });

  it("ignores a match too short to be a screen", () => {
    expect(findSkips(video(["game", 5], [screen, 2], ["game", 5]), [{ kind: "starting", signature: screen }])).toEqual([]);
  });

  it("offers long still stretches to choose from", () => {
    expect(stillStretches(video(["game", 5], [screen, 30], ["game", 5]))).toEqual([{ from: 10, to: 70 }]);
  });

  it("splits raw frames and drops a half one", () => {
    expect(splitSignatures(new Uint8Array(SIGNATURE_BYTES * 2 + 5))).toHaveLength(2);
  });
});
