import { describe, expect, it } from "vitest";
import { THEMES, TRANSITIONS } from "../../src/reruns/look.js";

type Palette = Record<string, string> | null;
await import("../../web/public/player-look.js" as string);
const look = (globalThis as unknown as { OneEncodeLook: { THEMES: object; TRANSITIONS: string[]; paletteFrom(p: number[]): Palette } }).OneEncodeLook;

const pixels = (r: number, g: number, b: number, count = 100) => Array.from({ length: count }, () => [r, g, b, 255]).flat();

describe("channel look", () => {
  it("takes its colours from the logo", () => {
    expect(look.paletteFrom(pixels(20, 200, 60))?.violet).toMatch(/^hsl\(1[23]\d /);
  });

  it("keeps the house colours for a logo without any", () => {
    expect(look.paletteFrom(pixels(255, 255, 255))).toBeNull();
    expect(look.paletteFrom(pixels(30, 30, 30))).toBeNull();
  });

  it("offers in the app exactly what the player can draw", () => {
    expect(THEMES).toEqual(["auto", ...Object.keys(look.THEMES)]);
    expect(TRANSITIONS).toEqual(["shuffle", ...look.TRANSITIONS].sort((a, b) => TRANSITIONS.indexOf(a) - TRANSITIONS.indexOf(b)));
  });
});
