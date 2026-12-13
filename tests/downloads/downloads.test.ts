import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDownloads, type Tools } from "../../src/downloads/downloads.js";
import { channelUrl, formatArgs } from "../../src/downloads/ytdlp.js";
import { createRerunStore } from "../../src/reruns/store.js";

const MINE = "UC" + "a".repeat(22);
const id = "aaaaaaaaaaa";
let folder: string;

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "oneencode-dl-"));
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

function setup(free = 1e12) {
  const store = createRerunStore(null);
  store.data.downloadFolder = folder;
  store.addOrUpdate([{ id, title: "A stream" }]);
  let description = "about me";
  let tabs: Record<string, string[]> = {};
  const downloaded: string[][] = [];
  const converted: string[][] = [];
  const finished = { done: Promise.resolve(), cancel: () => {} };
  const tools: Tools = {
    describe: async (url) => ({
      channel_id: MINE,
      channel: "Me",
      description,
      fps: 60,
      height: 2160,
      duration: 3600,
      filesize_approx: 1e9,
      entries: (tabs[url.split("/").at(-1)!] ?? []).map((entry) => ({ id: entry, title: entry })),
    }),
    download: (args, onLine) => {
      downloaded.push(args);
      onLine(`OEFILE|${path.join(folder, "stream.webm")}`);
      return finished;
    },
    convert: (args) => {
      converted.push(args);
      fs.writeFileSync(args.at(-1)!, "");
      return finished;
    },
    freeBytes: () => free,
  };
  const downloads = createDownloads(store, tools);
  return { store, downloads, downloaded, converted, describeAs: (text: string, listed: Record<string, string[]> = {}) => {
    description = text;
    tabs = listed;
  } };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

async function verified(context: ReturnType<typeof setup>) {
  context.describeAs(`hello ${context.downloads.ownerCode()}`);
  await context.downloads.verify("@me.channel");
}

describe("downloading your own videos", () => {
  it("needs the code in the channel description", async () => {
    const context = setup();
    context.downloads.ownerCode();
    await expect(context.downloads.verify("@me.channel")).rejects.toThrow(/code/);
    expect(() => context.downloads.enqueue([id])).toThrow(/yours/);
    await verified(context);
    expect(context.store.data.owners.map((o) => o.channelId)).toEqual([MINE]);
  });

  it("keeps each verified channel until it is removed", async () => {
    const context = setup();
    await verified(context);
    context.store.data.owners.push({ channelId: "UC" + "c".repeat(22), url: "u", name: "Second" });
    context.downloads.forget(MINE);
    expect(context.store.data.owners.map((o) => o.name)).toEqual(["Second"]);
  });

  it("imports uploads as well as past streams", async () => {
    const context = setup();
    await verified(context);
    context.describeAs("", { streams: ["sssssssssss"], videos: ["vvvvvvvvvvv"] });
    expect(await context.downloads.importStreams()).toBe(2);
    expect(context.store.get("vvvvvvvvvvv")?.upload).toBe(true);
    expect(context.store.get("sssssssssss")?.upload).toBeUndefined();
  });

  it("refuses a video from another channel", async () => {
    const context = setup();
    await verified(context);
    context.store.data.owners[0].channelId = "UC" + "b".repeat(22);
    context.downloads.enqueue([id]);
    await settled();
    expect(context.downloaded).toHaveLength(0);
    expect(context.downloads.status().failed[id]).toMatch(/isn't on your channel/);
  });

  it("saves at source quality and also tells yt-dlp to check the channel", async () => {
    const context = setup();
    await verified(context);
    context.downloads.enqueue([id]);
    await settled();
    expect(context.downloaded[0]).toContain(`channel_id=${MINE}`);
    expect(context.converted).toHaveLength(0);
    expect(context.store.get(id)?.fileQuality).toBe("2160p60");
  });

  it("converts to 30 fps only when asked and the source is faster", async () => {
    const context = setup();
    await verified(context);
    context.store.data.quality = { height: 0, fps: 30 };
    context.downloads.enqueue([id]);
    await settled();
    expect(context.converted[0]).toContain("fps=30");
    expect(context.store.get(id)?.fileQuality).toBe("2160p30");
  });

  it("won't start without room for it", async () => {
    const context = setup(6e9);
    await verified(context);
    context.downloads.enqueue([id]);
    await settled();
    expect(context.downloaded).toHaveLength(0);
    expect(context.downloads.status().failed[id]).toMatch(/Not enough space/);
  });
});

describe("yt-dlp arguments", () => {
  it("chooses resolution before frame rate", () => {
    expect(formatArgs({ height: 0, fps: 0 })).toContain("res,fps,proto,vcodec:vp9,br");
    expect(formatArgs({ height: 1080, fps: 30 })).toContain("res:1080,fps:30,proto,vcodec:vp9,br");
  });

  it("accepts only YouTube channel addresses", () => {
    expect(channelUrl("@me.channel")).toBe("https://www.youtube.com/@me.channel");
    expect(channelUrl("youtube.com/@me/streams")).toBe("https://www.youtube.com/@me");
    expect(channelUrl("https://evil.example/@me")).toBeNull();
    expect(channelUrl("https://www.youtube.com/watch?v=aaaaaaaaaaa")).toBeNull();
  });
});
