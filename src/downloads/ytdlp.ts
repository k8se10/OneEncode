import fs from "node:fs";
import { spawn } from "node:child_process";
import readline from "node:readline";
import { resourcePath } from "../paths.js";

/** Everything that talks to yt-dlp. It does the YouTube side so OneEncode doesn't carry its own extractor. */

export interface Quality {
  /** 0 takes the best YouTube has. */
  height: 0 | 2160 | 1440 | 1080 | 720;
  /** 0 keeps the stream's own frame rate. */
  fps: 0 | 60 | 30;
}

export const HEIGHTS: Quality["height"][] = [0, 2160, 1440, 1080, 720];
export const FRAME_RATES: Quality["fps"][] = [0, 60, 30];

/**
 * Resolution is chosen first, then frame rate within it, so asking for 30 fps
 * never silently drops to a tiny picture: see downloads.ts for the conversion.
 * Direct files come before streaming playlists, whose size is only a peak guess.
 */
export function formatArgs({ height, fps }: Quality): string[] {
  const sort = [height ? `res:${height}` : "res", fps ? `fps:${fps}` : "fps", "proto", "vcodec:vp9", "br"].join(",");
  return ["-f", "bv*+ba/b", "-S", sort, "--merge-output-format", "mp4/webm/mkv"];
}

/** A channel page URL from what a person would type, or null. */
export function channelUrl(input: string): string | null {
  const text = input.trim();
  if (/^@[\w.-]{3,100}$/.test(text)) return `https://www.youtube.com/${text}`;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (!/^(www\.|m\.)?youtube\.com$/i.test(url.hostname)) return null;
  const match = /^\/(@[\w.%-]+|channel\/UC[\w-]{22}|c\/[\w.%-]+|user\/[\w.-]+)(\/|$)/.exec(url.pathname);
  return match ? `https://www.youtube.com/${match[1]}` : null;
}

function executable(): string {
  const bundled = resourcePath("tools/yt-dlp/yt-dlp.exe");
  return fs.existsSync(bundled) ? bundled : "yt-dlp";
}

/** YouTube needs a JavaScript runtime; this process (Node, or Electron acting as Node) is one. */
function baseArgs(): string[] {
  return ["--ignore-config", "--no-update", "--no-warnings", "--encoding", "utf-8", "--js-runtimes", `node:${process.execPath}`];
}

export interface Running {
  done: Promise<void>;
  cancel(): void;
}

/** Runs a program, handing over its output a line at a time. Rejects with its last error line. */
export function run(command: string, args: string[], onLine: (line: string) => void): Running {
  const child = spawn(command, args, {
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  });
  let lastError = "";
  let cancelled = false;
  readline.createInterface({ input: child.stdout! }).on("line", onLine);
  readline.createInterface({ input: child.stderr! }).on("line", (line) => {
    if (line.trim()) lastError = line.trim();
    onLine(line);
  });
  const done = new Promise<void>((resolve, reject) => {
    child.on("error", (err: NodeJS.ErrnoException) =>
      reject(new Error(err.code === "ENOENT" ? `${command.endsWith("ffmpeg") ? "ffmpeg" : "yt-dlp"} isn't installed.` : err.message)),
    );
    child.on("close", (code) => {
      if (cancelled) reject(new Error("Cancelled."));
      else if (code === 0) resolve();
      else reject(new Error(lastError.replace(/^ERROR:\s*/, "") || `stopped with code ${code}`));
    });
  });
  return {
    done,
    cancel() {
      cancelled = true;
      if (process.platform === "win32" && child.pid) {
        spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
      } else child.kill();
    },
  };
}

export function ytdlp(args: string[], onLine: (line: string) => void): Running {
  return run(executable(), [...baseArgs(), ...args], onLine);
}

/** yt-dlp's JSON description of a channel, playlist or video. */
export async function describe(url: string, extra: string[] = []): Promise<Record<string, unknown>> {
  let json = "";
  await ytdlp(["-J", ...extra, "--", url], (line) => {
    if (line.startsWith("{")) json = line;
  }).done;
  if (!json) throw new Error("YouTube didn't return anything for that.");
  return JSON.parse(json) as Record<string, unknown>;
}
