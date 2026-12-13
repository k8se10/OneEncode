/**
 * What a streamer picks ("YouTube, Balanced") turned into what the pipeline
 * needs (a rendition and a leg). Pure and dependency-free so the root test
 * suite can cover it.
 */
export type Quality = "smooth" | "balanced" | "best";

export interface QualitySpec {
  width: number;
  height: number;
  fps: number;
  videoBitrateKbps: number;
}

export interface Platform {
  key: string;
  name: string;
  /** Empty when the platform hands each account its own server address. */
  server: string;
  keyHelp: string;
  audioBitrateKbps: number;
  /** The most this platform is sent; presets are capped to it. */
  best: QualitySpec;
}

const P1080_60 = { width: 1920, height: 1080, fps: 60 };

export const PLATFORMS: Platform[] = [
  {
    key: "youtube",
    name: "YouTube",
    server: "rtmp://a.rtmp.youtube.com/live2",
    keyHelp: "YouTube Studio → Go live → Stream → Stream key",
    audioBitrateKbps: 128,
    best: { ...P1080_60, videoBitrateKbps: 9000 },
  },
  {
    key: "twitch",
    name: "Twitch",
    server: "rtmp://live.twitch.tv/app",
    keyHelp: "Twitch Creator Dashboard → Settings → Stream → Primary stream key",
    audioBitrateKbps: 160,
    best: { ...P1080_60, videoBitrateKbps: 6000 },
  },
  {
    key: "kick",
    name: "Kick",
    server: "",
    keyHelp: "Kick → Settings → Stream URL and Key (copy both)",
    audioBitrateKbps: 160,
    best: { ...P1080_60, videoBitrateKbps: 8000 },
  },
  {
    key: "facebook",
    name: "Facebook",
    server: "rtmps://live-api-s.facebook.com:443/rtmp",
    keyHelp: "Facebook Live Producer → Streaming software → Stream key",
    audioBitrateKbps: 128,
    best: { width: 1280, height: 720, fps: 30, videoBitrateKbps: 4000 },
  },
  {
    key: "custom",
    name: "Other (RTMP)",
    server: "",
    keyHelp: "The server address and stream key from your service",
    audioBitrateKbps: 160,
    best: { ...P1080_60, videoBitrateKbps: 6000 },
  },
];

export const QUALITY_LABELS: Record<Quality, string> = { smooth: "Smooth", balanced: "Balanced", best: "Best quality" };

const PRESETS: Record<Exclude<Quality, "best">, QualitySpec> = {
  smooth: { width: 1280, height: 720, fps: 30, videoBitrateKbps: 3000 },
  balanced: { width: 1280, height: 720, fps: 60, videoBitrateKbps: 4500 },
};

export function qualitySpec(platform: Platform, quality: Quality): QualitySpec {
  if (quality === "best") return platform.best;
  const preset = PRESETS[quality];
  return {
    width: Math.min(preset.width, platform.best.width),
    height: Math.min(preset.height, platform.best.height),
    fps: Math.min(preset.fps, platform.best.fps),
    videoBitrateKbps: Math.min(preset.videoBitrateKbps, platform.best.videoBitrateKbps),
  };
}

/** Leave this much of the upload speed unused: it's never as steady as a speed test says. */
const UPLOAD_HEADROOM = 0.7;

/** The best preset that fits the upload speed alongside what's already being sent. */
export function recommendQuality(platform: Platform, uploadMbps: number, alreadyUsedKbps: number): Quality {
  const budget = uploadMbps * 1000 * UPLOAD_HEADROOM - alreadyUsedKbps - platform.audioBitrateKbps;
  if (platform.best.videoBitrateKbps <= budget) return "best";
  return qualitySpec(platform, "balanced").videoBitrateKbps <= budget ? "balanced" : "smooth";
}

/** Identical specs get the same id, so platforms with the same quality share one encode. */
export function renditionId(spec: QualitySpec, audioBitrateKbps: number): string {
  return `${spec.height}p${spec.fps}-${spec.videoBitrateKbps}k-a${audioBitrateKbps}`;
}

export function renditionBody(spec: QualitySpec, audioBitrateKbps: number) {
  return {
    id: renditionId(spec, audioBitrateKbps),
    resolution: { width: spec.width, height: spec.height },
    fps: spec.fps,
    videoBitrateKbps: spec.videoBitrateKbps,
    audioBitrateKbps,
    keyframeIntervalSec: 2,
    encoderPreference: ["h264_nvenc", "h264_amf", "libx264"],
  };
}

export function findRendition<
  R extends { resolution: "source" | { width: number; height: number }; fps: number; videoBitrateKbps?: number; audioBitrateKbps: number },
>(renditions: R[], spec: QualitySpec, audioBitrateKbps: number): R | undefined {
  return renditions.find(
    (r) =>
      r.resolution !== "source" &&
      r.resolution.width === spec.width &&
      r.resolution.height === spec.height &&
      r.fps === spec.fps &&
      r.videoBitrateKbps === spec.videoBitrateKbps &&
      r.audioBitrateKbps === audioBitrateKbps,
  );
}

export function uniqueLegId(base: string, existing: string[]): string {
  if (!existing.includes(base)) return base;
  let n = 2;
  while (existing.includes(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

export function joinStreamUrl(server: string, key: string): string {
  return `${server.trim().replace(/\/+$/, "")}/${key.trim().replace(/^\/+/, "")}`;
}

/** Best guess at a leg's platform from its id (hand-written configs use ids like "youtube-main"). */
export function platformOfLeg(legId: string): Platform | undefined {
  return PLATFORMS.find((p) => p.key !== "custom" && legId.toLowerCase().includes(p.key));
}

export type Tone = "live" | "ready" | "busy" | "bad" | "off";

export function legStatus(
  leg: { type: "rtmp-push" | "local-file"; state: string; enabled: boolean },
): { tone: Tone; label: string } {
  const recording = leg.type === "local-file";
  if (!leg.enabled) return { tone: "off", label: "Off" };
  switch (leg.state) {
    case "running":
      return { tone: "live", label: recording ? "Recording" : "Live" };
    case "starting":
      return { tone: "busy", label: "Connecting" };
    case "waiting":
      return { tone: "busy", label: "Waiting for OBS" };
    case "restarting":
      return { tone: "busy", label: "Reconnecting" };
    case "problem":
      return { tone: "bad", label: "Can't connect — still trying" };
    case "disk-full":
      return { tone: "bad", label: "Stopped: disk nearly full" };
    case "stopped":
      return recording ? { tone: "off", label: "Stopped" } : { tone: "ready", label: "Ready" };
    default:
      return { tone: "off", label: "Applying changes" };
  }
}
