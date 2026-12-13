import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs";
import type { RerunStore } from "../reruns/store.js";
import { findSkips, HEIGHT, SIGNATURE_BYTES, splitSignatures, stillStretches, STEP, WIDTH, type ScreenKind } from "./match.js";

/** A screen the streamer has pointed out. */
export interface TaughtScreen {
  id: string;
  kind: ScreenKind;
  /** 32x18 RGB, base64. */
  signature: string;
  /** Small JPEG for the list, base64. */
  picture: string;
}

/** Runs ffmpeg and returns what it writes to standard output. */
export type Ffmpeg = (args: string[], input?: Buffer) => Promise<Buffer>;

const runFfmpeg: Ffmpeg = (args, input) =>
  new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", ...args], { windowsHide: true });
    const out: Buffer[] = [];
    let error = "";
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => (error = chunk.toString().trim().split("\n").at(-1) ?? error));
    child.stdin.on("error", () => {});
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(error || `ffmpeg stopped with code ${code}`))));
    child.stdin.end(input);
  });

const SIGNATURE_ARGS = ["-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"];
const PICTURE_ARGS = ["-frames:v", "1", "-f", "image2", "-c:v", "mjpeg", "pipe:1"];

export function createScreens(store: RerunStore, ffmpeg: Ffmpeg = runFfmpeg) {
  /** Frame signatures per video file, so teaching another screen doesn't reread it. */
  const cache = new Map<string, Uint8Array[]>();
  let scanning: string | null = null;
  let queue: Promise<void> = Promise.resolve();

  function fileOf(id: string): string {
    const file = store.get(id)?.file;
    if (!file || !fs.existsSync(file)) throw new Error("Download that video first.");
    return file;
  }

  async function framesOf(file: string): Promise<Uint8Array[]> {
    const known = cache.get(file);
    if (known) return known;
    // Everything but the keyframes is thrown away before decoding: enough to spot a screen, in seconds
    // rather than an hour. Decoder hints for this are ignored by some codecs and containers.
    const raw = await ffmpeg(["-bsf:v", "noise=drop=not(key)", "-i", file, "-an", "-vf", `fps=1/${STEP},scale=${WIDTH}:${HEIGHT}`, ...SIGNATURE_ARGS]);
    const frames = splitSignatures(raw);
    cache.set(file, frames);
    return frames;
  }

  const frameAt = (file: string, seconds: number, width: number) =>
    ffmpeg(["-ss", String(Math.max(0, seconds)), "-i", file, "-vf", `scale=${width}:-2`, ...PICTURE_ARGS]);

  async function scanOne(id: string): Promise<void> {
    const item = store.get(id);
    if (!item?.file || !fs.existsSync(item.file)) return;
    scanning = id;
    try {
      const screens = store.data.screens.map((s) => ({ kind: s.kind, signature: new Uint8Array(Buffer.from(s.signature, "base64")) }));
      item.skips = screens.length ? findSkips(await framesOf(item.file), screens) : [];
      store.save();
      console.log(`[oneencode] screens: ${id}: ${item.skips.length} stretch(es) to skip`);
    } catch (err) {
      console.warn(`[oneencode] screens: couldn't scan ${id}: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      scanning = null;
    }
  }

  /** One scan at a time; resolves when these are done. */
  function scan(ids: string[]): Promise<void> {
    queue = queue.then(async () => {
      for (const id of ids) await scanOne(id);
    });
    return queue;
  }
  const rescan = () => void scan(store.data.items.filter((item) => item.file).map((item) => item.id));

  async function add(kind: ScreenKind, signature: Buffer, picture: Buffer): Promise<void> {
    if (signature.length < SIGNATURE_BYTES) throw new Error("That picture couldn't be read.");
    store.data.screens.push({
      id: randomBytes(4).toString("hex"),
      kind,
      signature: signature.subarray(0, SIGNATURE_BYTES).toString("base64"),
      picture: picture.toString("base64"),
    });
    store.save();
    rescan();
  }

  return {
    scan,
    scanning: () => scanning,
    frame: (id: string, seconds: number) => frameAt(fileOf(id), seconds, 640),
    /** "This moment of this video is my screen." */
    async mark(id: string, seconds: number, kind: ScreenKind): Promise<void> {
      const file = fileOf(id);
      const picture = await frameAt(file, seconds, 320);
      const signature = await ffmpeg(["-ss", String(Math.max(0, seconds)), "-i", file, "-frames:v", "1", "-vf", `scale=${WIDTH}:${HEIGHT}`, ...SIGNATURE_ARGS]);
      await add(kind, signature, picture);
    },
    /** The streamer's own artwork for a screen. */
    async upload(image: Buffer, kind: ScreenKind): Promise<void> {
      const signature = await ffmpeg(["-i", "pipe:0", "-frames:v", "1", "-vf", `scale=${WIDTH}:${HEIGHT}`, ...SIGNATURE_ARGS], image);
      const picture = await ffmpeg(["-i", "pipe:0", "-vf", "scale=320:-2", ...PICTURE_ARGS], image);
      await add(kind, signature, picture);
    },
    remove(screenId: string): void {
      store.data.screens = store.data.screens.filter((s) => s.id !== screenId);
      store.save();
      rescan();
    },
    async suggest(id: string): Promise<Array<{ from: number; to: number; picture: string }>> {
      const file = fileOf(id);
      const runs = stillStretches(await framesOf(file));
      const out = [];
      for (const run of runs) out.push({ ...run, picture: (await frameAt(file, (run.from + run.to) / 2, 240)).toString("base64") });
      return out;
    },
  };
}
