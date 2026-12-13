/**
 * "Is there video to read right now?" The combined encode sets it; destination
 * legs wait on it instead of spawning (and failing) while there's nothing to
 * pull. One gate outlives every restart of the combined process, so legs stay
 * attached to whichever instance is currently running.
 */
export interface SourceGate {
  isLive(): boolean;
  set(live: boolean): void;
  /** Resolves immediately if live, otherwise at the next set(true). */
  whenLive(): Promise<void>;
}

export function createSourceGate(): SourceGate {
  let live = false;
  let waiters: Array<() => void> = [];
  return {
    isLive: () => live,
    set(next) {
      live = next;
      if (!live) return;
      const resolved = waiters;
      waiters = [];
      for (const resolve of resolved) resolve();
    },
    whenLive: () => (live ? Promise.resolve() : new Promise((resolve) => waiters.push(resolve))),
  };
}
