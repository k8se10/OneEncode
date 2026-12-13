import type { RootConfig } from "../config/schema.js";
import { buildCombinedRelayAndRenditionsArgv, type RenditionEncodeTarget } from "../legs/argvBuilder.js";
import { superviseLeg, type LegSupervisor } from "../health/monitor.js";
import type { SourceGate } from "../health/sourceGate.js";

export type CombinedEncodeController = LegSupervisor;

/**
 * Pure argv construction for the combined process, split out so a manual
 * restart (see src/pipeline.ts) can rebuild the exact same command without
 * spawning a throwaway process just to get the argv back — same pattern
 * rendition/renditionProcess.ts used to use before it was folded in here.
 */
export function buildCombinedEncodeArgv(config: RootConfig, renditionTargets: RenditionEncodeTarget[]): string[] {
  return buildCombinedRelayAndRenditionsArgv(
    config.ingest.listenUrl,
    config.relay.url,
    { encoder: config.relay.encoder, preset: config.relay.preset, bitrateKbps: config.relay.bitrateKbps },
    renditionTargets,
    // config.relay.decodeHwaccel's schema type is "auto" | boolean, but by
    // the time a RootConfig reaches here it's always already been resolved
    // to a definite boolean by pipeline.ts's resolveDecodeHwaccel (real
    // hardware detection happens once at startup, not per-argv-build).
    // The === true narrowing is defensive typing, not expected runtime
    // behavior -- "auto" reaching this function would be a real bug
    // upstream, and this falls back to the safe default (off) rather than
    // crashing if that ever happens.
    { decodeHwaccel: config.relay.decodeHwaccel === true },
  );
}

/** ffmpeg's own wording when nothing is publishing to the ingest path. */
export function isIngestMissing(stderrTail: string[], ingestUrl: string): boolean {
  return stderrTail.some((line) => line.includes(`Error opening input file ${ingestUrl}`));
}

/**
 * Spawns the single combined decode+encode process: pulls the real
 * ingest, decodes it exactly once, and produces the relay's own mezzanine
 * re-encode plus one encode branch per unique rendition actually
 * referenced by an enabled leg — all from that one decode, in one
 * process. Destination legs still read the resulting rendition paths over
 * RTMP exactly as before; only the relay->rendition hop changed.
 *
 * This replaced a design where each rendition was its own process that
 * re-subscribed to the relay's RTMP publish and re-encoded it, because
 * that RTMP roundtrip itself measurably amplified frame-pacing jitter
 * (task #24, root cause confirmed via scripts/jitterNoRtmpHopTest.ts — see
 * argvBuilder.ts's buildCombinedRelayAndRenditionsArgv for the full
 * writeup). Supervised the same way as any destination leg (see
 * health/monitor.ts) — if the source drops mid-stream or this process
 * crashes, it gets restarted with backoff rather than taking the whole
 * pipeline down. Restarting it restarts the relay AND every rendition
 * together — they already implicitly depended on the relay being alive
 * (a rendition can't produce frames if the relay isn't decoding), so this
 * changes "each independently retries until the relay is back" into
 * "everything restarts together," not a materially new coupling risk.
 * Destination legs, the boundary that matters most for isolation since a
 * flaky platform shouldn't affect encoding, are unaffected — they remain
 * fully independent processes.
 */
export function startCombinedRelay(
  config: RootConfig,
  renditionTargets: RenditionEncodeTarget[],
  sourceGate?: SourceGate,
): CombinedEncodeController {
  const argv = buildCombinedEncodeArgv(config, renditionTargets);
  return superviseLeg({
    legId: "relay",
    encoderLabel: config.relay.encoder,
    buildArgv: () => argv,
    restartPolicy: config.restartPolicy,
    // OBS not streaming yet is normal: wait for it indefinitely. ffmpeg exits
    // at once in that case, and the hang detector only starts after frames.
    startupWatchdogMs: null,
    isSourceMissing: (stderrTail) => isIngestMissing(stderrTail, config.ingest.listenUrl),
    onLiveChange: (live) => sourceGate?.set(live),
  });
}
