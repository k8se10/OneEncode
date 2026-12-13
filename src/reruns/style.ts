import { GENRES } from "./genre.js";

/**
 * Everything adjustable about the channel's graphics. A theme is a preset; the
 * streamer's own changes sit on top of it. web/public/player-look.js draws the
 * result, and the dashboard builds its editor from FIELDS.
 */

export type Value = string | number | boolean;
export type Style = Record<string, Value>;

export type Field = { key: string; group: string; label: string } & (
  | { type: "select"; options: Array<[string, string]> }
  | { type: "range"; min: number; max: number; step: number }
  | { type: "colour" }
  | { type: "text" }
  | { type: "toggle" }
);

const select = (group: string, key: string, label: string, options: string): Field => ({
  group,
  key,
  label,
  type: "select",
  options: options.split("|").map((option) => {
    const [value, name] = option.split(":");
    return [value, name ?? value[0].toUpperCase() + value.slice(1)];
  }),
});
const range = (group: string, key: string, label: string, min: number, max: number, step: number): Field => ({ group, key, label, type: "range", min, max, step });
const colour = (key: string, label: string): Field => ({ group: "Colours", key, label, type: "colour" });
const text = (key: string, label: string): Field => ({ group: "Wording", key, label, type: "text" });
const toggle = (group: string, key: string, label: string): Field => ({ group, key, label, type: "toggle" });

export const FIELDS: Field[] = [
  colour("deep", "Background"),
  colour("deep2", "Background, lighter"),
  colour("primary", "Main"),
  colour("accent", "Highlight"),
  colour("accent2", "Second"),
  colour("ink", "Text"),
  colour("dim", "Quiet text"),
  colour("paper", "Next strip"),
  colour("live", "Live"),

  select("Type", "font", "Font", "broadcast:Broadcast|impact:Impact|black:Heavy|clean:Clean|rounded:Rounded|serif:Serif|book:Storybook|mono:Terminal|hand:Handwritten|typewriter:Typewriter"),
  select("Type", "case", "Capitals", "upper:All capitals|none:As written"),
  range("Type", "titleSize", "Title size", 0.7, 1.4, 0.05),

  select("Shape", "shape", "Panels", "slant|square|round|pill|chamfer|arrow|torn|steps"),
  select("Shape", "edge", "Panel edge", "rainbow:Flowing line|solid:Solid line|glow|none"),
  range("Shape", "scale", "Graphics size", 0.7, 1.35, 0.05),

  select("Motion", "entrance", "Entrance", "wipe|slide|pop|fade|flip|drop|zoom"),
  select("Motion", "easing", "Feel", "snappy|smooth|bouncy|stepped|elastic"),
  range("Motion", "speed", "Speed", 0.5, 2, 0.05),
  select("Motion", "transition", "Transition", "shuffle:Mix it up|slats|blades|iris|tiles|glitch|slash|shutter|waves|flash"),

  select("Backdrop", "backdrop", "Title card", "stripes|embers|speedlines:Speed lines|pixels|confetti|bokeh|code:Falling code|radar|ring:Closing ring|equaliser|grid|snow|none"),
  range("Backdrop", "density", "Amount", 0.2, 2, 0.1),
  toggle("Backdrop", "artwork", "Video artwork behind the title"),

  select("Corner logo", "bugCorner", "Corner", "tr:Top right|tl:Top left|br:Bottom right|bl:Bottom left"),
  range("Corner logo", "bugSize", "Size", 0.5, 2, 0.1),
  range("Corner logo", "bugOpacity", "Strength", 0.2, 1, 0.05),
  toggle("Corner logo", "bugSpin", "Turn it now and then"),

  range("Timing", "barSeconds", "Now and next stays for", 5, 40, 1),
  range("Timing", "noticeSeconds", "Notices stay for", 5, 40, 1),
  range("Timing", "cardSeconds", "Title card at least", 2, 20, 1),
  toggle("Timing", "endingPromo", "Say what's next as a video ends"),
  toggle("Timing", "calmNights", "Calmer between midnight and 6"),

  text("startingSoon", "Starting soon"),
  text("comingUp", "Coming up"),
  text("continuing", "Continuing"),
  text("now", "Now"),
  text("next", "Next"),
  text("repeat", "Repeat"),
  text("notice", "Schedule change"),
  text("liveIn", "Live in"),
  text("switchIn", "Switching in"),
  text("liveShortly", "Live shortly"),
  text("live", "Live"),
  text("standBy", "Stand by"),
];

// "Live" is both a colour and a word, so the word gets its own key.
FIELDS.find((field) => field.type === "text" && field.key === "live")!.key = "liveWord";

