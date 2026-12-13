import express from "express";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startReruns } from "../../src/reruns/routes.js";
import { TERMS_VERSION } from "../../src/reruns/terms.js";

const id = "aaaaaaaaaaa";
let close: () => void;
let base: string;
let file: string;
let reruns: ReturnType<typeof startReruns>;

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "oneencode-media-")), "stream.mp4");
  fs.writeFileSync(file, "0123456789");
  reruns = startReruns(null, async (video) => video);
  const app = express();
  app.use(express.json());
  app.use("/player-api", reruns.player);
  app.use("/reruns", reruns.control);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => {
    reruns.close();
    server.close();
  };
});
afterEach(() => {
  close();
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

const post = (route: string, body: unknown) =>
  fetch(base + route, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const state = async () => (await (await fetch(`${base}/player-api/state`)).json()) as { videoId: string | null };

describe("downloaded files and the download notice", () => {
  it("guards downloading with the current notice, and nothing else", async () => {
    expect((await post("/reruns/add", { text: id })).status).toBe(200);
    expect((await post("/reruns/downloads/start", { ids: [id] })).status).toBe(403);
    expect((await post("/reruns/accept", { version: TERMS_VERSION - 1 })).status).toBe(409);
    expect((await post("/reruns/accept", { version: TERMS_VERSION })).status).toBe(200);
    // Past the notice, the next guard is proving the channel.
    expect((await post("/reruns/downloads/start", { ids: [id] })).status).toBe(400);
  });

  it("plays only a downloaded file, and serves it in ranges so it can be sought", async () => {
    await post("/reruns/add", { text: id });
    await post("/reruns/air/start", { openingSeconds: 0 });
    expect((await state()).videoId).toBeNull();
    expect((await fetch(`${base}/player-api/media/${id}`)).status).toBe(404);

    reruns.store.get(id)!.file = file;
    // A preview shows it without putting anything on air.
    const peek = (await (await fetch(`${base}/player-api/peek?video=${id}`)).json()) as { videoId: string };
    expect(peek.videoId).toBe(id);
    expect(reruns.store.data.history).toHaveLength(0);

    // When one finishes, the preview gets the next, and the channel is left alone.
    await post("/reruns/add", { text: "bbbbbbbbbbb" });
    reruns.store.get("bbbbbbbbbbb")!.file = file;
    const next = (await (await fetch(`${base}/player-api/peek?video=${id}&done=${id}`)).json()) as { videoId: string };
    expect(next.videoId).toBe("bbbbbbbbbbb");
    expect(reruns.store.data.history).toHaveLength(0);
    reruns.store.remove("bbbbbbbbbbb");
    expect((await state()).videoId).toBe(id);
    const part = await fetch(`${base}/player-api/media/${id}`, { headers: { Range: "bytes=2-4" } });
    expect(part.status).toBe(206);
    expect(await part.text()).toBe("234");
  });

  it("deletes the download only when asked to", async () => {
    await post("/reruns/add", { text: `${id} bbbbbbbbbbb` });
    const other = path.join(path.dirname(file), "other.mp4");
    fs.writeFileSync(other, "keep");
    reruns.store.get(id)!.file = file;
    reruns.store.get("bbbbbbbbbbb")!.file = other;

    expect((await post("/reruns/items/bbbbbbbbbbb/remove", { deleteFile: false })).status).toBe(200);
    expect(fs.existsSync(other)).toBe(true);
    expect((await post(`/reruns/items/${id}/remove`, { deleteFile: true })).status).toBe(200);
    expect(fs.existsSync(file)).toBe(false);
    expect(reruns.store.data.items).toHaveLength(0);
  });
});
