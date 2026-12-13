import { describe, expect, it } from "vitest";
import {
  PLATFORMS,
  findRendition,
  joinStreamUrl,
  legStatus,
  platformOfLeg,
  qualitySpec,
  recommendQuality,
  renditionBody,
  uniqueLegId,
} from "../../web/src/platforms.js";
import { renditionSchema } from "../../src/config/schema.js";

const platform = (key: string) => PLATFORMS.find((p) => p.key === key)!;

describe("platform presets", () => {
  it("produces a valid rendition for every platform and quality", () => {
    for (const p of PLATFORMS) {
      for (const quality of ["smooth", "balanced", "best"] as const) {
        expect(renditionSchema.safeParse(renditionBody(qualitySpec(p, quality), p.audioBitrateKbps)).success).toBe(true);
      }
    }
  });

  it("never sends a platform more than its cap", () => {
    expect(qualitySpec(platform("facebook"), "balanced")).toEqual({ width: 1280, height: 720, fps: 30, videoBitrateKbps: 4000 });
  });

  it("recommends by what upload speed is left", () => {
    expect(recommendQuality(platform("youtube"), 40, 0)).toBe("best");
    expect(recommendQuality(platform("youtube"), 10, 0)).toBe("balanced");
    expect(recommendQuality(platform("youtube"), 20, 10_000)).toBe("smooth");
  });

  it("reuses a matching rendition so the encode is shared", () => {
    const spec = qualitySpec(platform("twitch"), "balanced");
    const existing = renditionBody(spec, 160);
    expect(findRendition([existing], spec, 160)).toBe(existing);
    expect(findRendition([existing], spec, 128)).toBeUndefined();
  });

  it("builds ids and URLs", () => {
    expect(uniqueLegId("youtube", ["youtube", "youtube-2"])).toBe("youtube-3");
    expect(joinStreamUrl("rtmp://x/live2/", " abc ")).toBe("rtmp://x/live2/abc");
    expect(platformOfLeg("twitch-main")?.name).toBe("Twitch");
    expect(platformOfLeg("vimeo")).toBeUndefined();
  });

  it("says Ready for a platform that simply hasn't gone live", () => {
    expect(legStatus({ type: "rtmp-push", state: "stopped", enabled: true }).label).toBe("Ready");
    expect(legStatus({ type: "local-file", state: "disk-full", enabled: true }).tone).toBe("bad");
  });
});
