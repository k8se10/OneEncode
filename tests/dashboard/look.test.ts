import { describe, expect, it } from "vitest";
import { genreFromTitle, GENRES } from "../../src/reruns/genre.js";
import { cleanOverrides, COLOUR_THEMES, FIELDS, GENRE_THEMES, resolveStyle } from "../../src/reruns/style.js";

type Palette = Record<string, string> | null;
await import("../../web/public/player-look.js" as string);
const look = (
  globalThis as unknown as {
    OneEncodeLook: Record<"FONTS" | "EASINGS" | "TRANSITIONS" | "BACKDROPS", string[]> & { paletteFrom(p: number[]): Palette };
  }
).OneEncodeLook;

const pixels = (r: number, g: number, b: number, count = 100) => Array.from({ length: count }, () => [r, g, b, 255]).flat();
const options = (key: string) => {
  const field = FIELDS.find((f) => f.key === key)!;
  return field.type === "select" ? field.options.map(([value]) => value) : [];
};

describe("genre from a title", () => {
  it("reads the kind of stream", () => {
    expect(genreFromTitle("MW3 multiplayer grind")).toBe("shooter");
    expect(genreFromTitle("Zombies round 50")).toBe("horror");
    expect(genreFromTitle("Just chatting and chill")).toBe("chat");
    expect(genreFromTitle("Devlog: new engine")).toBe("tech");
  });

  it("matches whole words only and admits when it doesn't know", () => {
    expect(genreFromTitle("Starting over")).toBeNull();
    expect(genreFromTitle("IF I DONT WIN I SWEAR")).toBeNull();
  });
});

describe("styles", () => {
  it("has a theme for every genre", () => {
    expect(Object.keys(GENRE_THEMES).sort()).toEqual([...GENRES].sort());
  });

  it("matches each video, or keeps one theme, with the streamer's changes on top", () => {
    const changes = { font: "serif", primary: "#112233" };
    const matched = resolveStyle({ theme: "genre", overrides: changes }, "horror");
    expect(matched.style).toMatchObject({ ...changes, backdrop: "embers" });
    expect(matched.logoColours).toBe(false);
    expect(resolveStyle({ theme: "genre", overrides: {} }, null).logoColours).toBe(true);
    expect(resolveStyle({ theme: "ice", overrides: {} }, "horror").style.backdrop).toBe("snow");
  });

  it("throws out settings that don't exist or make no sense", () => {
    expect(cleanOverrides({ font: "nope", primary: "red", speed: 99, nothing: 1, now: "  On air  " })).toEqual({ speed: 2, now: "On air" });
  });

  it("only offers what the player can draw, and every theme uses it", () => {
    expect(options("font")).toEqual(look.FONTS);
    expect(options("easing")).toEqual(look.EASINGS);
    expect(options("transition").slice(1).sort()).toEqual([...look.TRANSITIONS].sort());
    expect(options("backdrop").filter((b) => b !== "stripes" && b !== "none").sort()).toEqual([...look.BACKDROPS].sort());
    for (const theme of [...Object.values(COLOUR_THEMES), ...Object.values(GENRE_THEMES)]) {
      expect(cleanOverrides(theme.style)).toEqual(theme.style);
    }
  });
});

describe("colours from the logo", () => {
  it("takes them from the logo", () => {
    expect(look.paletteFrom(pixels(20, 200, 60))?.primary).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("keeps the theme's colours for a logo without any", () => {
    expect(look.paletteFrom(pixels(255, 255, 255))).toBeNull();
    expect(look.paletteFrom(pixels(30, 30, 30))).toBeNull();
  });
});
