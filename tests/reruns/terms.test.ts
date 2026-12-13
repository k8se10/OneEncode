import express from "express";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startReruns } from "../../src/reruns/routes.js";
import { TERMS_VERSION } from "../../src/reruns/terms.js";

let close: () => void;
let base: string;

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  const reruns = startReruns(null, async (id) => id);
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
afterEach(() => close());

const post = (path: string, body: unknown) =>
  fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const state = async () => (await (await fetch(`${base}/player-api/state`)).json()) as { videoId: string | null };

describe("rerun channel risk notice", () => {
  it("blocks changes and playback until the current version is accepted", async () => {
    expect((await post("/reruns/add", { text: "aaaaaaaaaaa" })).status).toBe(403);
    expect((await state()).videoId).toBeNull();

    expect((await post("/reruns/accept", { version: TERMS_VERSION - 1 })).status).toBe(409);
    expect((await post("/reruns/accept", { version: TERMS_VERSION })).status).toBe(200);

    expect((await post("/reruns/add", { text: "aaaaaaaaaaa" })).status).toBe(200);
    expect((await state()).videoId).toBe("aaaaaaaaaaa");
  });
});
