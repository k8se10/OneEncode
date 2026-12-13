import { describe, expect, it } from "vitest";
import { isLabel, labelFor, trackOf } from "../../src/reruns/label.js";

describe("on-screen labels", () => {
  it("has no live label to put on a recording", () => {
    expect(isLabel("live")).toBe(false);
  });

  it("takes the video's own setting, then music videos, then the channel's", () => {
    expect(labelFor("repeat", "none", "music")).toBe("none");
    expect(labelFor("repeat", undefined, "music")).toBe("music");
    expect(labelFor("none", undefined, "shooter")).toBe("none");
  });

  it("splits a music video's title into artist and song", () => {
    expect(trackOf("The Band - A Song (Official Video)")).toEqual({ artist: "The Band", song: "A Song" });
    expect(trackOf("Just a title [4K]")).toEqual({ artist: "", song: "Just a title" });
  });
});
