import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { LibraryItem, RerunStore } from "../reruns/store.js";
import { isVideoId } from "../reruns/youtube.js";
import { channelUrl, describe, formatArgs, run, ytdlp, type Quality, type Running } from "./ytdlp.js";

/**
 * Downloads copies of the streamer's own videos. Ownership is proven without
 * signing in: a one-off code goes in the channel description, and afterwards
 * only videos from that channel id are fetched.
 */

/** Kept free on top of what a download needs, so recording and Windows carry on. */
const SPARE_BYTES = 5e9;

export interface Job {
  id: string;
  title: string;
  stage: "checking" | "downloading" | "converting";
  percent: number;
  detail: string;
}

export interface Tools {
  describe: typeof describe;
  download: typeof ytdlp;
  convert(args: string[], onLine: (line: string) => void): Running;
  freeBytes(folder: string): number;
}

const realTools: Tools = {
  describe,
  download: ytdlp,
  convert: (args, onLine) => run("ffmpeg", args, onLine),
  freeBytes(folder) {
    const stats = fs.statfsSync(folder);
    return stats.bavail * stats.bsize;
  },
};

interface Format {
  filesize?: number;
  filesize_approx?: number;
  tbr?: number;
}

function sizeOf(video: Record<string, unknown>): number {
  const formats = (video.requested_formats as Format[] | undefined) ?? [video as Format];
  const duration = Number(video.duration) || 0;
  return formats.reduce((sum, f) => sum + (f.filesize ?? f.filesize_approx ?? ((f.tbr ?? 0) * 1000 * duration) / 8), 0);
}

