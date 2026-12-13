import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Slot } from "./schedule.js";
import type { Quality } from "../downloads/ytdlp.js";
import type { Look } from "./style.js";
import type { Label } from "./label.js";
import type { Skip } from "../screens/match.js";
import type { TaughtScreen } from "../screens/screens.js";

export interface LibraryItem {
  id: string;
  title: string;
  /** 0 until known; the player reports it the first time a video plays. */
  durationSeconds: number;
  views: number;
  publishedText: string;
  status: "ok" | "flagged";
  flagReason: string;
  addedAt: string;
  /** Overrules the genre guessed from the title. */
  genre?: string;
  /** Overrules how the channel presents this video. */
  label?: Label;
  /** An ordinary upload; without it the video is a past live stream. */
  upload?: boolean;
  /** Removed from rotation by the streamer: never picked again until put back. */
  benched?: boolean;
  /** Stretches showing a waiting screen. */
  skips?: Skip[];
  /** A downloaded copy, and what it was saved as. */
  file?: string;
  fileQuality?: string;
}

export interface PlayRecord {
  id: string;
  playedAt: number;
}

export interface RerunData {
  version: 1;
  items: LibraryItem[];
  history: PlayRecord[];
  queue: string[];
  currentId: string | null;
  resumeSeconds: number;
  /** 0 turns the on-screen info bar off. */
  overlayEveryMinutes: number;
  /** Shown in the corner and on the info bar. */
  channelName: string;
  channelBug: boolean;
  slots: Slot[];
  /** Airings already started or dealt with. */
  aired: string[];
  /** While set, reruns are held: waiting for the streamer to confirm, or live. */
  hold: { kind: "standby" | "live"; title: string; since: number } | null;
  /** A rerun split by a live show, to be finished afterwards. */
  interrupted: { id: string; position: number } | null;
  /** Rerun slots that came due during a live show. */
  delayed: string[];
  /** The streamer's acceptance of the channel's risk notice; see terms.ts. */
  acceptedTerms: { version: number; at: string } | null;
  /** The streamer's proven channel; downloads are limited to it. */
  owners: Array<{ channelId: string; url: string; name: string }>;
  ownerCode: string | null;
  downloadFolder: string;
  quality: Quality;
  look: Look;
  label: Label;
  /** Seconds of countdown before the first video after Go Live. */
  openingSeconds: number;
  /** Broad kinds the channel isn't to pick for itself. */
  leftOut: string[];
  screens: TaughtScreen[];
  /** Stop streaming once nothing is left queued or due, instead of picking more. */
  endWhenDone: boolean;
  /** Scheduled YouTube streams the streamer said aren't live shows. */
  ignoredUpcoming: string[];
}

const MAX_HISTORY = 5000;
const MAX_AIRED = 200;

function empty(): RerunData {
  return {
    version: 1,
    items: [],
    history: [],
    queue: [],
    currentId: null,
    resumeSeconds: 0,
    overlayEveryMinutes: 15,
    channelName: "My Channel",
    channelBug: true,
    slots: [],
    aired: [],
    hold: null,
    interrupted: null,
    delayed: [],
    acceptedTerms: null,
    owners: [],
    ownerCode: null,
    downloadFolder: path.join(os.homedir(), "Videos", "OneEncode", "streams"),
    quality: { height: 0, fps: 0 },
    look: { theme: "genre", overrides: {} },
    label: "repeat",
    openingSeconds: 30,
    leftOut: [],
    screens: [],
    ignoredUpcoming: [],
    endWhenDone: false,
  };
}

export interface RerunStore {
  data: RerunData;
  save(): void;
  get(id: string): LibraryItem | undefined;
  /** Returns how many were new. Existing items keep their flags. */
  addOrUpdate(items: Array<Pick<LibraryItem, "id"> & Partial<LibraryItem>>): number;
  flag(id: string, reason: string): void;
  unflag(id: string): void;
  remove(id: string): boolean;
}

/**
 * The rerun library, play history and queue in one local JSON file. Writes are
 * atomic, and a file that fails to parse is copied aside rather than lost.
 * `filePath` of null keeps everything in memory (tests).
 */
export function createRerunStore(filePath: string | null): RerunStore {
  let data = empty();
  if (filePath && fs.existsSync(filePath)) {
    try {
      data = { ...empty(), ...(JSON.parse(fs.readFileSync(filePath, "utf8")) as Partial<RerunData>) };
      // Earlier versions held a single channel.
      const old = data as RerunData & { owner?: RerunData["owners"][number] | null };
      if (old.owner && !data.owners.length) data.owners = [old.owner];
      delete old.owner;
    } catch (err) {
      const backup = `${filePath}.corrupt-${Date.now()}`;
      fs.copyFileSync(filePath, backup);
      console.error(
        `[oneencode] couldn't read the rerun library (${err instanceof Error ? err.message : String(err)}); kept a copy at ${backup} and started fresh`,
      );
    }
  }

  const store: RerunStore = {
    data,
    save() {
      if (data.history.length > MAX_HISTORY) data.history.splice(0, data.history.length - MAX_HISTORY);
      if (data.aired.length > MAX_AIRED) data.aired.splice(0, data.aired.length - MAX_AIRED);
      if (!filePath) return;
      try {
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(`${filePath}.tmp`, JSON.stringify(data, null, 2), "utf8");
        fs.renameSync(`${filePath}.tmp`, filePath);
      } catch (err) {
        console.error(`[oneencode] couldn't save the rerun library: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    get: (id) => data.items.find((item) => item.id === id),
    addOrUpdate(items) {
      let added = 0;
      for (const next of items) {
        const existing = store.get(next.id);
        if (!existing) {
          data.items.push({
            title: next.id,
            durationSeconds: 0,
            views: 0,
            publishedText: "",
            status: "ok",
            flagReason: "",
            addedAt: new Date().toISOString(),
            ...next,
          });
          added++;
          continue;
        }
        if (next.title) existing.title = next.title;
        if (next.durationSeconds) existing.durationSeconds = next.durationSeconds;
        if (next.views) existing.views = next.views;
        if (next.publishedText) existing.publishedText = next.publishedText;
        if (next.upload) existing.upload = true;
      }
      store.save();
      return added;
    },
    flag(id, reason) {
      const item = store.get(id);
      if (!item) return;
      item.status = "flagged";
      item.flagReason = reason;
      store.save();
      console.warn(`[oneencode] reruns: flagged ${id}: ${reason}`);
    },
    unflag(id) {
      const item = store.get(id);
      if (!item) return;
      item.status = "ok";
      item.flagReason = "";
      store.save();
    },
    remove(id) {
      const index = data.items.findIndex((item) => item.id === id);
      if (index === -1) return false;
      data.items.splice(index, 1);
      data.queue = data.queue.filter((queued) => queued !== id);
      store.save();
      return true;
    },
  };
  return store;
}
