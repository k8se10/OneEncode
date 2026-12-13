import { loadConfig } from "./config/load.js";
import { watchConfigForHotReload } from "./config/watcher.js";
import { startPipeline } from "./pipeline.js";
import { startUiServer } from "./ui/server.js";

/** Startup shared by the command line (index.ts) and the desktop app (electron/main.ts). */
export interface RunningApp {
  /** The dashboard address, already signed in. */
  url: string;
  isLive(): boolean;
  shutdown(): Promise<void>;
}

/** Last line of defence: one unforeseen error must not end every live stream. */
export function keepRunningThroughErrors(): void {
  process.on("uncaughtException", (err) => console.error("[oneencode] unexpected error (still running):", err));
  process.on("unhandledRejection", (err) => console.error("[oneencode] unexpected error (still running):", err));
}

/** Throws ConfigError when the settings files are invalid. */
export async function startOneEncode(options: {
  onListening?: () => void;
  onListenError: (message: string) => void;
}): Promise<RunningApp> {
  const { config, destinations, usingDefaultConfig } = loadConfig();
  if (usingDefaultConfig) {
    console.log(
      `[oneencode] no config/legs.local.yaml found — generated a safe default (config/legs.default.yaml: one local-file leg, no real platform credentials needed). Customize it via the dashboard or config/legs.local.yaml; see docs/CONFIGURATION.md.`,
    );
  }

  const pipeline = await startPipeline(config, destinations);
  const configWatcher = watchConfigForHotReload(pipeline);
  console.log(`[oneencode] watching config/legs.local.yaml and config/secrets.local.yaml for changes (hot-reload, no restart needed)`);
  const ui = startUiServer(pipeline, {
    usingDefaultConfig,
    onListening: options.onListening,
    onListenError: (message) => void pipeline.stopAll().finally(() => options.onListenError(message)),
  });

  let stopping: Promise<void> | null = null;
  return {
    // Passing the token in this URL is a deliberate, documented relaxation of
    // "never put the token in a URL" (CLAUDE.md's UI code rules), so opening
    // the dashboard needs no manual step. The frontend strips it from the
    // address bar immediately after reading it.
    url: `http://127.0.0.1:${ui.port}/?token=${ui.token}`,
    isLive: () => pipeline.isArmed(),
    shutdown: () =>
      (stopping ??= (async () => {
        configWatcher.close();
        ui.close();
        await pipeline.stopAll();
      })()),
  };
}