const BASE: Style = {
  deep: "#17062f", deep2: "#2c0b5e", primary: "#7c3aed", accent: "#19e3ff", accent2: "#ff2e88", ink: "#ffffff", dim: "#c3b4e6", paper: "#f4efff", live: "#ff1f3d",
  font: "broadcast", case: "upper", titleSize: 1,
  shape: "slant", edge: "rainbow", scale: 1,
  entrance: "wipe", easing: "snappy", speed: 1, transition: "shuffle",
  backdrop: "stripes", density: 1, artwork: true,
  bugCorner: "tr", bugSize: 1, bugOpacity: 0.85, bugSpin: true,
  barSeconds: 12, noticeSeconds: 14, cardSeconds: 5, endingPromo: true, calmNights: true,
  startingSoon: "Starting soon", comingUp: "Coming up", continuing: "Continuing", now: "Now", next: "Next", repeat: "Repeat", notice: "Schedule change", liveIn: "Live in", switchIn: "Next up in", liveShortly: "Live shortly", liveWord: "Live", standBy: "Stand by",
};

const palette = (deep: string, deep2: string, primary: string, accent: string, accent2: string, dim: string, paper: string): Style => ({ deep, deep2, primary, accent, accent2, dim, paper });

/** Looks chosen by taste. */
export const COLOUR_THEMES: Record<string, { name: string; style: Style }> = {
  violet: { name: "Violet", style: {} },
  matchday: { name: "Matchday", style: palette("#2a0033", "#3d0a52", "#963cff", "#00ff87", "#ff2882", "#d6b8e0", "#f7eefb") },
  sunset: { name: "Sunset", style: { ...palette("#2a0a12", "#57152a", "#ff5a36", "#ffd23f", "#ff2e63", "#f0c2b8", "#fff3e6"), shape: "round", entrance: "slide", backdrop: "bokeh" } },
  ice: { name: "Ice", style: { ...palette("#031a2c", "#08365a", "#1f7aff", "#8ff4ff", "#27c3d9", "#b5d4ea", "#eef9ff"), shape: "chamfer", easing: "smooth", backdrop: "snow" } },
  mono: { name: "Mono", style: { ...palette("#0c0d10", "#23262d", "#5b616e", "#f4f5f7", "#9aa1ad", "#b9bec7", "#f4f5f7"), shape: "square", edge: "solid", entrance: "fade", backdrop: "grid", transition: "flash" } },
  news: { name: "Newsroom", style: { ...palette("#0a1a33", "#12305c", "#c8102e", "#ffffff", "#e8b400", "#b8c6dd", "#ffffff"), shape: "square", edge: "solid", font: "clean", entrance: "slide", transition: "blades", backdrop: "grid" } },
  neon: { name: "Neon", style: { ...palette("#05010f", "#14072e", "#ff00e5", "#00fff0", "#7b2bff", "#b7a6ff", "#f0eaff"), shape: "arrow", edge: "glow", entrance: "zoom", transition: "glitch", backdrop: "grid" } },
  noir: { name: "Film noir", style: { ...palette("#0b0b0b", "#1d1b18", "#8a7f6a", "#e9dfc7", "#b33a3a", "#b8ae98", "#efe8d8"), font: "typewriter", case: "none", shape: "square", edge: "none", entrance: "fade", easing: "smooth", speed: 0.8, transition: "shutter", backdrop: "snow" } },
};

