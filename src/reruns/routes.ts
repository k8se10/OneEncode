import fs from "node:fs";
import path from "node:path";
import express, { Router, type Request, type Response, type NextFunction } from "express";
import { createEngine, type PlayerEvent, type PlayerSnapshot, type SlotInput } from "./engine.js";
import { createLogoStore, MAX_LOGO_BYTES } from "./logo.js";
import { CATEGORIES, GENRES, genreFromTitle } from "./genre.js";
import { isLabel, labelFor, trackOf, type Label } from "./label.js";
import { cleanOverrides, COLOUR_THEMES, FIELDS, GENRE_THEMES, resolveStyle, THEME_KEYS } from "./style.js";
import { createDownloads } from "../downloads/downloads.js";
import { createScreens } from "../screens/screens.js";
import { SCREEN_KINDS, type ScreenKind } from "../screens/match.js";
import { FRAME_RATES, HEIGHTS, type Quality } from "../downloads/ytdlp.js";
import { createRerunStore, type LibraryItem } from "./store.js";
import { TERMS, TERMS_VERSION } from "./terms.js";
import { createUpcoming } from "./upcoming.js";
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

function slotInput(body: Record<string, unknown>): SlotInput {
  return {
    kind: body.kind === "live" ? "live" : "rerun",
    startsAt: Number(body.startsAt),
    weekly: body.weekly === true,
    videoId: typeof body.videoId === "string" && body.videoId ? body.videoId : null,
    title: String(body.title ?? "").trim().slice(0, 100),
    minutes: Math.round(Number(body.minutes)),
  };
}

