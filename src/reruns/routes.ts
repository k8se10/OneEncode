import path from "node:path";
import { Router, type Request, type Response, type NextFunction } from "express";
import { createEngine, type PlayerEvent } from "./engine.js";
import { createRerunStore } from "./store.js";
import { fetchTitle, parseVideoIds } from "./youtube.js";

const PLAYER_EVENTS: PlayerEvent[] = ["playing", "progress", "duration", "ended", "error"];
const MAX_ADD = 500;

/** The player page needs no token (OBS just loads a URL), so make sure only this PC's own pages can drive it. */
function localPlayerOnly(req: Request, res: Response, next: NextFunction): void {
  // A foreign Host header means DNS rebinding; a missing custom header means a cross-site form or image post
  // (browsers won't send one cross-origin without a preflight, which is never granted).
  const local = req.hostname === "localhost" || req.hostname === "127.0.0.1";
  if (!local || (req.method !== "GET" && req.get("x-oneencode-player") !== "1")) {
    res.sendStatus(403);
    return;
  }
  res.set("Cache-Control", "no-store");
  next();
}

export function startReruns(dataFile: string | null = path.resolve(process.cwd(), "state/reruns.json"), lookupTitle = fetchTitle) {
  const store = createRerunStore(dataFile);
  const engine = createEngine(store);
  const ticker = setInterval(() => engine.tick(), 1000);
  ticker.unref();

  const player = Router();
  player.use(localPlayerOnly);
  player.get("/state", (_req, res) => {
    res.json(engine.snapshot());
  });
  player.post("/event", (req, res) => {
    const { seq, type, value } = (req.body ?? {}) as { seq?: unknown; type?: unknown; value?: unknown };
    if (typeof seq !== "number" || !PLAYER_EVENTS.includes(type as PlayerEvent)) {
      res.sendStatus(400);
      return;
    }
    engine.event(seq, type as PlayerEvent, Math.max(0, Math.floor(Number(value) || 0)));
    res.sendStatus(204);
  });

  /** Titles arrive one at a time after the add returns, so a big paste doesn't hang the page. */
  async function fillTitles(ids: string[]): Promise<void> {
    for (const id of ids) {
      if (store.get(id)?.title !== id) continue;
      const title = await lookupTitle(id);
      if (title !== id && store.get(id)) store.addOrUpdate([{ id, title }]);
    }
  }

  const control = Router();
  control.get("/", (_req, res) => {
    res.json({
      ...engine.status(),
      queue: store.data.queue,
      items: store.data.items,
      overlayEveryMinutes: store.data.overlayEveryMinutes,
    });
  });
  control.post("/add", (req, res) => {
    const ids = parseVideoIds(String(req.body?.text ?? "")).slice(0, MAX_ADD);
    if (!ids.length) {
      res.status(400).json({ error: "No YouTube video links found in that text." });
      return;
    }
    const added = store.addOrUpdate(ids.map((id) => ({ id })));
    void fillTitles(ids);
    res.json({ added, found: ids.length });
  });
  control.post("/settings", (req, res) => {
    const minutes = Number(req.body?.overlayEveryMinutes);
    if (!Number.isFinite(minutes) || minutes < 0 || minutes > 240) {
      res.status(400).json({ error: "The overlay interval must be 0 to 240 minutes." });
      return;
    }
    store.data.overlayEveryMinutes = Math.round(minutes);
    store.save();
    res.json({ ok: true });
  });

  const actions = { skip: engine.skip, pause: engine.pause, resume: engine.resume, reshuffle: engine.reshuffle };
  for (const [name, action] of Object.entries(actions)) {
    control.post(`/${name}`, (_req, res) => {
      action();
      res.json({ ok: true });
    });
  }

  const itemActions: Record<string, (id: string) => void> = {
    play: (id) => void engine.playNow(id),
    queue: engine.enqueue,
    unqueue: engine.dequeue,
    flag: (id) => {
      store.flag(id, "flagged by you");
      engine.removed(id);
    },
    unflag: (id) => store.unflag(id),
    remove: (id) => {
      store.remove(id);
      engine.removed(id);
    },
  };
  for (const [name, action] of Object.entries(itemActions)) {
    control.post(`/items/:id/${name}`, (req, res) => {
      const { id } = req.params as { id: string };
      if (!store.get(id)) {
        res.status(404).json({ error: "That video isn't in the library." });
        return;
      }
      action(id);
      res.json({ ok: true });
    });
  }

  return { store, engine, player, control, close: () => clearInterval(ticker) };
}

export type Reruns = ReturnType<typeof startReruns>;
