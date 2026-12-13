import fs from "node:fs";
import path from "node:path";
import type { DiskGuardConfig } from "../config/schema.js";

/**
 * Keeps local recordings from filling the disk. Only recordings are ever
 * stopped — live destinations don't write anything and keep running.
 */
export interface ArchiveLeg {
  id: string;
  outputDir: string;
  filenamePattern: string;
  /** False when something other than this guard has stopped the leg. */
  active: boolean;
}

export interface DiskGuardDeps {
  getArchives(): ArchiveLeg[];
  getSettings(): DiskGuardConfig;
  stop(legId: string): Promise<void>;
  resume(legId: string): Promise<void>;
  freeBytes?: (dir: string) => Promise<number>;
}

export interface DiskGuard {
  check(): Promise<void>;
  /** True while a recording is stopped because of this guard. */
  isHolding(legId: string): boolean;
  /** The user stopped or started the leg themselves; it's theirs again. */
  forget(legId: string): void;
  problems(): string[];
  start(intervalMs?: number): void;
  close(): void;
}

const GB = 1024 ** 3;
/** A stopped recording resumes only once there's comfortably more than the floor, so it can't flap. */
const RESUME_FACTOR = 2;
/** Never delete anything written this recently: it may be the recording in progress. */
const MIN_DELETE_AGE_MS = 60_000;

async function defaultFreeBytes(dir: string): Promise<number> {
  await fs.promises.mkdir(dir, { recursive: true });
  const stats = await fs.promises.statfs(dir);
  return stats.bavail * stats.bsize;
}

/** Matches only files this leg itself names, or undefined if its pattern can't tell them apart. */
export function recordingMatcher(filenamePattern: string): RegExp | undefined {
  if (!filenamePattern.includes("{timestamp}")) return undefined;
  const escaped = filenamePattern.split("{timestamp}").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`^${escaped.join("\\d{4}-\\d{2}-\\d{2}T\\d{2}-\\d{2}-\\d{2}-\\d{3}Z")}$`);
}

/**
 * Deletes this leg's oldest recordings until `dir` has `targetBytes` free. The
 * newest one is always kept.
 */
async function deleteOldest(
  dir: string,
  matcher: RegExp,
  targetBytes: number,
  freeBytes: (dir: string) => Promise<number>,
): Promise<void> {
  const names = (await fs.promises.readdir(dir)).filter((name) => matcher.test(name));
  // The timestamp is ISO, so name order is age order.
  names.sort();
  names.pop();
  for (const name of names) {
    if ((await freeBytes(dir)) >= targetBytes) return;
    const filePath = path.join(dir, name);
    try {
      const { mtimeMs } = await fs.promises.stat(filePath);
      if (Date.now() - mtimeMs < MIN_DELETE_AGE_MS) continue;
      await fs.promises.unlink(filePath);
      console.warn(`[oneencode] low disk space: deleted old recording ${filePath}`);
    } catch (err) {
      console.warn(`[oneencode] couldn't delete ${filePath}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

export function createDiskGuard(deps: DiskGuardDeps): DiskGuard {
  const freeBytes = deps.freeBytes ?? defaultFreeBytes;
  const holding = new Set<string>();
  const messages = new Map<string, { kind: "warn" | "stopped"; text: string }>();
  let timer: NodeJS.Timeout | undefined;
  let checking = false;

  function report(legId: string, kind: "warn" | "stopped" | undefined, text = ""): void {
    const previous = messages.get(legId)?.kind;
    if (!kind) {
      messages.delete(legId);
      return;
    }
    messages.set(legId, { kind, text });
    if (kind !== previous) console.warn(`[oneencode] ${text}`);
  }

  async function checkLeg(leg: ArchiveLeg): Promise<void> {
    const settings = deps.getSettings();
    const dir = path.resolve(process.cwd(), leg.outputDir);
    let free = await freeBytes(dir);

    const matcher = recordingMatcher(leg.filenamePattern);
    if (settings.deleteOldRecordings && matcher && free < settings.warnFreeGb * GB) {
      await deleteOldest(dir, matcher, settings.warnFreeGb * GB, freeBytes);
      free = await freeBytes(dir);
    }

    const where = path.parse(dir).root;
    const left = `${(free / GB).toFixed(1)} GB free on ${where}`;

    if (holding.has(leg.id)) {
      if (free < settings.stopFreeGb * RESUME_FACTOR * GB) {
        report(leg.id, "stopped", `Recording "${leg.id}" is stopped: only ${left}. Live destinations are unaffected.`);
        return;
      }
      holding.delete(leg.id);
      report(leg.id, undefined);
      console.log(`[oneencode] disk space is back — resuming recording "${leg.id}"`);
      await deps.resume(leg.id);
      return;
    }

    if (leg.active && free < settings.stopFreeGb * GB) {
      holding.add(leg.id);
      report(leg.id, "stopped", `Recording "${leg.id}" is stopped: only ${left}. Live destinations are unaffected.`);
      await deps.stop(leg.id);
      return;
    }

    if (leg.active && free < settings.warnFreeGb * GB) {
      report(leg.id, "warn", `Low disk space: ${left}. Recording "${leg.id}" stops below ${settings.stopFreeGb} GB.`);
    } else {
      report(leg.id, undefined);
    }
  }

  async function check(): Promise<void> {
    if (checking) return;
    checking = true;
    try {
      const archives = deps.getArchives();
      const ids = new Set(archives.map((leg) => leg.id));
      for (const id of [...holding, ...messages.keys()]) {
        if (!ids.has(id)) {
          holding.delete(id);
          messages.delete(id);
        }
      }
      for (const leg of archives) {
        try {
          await checkLeg(leg);
        } catch (err) {
          console.warn(`[oneencode] couldn't check disk space for "${leg.id}": ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    } finally {
      checking = false;
    }
  }

  return {
    check,
    isHolding: (legId) => holding.has(legId),
    forget: (legId) => {
      holding.delete(legId);
      messages.delete(legId);
    },
    // Two recordings on one disk would otherwise repeat the same warning.
    problems: () => [...new Set([...messages.values()].map((m) => m.text))],
    start: (intervalMs = 10_000) => {
      void check();
      timer = setInterval(() => void check(), intervalMs);
      timer.unref();
    },
    close: () => {
      if (timer) clearInterval(timer);
    },
  };
}