/** Runs a change that may be refused, and says why. */
function attempt(res: Response, change: () => void): void {
  try {
    change();
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
}

export function startReruns(dataFile: string | null = path.resolve(process.cwd(), "state/reruns.json"), lookupTitle = fetchTitle) {
  const logo = createLogoStore(path.resolve(process.cwd(), "state"));
  const store = createRerunStore(dataFile);
  /** The channel plays downloaded files only. */
  const onDisk = (item: LibraryItem) => !!item.file && fs.existsSync(item.file);
  let endStream = () => {};
  const engine = createEngine(store, { available: onDisk, startsOnAir: false, onEnd: () => endStream() });
  const screens = createScreens(store);
  // A new download is checked for waiting screens straight away, as are any that were missed.
  const downloads = createDownloads(store, undefined, (id) => void screens.scan([id]));
  const unchecked = store.data.items.filter((item) => item.file && !item.skips);
  if (store.data.screens.length && unchecked.length) void screens.scan(unchecked.map((item) => item.id));
  /** Downloading waits for the current risk notice to be accepted. */
  const accepted = () => store.data.acceptedTerms?.version === TERMS_VERSION;
  const ticker = setInterval(() => engine.tick(), 1000);
  ticker.unref();
  // Streams scheduled on the streamer's own channels, looked for now and every few minutes.
  const upcoming = createUpcoming(store, engine);
  const lookAhead = () => void (store.data.owners.length && upcoming.check());
  const firstLook = setTimeout(lookAhead, 3000);
  const looking = setInterval(lookAhead, 5 * 60_000);
  firstLook.unref();
  looking.unref();

  const genreOf = (item: LibraryItem | undefined) => (item ? (item.genre ?? genreFromTitle(item.title)) : null);
  const themeName = (genre: string | null) => (genre ? GENRE_THEMES[genre].name : "");
  /** The style for a video, or for a live show known only by its name. */
  const lookFor = (videoId: string | null, liveTitle = "") =>
    resolveStyle(store.data.look, videoId ? genreOf(store.get(videoId)) : genreFromTitle(liveTitle));

  /** How a programme is tagged on screen, with a music video's title split into artist and song. */
  const presented = (videoId: string | null | undefined, title: string) => {
    const item = videoId ? store.get(videoId) : undefined;
    const label: Label = labelFor(store.data.label, item?.label, genreOf(item), item?.upload);
    return { label, track: label === "music" ? trackOf(title) : null };
  };

  const player = Router();
  player.use(localPlayerOnly);
  /** What the app's preview needs; reading it starts nothing. */
  player.get("/look", (_req, res) => {
    const { channelName, channelBug, look, items } = store.data;
    const sample = items[0];
    // Matching by genre: show the kinds in the library, or a spread of them.
    const own = [...new Set(items.flatMap((item) => genreOf(item) ?? []))];
    const kinds = look.theme === "genre" ? (own.length > 1 ? own : ["sports", "horror", "retro", "chat"]) : [null];
    res.json({
      channelName,
      channelBug,
      looks: kinds.map((genre) => ({ ...resolveStyle(look, genre), name: themeName(genre) || "Repeat" })),
      logo: logo.current()?.version ?? null,
      sample: sample?.id ?? null,
      sampleTitle: sample?.title ?? null,
    });
  });
  /** A channel snapshot with everything a player needs to draw it. */
  const dressed = (state: PlayerSnapshot) => ({
      ...state,
      ...presented(state.videoId, state.title),
      skips: (state.videoId ? store.get(state.videoId)?.skips : undefined) ?? [],
      next: state.next && { ...state.next, ...presented(state.next.videoId, state.next.title) },
      look: lookFor(state.videoId, state.hold?.title),
      logo: logo.current()?.version ?? null,
  });
  player.get("/state", (_req, res) => res.json(dressed(engine.snapshot())));
  /** For the transparent layer over the streamer's own camera: never touches the reruns. */
  player.get("/overlay", (_req, res) => {
    const { channelName, channelBug } = store.data;
    const onAir = engine.onAir();
    res.json({ ...onAir, channelName, channelBug, look: resolveStyle(store.data.look, genreFromTitle(onAir.hold?.title ?? "")), logo: logo.current()?.version ?? null });
  });
  /** For the preview in the app: what's on, or one video, without starting or changing anything. */
  player.get("/peek", (req, res) => {
    const asked = typeof req.query.video === "string" ? req.query.video : "";
    // What this preview has already played through: it moves on by itself, without touching the channel.
    const done = new Set(typeof req.query.done === "string" ? req.query.done.split(",") : []);
    const status = engine.status();
    // On air, the app's monitor shows exactly what viewers get: cards, countdowns, pauses and all.
    if (!asked && status.onAir) {
      res.json({ ...dressed(engine.view()), startSeconds: status.position, follows: true });
      return;
    }
    const onAir = status.current && !done.has(status.current) && (!asked || done.has(asked)) ? status.current : null;
    const playableNow = (video: LibraryItem | undefined): video is LibraryItem => !!video && !done.has(video.id) && onDisk(video);
    const picks = status.upNext.map((pick) => store.get(pick.id)).filter(playableNow);
    const wanted = store.get(asked || onAir || "");
    const playable = playableNow(wanted) ? wanted : (picks[0] ?? store.data.items.find(playableNow));
    const following = picks.find((video) => video.id !== playable?.id) ?? store.data.items.find((video) => video.id !== playable?.id && playableNow(video));
    const position = onAir && playable?.id === onAir ? status.position : 0;
    const startedAt = Date.now() - position * 1000;
    const { channelName, channelBug, overlayEveryMinutes } = store.data;
    res.json({
      videoId: playable?.id ?? null,
      follows: !!onAir && playable?.id === onAir,
      startSeconds: position,
      title: playable?.title ?? "",
      publishedText: playable?.publishedText ?? "",
      ...presented(playable?.id, playable?.title ?? ""),
      skips: playable?.skips ?? [],
      startedAt,
      endsAt: playable?.durationSeconds ? startedAt + playable.durationSeconds * 1000 : null,
      next: following ? { kind: "rerun", videoId: following.id, title: following.title, at: null, ...presented(following.id, following.title) } : null,
      channelName,
      channelBug,
      overlayEveryMinutes,
      look: lookFor(playable?.id ?? null),
      logo: logo.current()?.version ?? null,
      hold: null,
      countdown: null,
      notices: [],
      paused: false,
      seq: 1,
      seek: null,
    });
  });
  player.get("/media/:id", (req, res) => {
    const item = store.get((req.params as { id: string }).id);
    if (!item || !onDisk(item)) {
      res.sendStatus(404);
      return;
    }
    // Ranges are honoured, so the player can seek.
    res.sendFile(item.file!, { dotfiles: "allow" });
  });
  player.get("/logo", (_req, res) => {
    const current = logo.current();
    if (!current) {
      res.sendStatus(404);
      return;
    }
    res.type(current.type).set("X-Content-Type-Options", "nosniff").sendFile(current.file);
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
  control.get("/", (req, res) => {
    const ahead = Math.round(Number(req.query.upNext));
    res.json({
      ...engine.status(ahead >= 1 ? Math.min(ahead, 1000) : undefined),
      terms: { ...TERMS, version: TERMS_VERSION, accepted: accepted() },
      owners: store.data.owners,
      ownerCode: store.data.ownerCode,
      downloadFolder: store.data.downloadFolder,
      quality: store.data.quality,
      label: store.data.label,
      leftOut: store.data.leftOut,
      openingSeconds: store.data.openingSeconds,
      endWhenDone: store.data.endWhenDone,
      look: { theme: store.data.look.theme, overrides: cleanOverrides(store.data.look.overrides) },
      lookOptions: {
        fields: FIELDS,
        current: resolveStyle(store.data.look, null).style,
        themes: [
          ...Object.entries(COLOUR_THEMES).map(([key, theme]) => ({ key, name: theme.name, kind: "colour", swatch: resolveStyle({ theme: key, overrides: {} }, null).style })),
          ...Object.entries(GENRE_THEMES).map(([key, theme]) => ({ key, name: theme.name, kind: "genre", swatch: resolveStyle({ theme: key, overrides: {} }, null).style })),
        ],
      },
      detected: Object.fromEntries(store.data.items.map((item) => [item.id, genreFromTitle(item.title)])),
      downloads: downloads.status(),
      fileBytes: Object.fromEntries(store.data.items.flatMap((item) => (item.file && fs.existsSync(item.file) ? [[item.id, fs.statSync(item.file).size]] : []))),
      youtube: upcoming.status(),
      screens: store.data.screens.map(({ id, kind, picture }) => ({ id, kind, picture })),
      scanning: screens.scanning(),
      queue: store.data.queue,
      items: store.data.items,
      overlayEveryMinutes: store.data.overlayEveryMinutes,
      channelName: store.data.channelName,
      channelBug: store.data.channelBug,
      logo: logo.current()?.version ?? null,
    });
  });
  control.post("/accept", (req, res) => {
    // The version read must be the version agreed to.
    if (req.body?.version !== TERMS_VERSION) {
      res.status(409).json({ error: "The notice has changed. Reload and read it again." });
      return;
    }
    store.data.acceptedTerms = { version: TERMS_VERSION, at: new Date().toISOString() };
    store.save();
    console.log(`[oneencode] reruns: risk notice version ${TERMS_VERSION} accepted`);
    res.json({ ok: true });
  });
  const needsNotice = (_req: Request, res: Response, next: NextFunction) => {
    if (accepted()) next();
    else res.status(403).json({ error: "Read and accept the download notice first." });
  };
  control.post(["/import", "/downloads/start"], needsNotice);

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
    const { overlayEveryMinutes, channelName, channelBug, theme, overrides, label, endWhenDone } = (req.body ?? {}) as Record<string, unknown>;
    if (typeof endWhenDone === "boolean") store.data.endWhenDone = endWhenDone;
    if (isLabel(label)) store.data.label = label;
    // Choosing a theme starts from it cleanly.
    if (typeof theme === "string" && THEME_KEYS.includes(theme)) store.data.look = { theme, overrides: {} };
    if (overrides !== undefined) store.data.look.overrides = cleanOverrides(overrides);
    if (overlayEveryMinutes !== undefined) {
      const minutes = Number(overlayEveryMinutes);
      if (!Number.isFinite(minutes) || minutes < 0 || minutes > 240) {
        res.status(400).json({ error: "The info bar interval must be 0 to 240 minutes." });
        return;
      }
      store.data.overlayEveryMinutes = Math.round(minutes);
    }
    if (typeof channelName === "string") store.data.channelName = channelName.trim().slice(0, 40) || "My Channel";
    if (typeof channelBug === "boolean") store.data.channelBug = channelBug;
    store.save();
    res.json({ ok: true });
  });

  control.post("/logo", express.raw({ type: "image/*", limit: MAX_LOGO_BYTES }), (req, res) => {
    attempt(res, () => logo.save(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)));
  });
  control.post("/logo/remove", (_req, res) => attempt(res, () => logo.remove()));

  control.post("/slots", (req, res) => attempt(res, () => engine.addSlot(slotInput(req.body ?? {}))));
  control.post("/slots/:id", (req, res) => attempt(res, () => engine.updateSlot((req.params as { id: string }).id, slotInput(req.body ?? {}))));
  control.post("/slots/:id/remove", (req, res) => attempt(res, () => engine.removeSlot((req.params as { id: string }).id)));
  control.post("/slots/:id/skip", (req, res) =>
    attempt(res, () => engine.skipAiring((req.params as { id: string }).id, Number(req.body?.start))),
  );
  control.post("/upcoming/check", (_req, res) =>
    void reply(res, async () => {
      await upcoming.check();
      return { ok: true };
    }),
  );
  control.post("/upcoming/:id/accept", (req, res) => attempt(res, () => upcoming.accept((req.params as { id: string }).id)));
  control.post("/upcoming/:id/dismiss", (req, res) => attempt(res, () => upcoming.dismiss((req.params as { id: string }).id)));
  control.post("/live/start", (_req, res) => attempt(res, () => engine.goLive()));
  control.post("/live/end", (_req, res) => attempt(res, () => engine.endLive()));

  /** Like attempt(), for work that goes off to YouTube first. */
  const reply = async (res: Response, work: () => Promise<object>) => {
    try {
      res.json(await work());
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  };
  control.post("/owner/code", (_req, res) => attempt(res, () => void downloads.ownerCode()));
  control.post("/owner/verify", (req, res) =>
    void reply(res, async () => {
      await downloads.verify(String(req.body?.channel ?? ""));
      return { ok: true };
    }),
  );
  control.post("/owner/forget", (req, res) => attempt(res, () => downloads.forget(String(req.body?.channelId ?? ""))));
  control.post("/owner/cancel", (_req, res) => attempt(res, () => downloads.cancelCode()));
  control.post("/import", (_req, res) => void reply(res, async () => ({ added: await downloads.importStreams() })));
  control.post("/downloads/options", (req, res) => {
    const { folder, height, fps } = (req.body ?? {}) as Record<string, unknown>;
    const wanted = height === undefined && fps === undefined ? undefined : ({ height, fps } as Quality);
    if (wanted && !(HEIGHTS.includes(wanted.height) && FRAME_RATES.includes(wanted.fps))) {
      res.status(400).json({ error: "Unknown quality." });
      return;
    }
    attempt(res, () => downloads.setOptions(typeof folder === "string" ? folder : undefined, wanted));
  });
  control.post("/downloads/start", (req, res) => {
    const ids: unknown = req.body?.ids;
    attempt(res, () => downloads.enqueue(Array.isArray(ids) ? ids.map(String) : []));
  });
  control.post("/downloads/cancel", (_req, res) => attempt(res, () => downloads.cancel()));

  const kindOf = (value: unknown): ScreenKind => {
    if (!SCREEN_KINDS.includes(value as ScreenKind)) throw new Error("Unknown kind of screen.");
    return value as ScreenKind;
  };
  control.get("/items/:id/frame", (req, res) => {
    screens
      .frame((req.params as { id: string }).id, Number(req.query.at) || 0)
      .then((picture) => res.type("image/jpeg").send(picture))
      .catch((err: Error) => res.status(400).json({ error: err.message }));
  });
  control.get("/items/:id/suggestions", (req, res) => void reply(res, async () => ({ suggestions: await screens.suggest((req.params as { id: string }).id) })));
  control.post("/screens/mark", (req, res) =>
    void reply(res, async () => {
      await screens.mark(String(req.body?.id), Number(req.body?.at) || 0, kindOf(req.body?.kind));
      return { ok: true };
    }),
  );
  control.post("/screens/upload", express.raw({ type: "image/*", limit: "8mb" }), (req, res) =>
    void reply(res, async () => {
      await screens.upload(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0), kindOf(req.query.kind));
      return { ok: true };
    }),
  );
  control.post("/screens/:id/remove", (req, res) => attempt(res, () => screens.remove((req.params as { id: string }).id)));
  control.post("/items/:id/keep", (req, res) => {
    const item = store.get((req.params as { id: string }).id);
    if (item?.skips) item.skips = item.skips.filter((skip) => skip.from !== Number(req.body?.from));
    store.save();
    res.json({ ok: true });
  });

  control.post("/air/start", (req, res) => {
    const asked = Number(req.body?.openingSeconds);
    if (Number.isFinite(asked)) {
      store.data.openingSeconds = Math.min(300, Math.max(0, Math.round(asked)));
      store.save();
    }
    attempt(res, () => engine.goOnAir(store.data.openingSeconds));
  });
  control.post("/air/now", (_req, res) => attempt(res, () => engine.skipOpening()));
  control.post("/seek", (req, res) => {
    if (engine.seek(Number(req.body?.to))) res.json({ ok: true });
    else res.status(409).json({ error: "Nothing is on to move through." });
  });
  control.post("/air/stop", (_req, res) => attempt(res, () => engine.goOffAir()));

  control.post("/rotation", (req, res) => {
    const asked: unknown = req.body?.leftOut;
    const leftOut = Array.isArray(asked) ? CATEGORIES.filter((category) => asked.includes(category)) : [];
    attempt(res, () => engine.leaveOut(leftOut));
  });

  const actions = { skip: engine.skip, pause: engine.pause, resume: engine.resume, reshuffle: engine.reshuffle };
  for (const [name, action] of Object.entries(actions)) {
    control.post(`/${name}`, (_req, res) => {
      action();
      res.json({ ok: true });
    });
  }

  control.post("/items/:id/genre", (req, res) => {
    const item = store.get((req.params as { id: string }).id);
    const genre: unknown = req.body?.genre;
    if (!item) {
      res.status(404).json({ error: "That video isn't in the library." });
      return;
    }
    item.genre = typeof genre === "string" && GENRES.includes(genre) ? genre : undefined;
    store.save();
    res.json({ ok: true });
  });

  control.post("/items/:id/label", (req, res) => {
    const item = store.get((req.params as { id: string }).id);
    if (!item) {
      res.status(404).json({ error: "That video isn't in the library." });
      return;
    }
    item.label = isLabel(req.body?.label) ? req.body.label : undefined;
    store.save();
    res.json({ ok: true });
  });

  /** Looks the video over before it goes on, so the streamer can confirm what will be cut. */
  control.post("/items/:id/prepare", (req, res) =>
    void reply(res, async () => {
      const { id } = req.params as { id: string };
      const item = store.get(id);
      if (!item || !onDisk(item)) throw new Error("Download that video first.");
      await screens.scan([id]);
      return { skips: item.skips ?? [], screens: store.data.screens.length };
    }),
  );
  control.post("/items/:id/switch", (req, res) => {
    const seconds = Math.min(600, Math.max(0, Math.round(Number(req.body?.seconds) || 0)));
    if (engine.switchTo((req.params as { id: string }).id, seconds)) res.json({ ok: true });
    else res.status(409).json({ error: store.data.hold ? "A live show has the channel. Go back to reruns first." : "Download that video first." });
  });
  control.post("/switch/cancel", (_req, res) => attempt(res, () => engine.cancelSwitch()));

  /** Takes a video out of the library, and off the drive too if the streamer said so. */
  control.post("/items/:id/remove", (req, res) =>
    attempt(res, () => {
      const { id } = req.params as { id: string };
      const item = store.get(id);
      if (!item) throw new Error("That video isn't in the library.");
      if (req.body?.deleteFile === true && item.file) {
        try {
          fs.rmSync(item.file, { force: true });
        } catch {
          throw new Error("Windows wouldn't delete the file; something else may have it open. Nothing was removed.");
        }
        console.log(`[oneencode] reruns: deleted the download of ${id} at the streamer's request`);
      }
      store.remove(id);
      engine.removed(id);
    }),
  );

  const itemActions: Record<string, (id: string) => void> = {
    play: (id) => void engine.playNow(id),
    queue: engine.enqueue,
    bench: engine.bench,
    restore: engine.restore,
    unqueue: engine.dequeue,
    flag: (id) => {
      store.flag(id, "flagged by you");
      engine.removed(id);
    },
    unflag: (id) => store.unflag(id),
  };
  for (const [name, action] of Object.entries(itemActions)) {
    control.post(`/items/:id/${name}`, (req, res) => {
      const { id } = req.params as { id: string };
      if (!store.get(id)) {
        res.status(404).json({ error: "That video isn't in the library." });
        return;
      }
      if (name === "play" && store.data.hold) {
        res.status(409).json({ error: "A live show has the channel. Go back to reruns first." });
        return;
      }
      if (name === "play" && !onDisk(store.get(id)!)) {
        res.status(409).json({ error: "Download that video first." });
        return;
      }
      action(id);
      res.json({ ok: true });
    });
  }

  /** What stops the platforms once the channel signs off. */
  const whenStreamEnds = (stop: () => void) => (endStream = stop);

  return { store, engine, player, control, whenStreamEnds, close: () => {
    clearInterval(ticker);
    clearInterval(looking);
    clearTimeout(firstLook);
    downloads.cancel();
  } };
}

export type Reruns = ReturnType<typeof startReruns>;