const gigabytes = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`;

export function createDownloads(store: RerunStore, tools: Tools = realTools, onSaved: (id: string) => void = () => {}) {
  const queue: string[] = [];
  const failed = new Map<string, string>();
  let job: Job | null = null;
  let running: Running | null = null;
  let cancelled = false;

  function start(child: Running): Promise<void> {
    running = child;
    return child.done.finally(() => (running = null));
  }

  /** Drops to a lower frame rate by re-encoding, keeping the resolution. Returns the new file. */
  async function convert(file: string, fps: number, seconds: number): Promise<string> {
    const output = file.replace(/\.\w+$/, ` ${fps}fps.mp4`);
    const partial = `${output}.part.mp4`;
    const attempt = (encoder: string[]) =>
      start(
        tools.convert(
          ["-hide_banner", "-loglevel", "error", "-y", "-i", file, "-vf", `fps=${fps}`, ...encoder, "-c:a", "copy", "-progress", "pipe:1", partial],
          (line) => {
            const done = /^out_time_us=(\d+)/.exec(line);
            if (done && job && seconds) job.percent = Math.min(100, Number(done[1]) / 1e4 / seconds);
          },
        ),
      );
    if (job) Object.assign(job, { stage: "converting", percent: 0, detail: `to ${fps} fps` });
    try {
      // The graphics card first; the processor if it can't (or all its encoder sessions are busy).
      await attempt(["-c:v", "h264_nvenc", "-preset", "p5", "-rc", "vbr", "-cq", "19", "-b:v", "0"]);
    } catch (err) {
      if (cancelled) throw err;
      await attempt(["-c:v", "libx264", "-preset", "fast", "-crf", "18"]);
    }
    fs.renameSync(partial, output);
    fs.rmSync(file, { force: true });
    return output;
  }

  async function fetchOne(item: LibraryItem): Promise<void> {
    if (!store.data.owners.length) throw new Error("Prove a channel is yours first.");
    const quality = store.data.quality;
    const folder = store.data.downloadFolder;
    fs.mkdirSync(folder, { recursive: true });
    const url = `https://www.youtube.com/watch?v=${item.id}`;

    const video = await tools.describe(url, ["--no-playlist", ...formatArgs(quality)]);
    const owner = store.data.owners.find((o) => o.channelId === video.channel_id);
    if (!owner) throw new Error("That video isn't on your channel, so it can't be downloaded.");
    if (cancelled) throw new Error("Cancelled.");
    const sourceFps = Number(video.fps) || 0;
    const converting = quality.fps > 0 && sourceFps > quality.fps + 0.5;
    // Joining picture and sound needs the space twice over; converting, three times.
    const need = sizeOf(video) * (converting ? 3 : 2) + SPARE_BYTES;
    const free = tools.freeBytes(folder);
    if (free < need) throw new Error(`Not enough space: this needs about ${gigabytes(need)} free and the drive has ${gigabytes(free)}.`);

    if (job) Object.assign(job, { stage: "downloading", percent: 0, detail: "" });
    let file = "";
    await start(
      tools.download(
        [
          "--no-playlist",
          // Checked again by yt-dlp itself at the moment of downloading.
          "--match-filters", `channel_id=${owner.channelId}`,
          ...formatArgs(quality),
          "--windows-filenames", "--newline", "--progress",
          "--progress-template", "download:OE|%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s",
          "--print", "after_move:OEFILE|%(filepath)s",
          "--no-simulate",
          "-P", folder,
          "-o", "%(upload_date)s - %(title).100B [%(id)s].%(ext)s",
          "--", url,
        ],
        (line) => {
          if (line.startsWith("OEFILE|")) file = line.slice("OEFILE|".length);
          else if (line.startsWith("OE|") && job) {
            const [, percent, speed = "", left = ""] = line.split("|");
            job.percent = parseFloat(percent) || 0;
            job.detail = `${speed.trim()} · ${left.trim()} left`;
          }
        },
      ),
    );
    if (!file) throw new Error("The download finished without a file.");
    let fps = sourceFps;
    if (converting) {
      file = await convert(file, quality.fps, Number(video.duration) || 0);
      fps = quality.fps;
    }
    item.file = file;
    item.fileQuality = `${video.height ?? "?"}p${Math.round(fps) || ""}`;
    store.save();
    onSaved(item.id);
    console.log(`[oneencode] downloads: saved ${item.id} at ${item.fileQuality}`);
  }

  async function work(): Promise<void> {
    if (job) return;
    while (queue.length) {
      const item = store.get(queue.shift()!);
      if (!item) continue;
      cancelled = false;
      job = { id: item.id, title: item.title, stage: "checking", percent: 0, detail: "" };
      try {
        await fetchOne(item);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (!cancelled) failed.set(item.id, message);
        console.warn(`[oneencode] downloads: ${item.id}: ${message}`);
      }
      job = null;
    }
  }

  return {
    status() {
      return { job: job && { ...job }, waiting: [...queue], failed: Object.fromEntries(failed) };
    },
    /** A code to paste into the channel description; kept until the channel is verified. */
    ownerCode(): string {
      store.data.ownerCode ??= `oneencode-${randomBytes(4).toString("hex")}`;
      store.save();
      return store.data.ownerCode;
    },
    async verify(input: string): Promise<void> {
      const url = channelUrl(input);
      if (!url) throw new Error("Enter your channel's address, or its @name.");
      const code = store.data.ownerCode;
      if (!code) throw new Error("Get a code first.");
      const channel = await tools.describe(url, ["--flat-playlist", "--playlist-end", "1"]);
      const channelId = String(channel.channel_id ?? "");
      if (!/^UC[\w-]{22}$/.test(channelId)) throw new Error("That doesn't look like a YouTube channel.");
      if (!String(channel.description ?? "").includes(code)) {
        throw new Error("The code isn't in that channel's description yet. YouTube can take a minute to show a change.");
      }
      store.data.owners = [...store.data.owners.filter((o) => o.channelId !== channelId), { channelId, url, name: String(channel.channel ?? channel.title ?? url) }];
      store.data.ownerCode = null;
      store.save();
    },
    forget(channelId: string): void {
      store.data.owners = store.data.owners.filter((o) => o.channelId !== channelId);
      store.save();
    },
    /** Drops a channel that was being added. */
    cancelCode(): void {
      store.data.ownerCode = null;
      store.save();
    },
    /** Puts every proven channel's past streams and uploaded videos in the library. Returns how many were new. */
    async importStreams(): Promise<number> {
      if (!store.data.owners.length) throw new Error("Prove a channel is yours first.");
      const entries: Array<Record<string, unknown> & { upload: boolean }> = [];
      let failure: unknown;
      for (const owner of store.data.owners) {
        for (const tab of ["streams", "videos"]) {
          try {
            const list = await tools.describe(`${owner.url}/${tab}`, ["--flat-playlist"]);
            const found = (list.entries as Array<Record<string, unknown>> | undefined) ?? [];
            entries.push(...found.map((entry) => ({ ...entry, upload: tab === "videos" })));
          } catch (err) {
            // A channel without one of the tabs mustn't stop the rest.
            failure = err;
          }
        }
      }
      if (failure && !entries.length) throw failure;
      const videos = entries.flatMap((entry) => {
        const id = String(entry.id ?? "");
        // Upcoming and on-air streams can't be rerun yet.
        if (!isVideoId(id) || entry.live_status === "is_upcoming" || entry.live_status === "is_live") return [];
        const found = { id, title: String(entry.title ?? id), durationSeconds: Math.round(Number(entry.duration) || 0), views: Number(entry.view_count) || 0 };
        return [entry.upload ? { ...found, upload: true } : found];
      });
      return store.addOrUpdate(videos);
    },
    setOptions(folder: string | undefined, quality: Quality | undefined): void {
      if (folder !== undefined) {
        if (!path.isAbsolute(folder)) throw new Error("Give the folder's full path, such as D:\\Streams.");
        store.data.downloadFolder = path.normalize(folder);
      }
      if (quality) store.data.quality = quality;
      store.save();
    },
    enqueue(ids: string[]): void {
      if (!store.data.owners.length) throw new Error("Prove a channel is yours first.");
      for (const id of ids) {
        const item = store.get(id);
        if (!item || queue.includes(id) || job?.id === id || (item.file && fs.existsSync(item.file))) continue;
        failed.delete(id);
        queue.push(id);
      }
      void work();
    },
    cancel(): void {
      queue.length = 0;
      cancelled = true;
      running?.cancel();
    },
  };
}

export type Downloads = ReturnType<typeof createDownloads>;