/** One for each kind of stream. */
export const GENRE_THEMES: Record<string, { name: string; style: Style }> = {
  horror: { name: "Horror", style: { ...palette("#0a0303", "#2a0808", "#8b0000", "#e8e0d0", "#c1121f", "#b39a94", "#e8e0d0"), font: "typewriter", shape: "torn", edge: "none", entrance: "fade", easing: "stepped", speed: 0.85, transition: "slash", backdrop: "embers", comingUp: "If you dare", standBy: "Don't look away" } },
  royale: { name: "Battle royale", style: { ...palette("#07142e", "#16306b", "#3457ff", "#ffe600", "#ff7a00", "#b7c6f5", "#fff8cc"), font: "impact", shape: "arrow", entrance: "drop", easing: "bouncy", transition: "shutter", backdrop: "ring", comingUp: "Dropping next", liveIn: "Drop in", standBy: "In the lobby" } },
  shooter: { name: "Shooter", style: { ...palette("#0b0f0c", "#1c2a1f", "#5c7a3a", "#d7ff3f", "#ff8c1a", "#aab8a0", "#eef3df"), font: "impact", shape: "chamfer", edge: "solid", entrance: "slide", transition: "shutter", backdrop: "radar", comingUp: "Next mission", standBy: "Hold position" } },
  sports: { name: "Matchday live", style: { ...palette("#2a0033", "#3d0a52", "#963cff", "#00ff87", "#ff2882", "#d6b8e0", "#f7eefb"), font: "black", shape: "slant", entrance: "wipe", easing: "elastic", transition: "slats", backdrop: "confetti", comingUp: "Next fixture", liveIn: "Kick-off" } },
  racing: { name: "Racing", style: { ...palette("#0c0c0f", "#1e1e26", "#e10600", "#ffffff", "#ffb800", "#c2c2cc", "#f4f4f6"), font: "black", shape: "arrow", edge: "solid", entrance: "slide", speed: 1.35, transition: "blades", backdrop: "speedlines", comingUp: "On the grid", liveIn: "Lights out in", now: "Lap" } },
  sandbox: { name: "Sandbox", style: { ...palette("#1b2a12", "#2f4a1e", "#4f8a2b", "#8ee05a", "#c98a3c", "#c6dcb4", "#f1ead6"), font: "mono", shape: "steps", edge: "solid", entrance: "drop", easing: "bouncy", transition: "tiles", backdrop: "pixels", comingUp: "Loading world", standBy: "Generating terrain" } },
  fantasy: { name: "Fantasy", style: { ...palette("#120c05", "#2e2010", "#7a5a1e", "#f0cf6a", "#8c2f39", "#d9c9a3", "#f3e8cc"), font: "book", case: "none", shape: "chamfer", edge: "glow", entrance: "fade", easing: "smooth", speed: 0.85, transition: "iris", backdrop: "embers", comingUp: "The next chapter", standBy: "Rest at the fire" } },
  strategy: { name: "Strategy", style: { ...palette("#07161c", "#10303a", "#1f7a8c", "#7ff0d8", "#e1a140", "#a9c9cc", "#e6f6f3"), font: "clean", shape: "chamfer", entrance: "flip", transition: "tiles", backdrop: "grid", comingUp: "Next move" } },
  retro: { name: "Arcade", style: { ...palette("#120458", "#2a0f8a", "#ff00a0", "#fbff12", "#00e5ff", "#c9c0ff", "#fffbd6"), font: "mono", shape: "steps", edge: "glow", entrance: "pop", easing: "stepped", transition: "glitch", backdrop: "pixels", comingUp: "Player one, ready", standBy: "Insert coin", repeat: "Replay" } },
  music: { name: "Music", style: { ...palette("#14001f", "#33004d", "#c026d3", "#22d3ee", "#fb7185", "#e2c6f0", "#fdf2ff"), font: "black", shape: "pill", edge: "glow", entrance: "pop", easing: "elastic", transition: "waves", backdrop: "equaliser", comingUp: "Next track", now: "Playing" } },
  tech: { name: "Workshop", style: { ...palette("#020d0a", "#06241b", "#0f8a5f", "#3dffa2", "#38bdf8", "#9fd8c0", "#e8fff4"), font: "mono", case: "none", shape: "square", edge: "solid", entrance: "wipe", easing: "stepped", transition: "glitch", backdrop: "code", comingUp: "Next build", standBy: "Compiling" } },
  chat: { name: "Hangout", style: { ...palette("#2b1c16", "#4a3128", "#c97b5a", "#ffd9a0", "#e8a0a8", "#e6cfc2", "#fff4ea"), font: "rounded", case: "none", shape: "pill", edge: "none", entrance: "pop", easing: "bouncy", speed: 0.9, transition: "iris", backdrop: "bokeh", comingUp: "Pull up a chair", standBy: "Putting the kettle on" } },
};

export interface Look {
  /** "auto" (colours from the logo), "genre" (match each video), or a theme's key. */
  theme: string;
  overrides: Style;
}

export const THEME_KEYS = ["auto", "genre", ...Object.keys(COLOUR_THEMES), ...GENRES];

/** The streamer's changes, with anything unknown or out of range left out. */
export function cleanOverrides(input: unknown): Style {
  const clean: Style = {};
  if (!input || typeof input !== "object") return clean;
  for (const field of FIELDS) {
    const value = (input as Record<string, unknown>)[field.key];
    if (value === undefined || value === null || value === "") continue;
    if (field.type === "colour" && typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value)) clean[field.key] = value;
    else if (field.type === "text" && typeof value === "string") clean[field.key] = value.trim().slice(0, 40);
    else if (field.type === "toggle" && typeof value === "boolean") clean[field.key] = value;
    else if (field.type === "select" && field.options.some(([option]) => option === value)) clean[field.key] = value as string;
    else if (field.type === "range" && Number.isFinite(Number(value))) clean[field.key] = Math.min(field.max, Math.max(field.min, Number(value)));
  }
  return clean;
}

export interface Resolved {
  style: Style;
  /** Take the colours from the logo, except any the streamer has set. */
  logoColours: boolean;
  own: string[];
}

/** The finished style for a programme of the given kind (null when unknown). */
export function resolveStyle(look: Look, genre: string | null): Resolved {
  const wanted = look.theme === "genre" ? (genre ?? "auto") : look.theme;
  const theme = GENRE_THEMES[wanted] ?? COLOUR_THEMES[wanted];
  const overrides = cleanOverrides(look.overrides);
  return { style: { ...BASE, ...theme?.style, ...overrides }, logoColours: !theme, own: Object.keys(overrides) };
}
