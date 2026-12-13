/**
 * How a video is presented: as a repeat, as a music track, or as plain video
 * with no tag. "Live" is deliberately not one of them: the channel only says
 * live while the streamer actually is.
 */
export const LABELS = ["repeat", "music", "none"] as const;
export type Label = (typeof LABELS)[number];

export const isLabel = (value: unknown): value is Label => LABELS.includes(value as Label);

/** The video's own setting, else music when it's a music video. An upload is just a video; a stream takes the channel's. */
export function labelFor(channel: Label, own: Label | undefined, genre: string | null, upload = false): Label {
  return own ?? (genre === "music" ? "music" : upload ? "none" : channel);
}

/** "Artist - Song (Official Video)" as its two parts; artist is empty when the title doesn't give one. */
export function trackOf(title: string): { song: string; artist: string } {
  const tidy = title.replace(/\s*[([][^)\]]*\b(official|video|audio|lyrics?|visuali[sz]er|hd|4k)\b[^)\]]*[)\]]/gi, "").trim();
  const parts = /^(.+?)\s+[-–—|]\s+(.+)$/.exec(tidy);
  return parts ? { artist: parts[1], song: parts[2] } : { artist: "", song: tidy || title };
}
