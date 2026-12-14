import { airTime, occurrences, type Occurrence, type Slot } from "./schedule.js";
import { categoryOf, genreFromTitle } from "./genre.js";
import { pickMany, systemClock, type PickerClock, type SmartPick } from "./picker.js";
import type { LibraryItem, RerunStore } from "./store.js";

/**
 * The rerun channel's brain. The player page OBS loads is only a display: it
 * polls snapshot(), obeys it, and posts events back. All failure policy lives
 * here so it can be tested without a browser: retries with backoff, stall
 * watchdog, resume after a restart. A video is only flagged when YouTube says it
 * can never play; anything else (such as the internet dropping overnight) just
 * skips it, so an outage can't empty the library.
 *
 * The schedule runs here too. Rerun slots start on time. Live always wins: a
 * rerun on air is split and finished afterwards. Viewers are told of every
 * change to what's scheduled.
 */
export type Phase = "idle" | "loading" | "playing" | "paused";

export interface PlayerSnapshot {
  seq: number;
  reload: number;
  videoId: string | null;
  startSeconds: number;
  paused: boolean;
  title: string;
  publishedText: string;
  overlayEveryMinutes: number;
  channelName: string;
  channelBug: boolean;
  /** When the programme on air started and ends, for the info bar; null if unknown. */
  startedAt: number | null;
  endsAt: number | null;
  next: Programme | null;
  /** Set while reruns are held for a live show. */
  hold: { kind: "standby" | "live"; title: string } | null;
  /** A live show starting within a few minutes. */
  countdown: { title: string; at: number } | null;
  notices: Notice[];
  /** The countdown before the first video, after Go Live. */
  opening?: { at: number } | null;
  /** Set while the closing card is up; the stream ends at this time. */
  signOff: { at: number } | null;
  /** The channel has been stopped; the closing card stays up until it goes on air again. */
  ended: boolean;
  /** The last jump the streamer made in what's on; a player acts on each id once. */
  seek: { id: number; to: number } | null;
}

export interface Programme {
  kind: "rerun" | "live";
  videoId: string | null;
  title: string;
  at: number | null;
}

export interface Notice {
  id: number;
  text: string;
}

export type SlotInput = Pick<Slot, "kind" | "startsAt" | "weekly" | "videoId" | "title" | "minutes" | "youtube" | "youtubeAt">;

export type PlayerEvent = "playing" | "progress" | "duration" | "ended" | "error";

export interface EngineOptions {
  clock?: PickerClock;
  maxRetries?: number;
  stallSeconds?: number;
  /** Whether a video can be played right now; the app requires its downloaded file. */
  available?: (item: LibraryItem) => boolean;
  /** The app starts off air and waits for the streamer. */
  startsOnAir?: boolean;
  /** Called once the channel has signed off, to stop sending to platforms. */
  onEnd?: () => void;
}

/** Without a poll for this long, no player is on screen: don't burn videos or retries. */
const PLAYER_GONE_MS = 15_000;

const COUNTDOWN_MS = 5 * 60_000;
/** How long to wait for the streamer to confirm before carrying on with reruns. */
const STANDBY_MS = 10 * 60_000;
/** A change notice stays available this long for a player to show it. */
const NOTICE_MS = 10 * 60_000;
const DAY_MS = 86_400_000;
/** How far back a rerun picks up after a live show cut into it, so viewers find their place. */
const SPLIT_REWIND_SECONDS = 15;
/** How long the closing card shows before the stream is ended. */
const SIGN_OFF_MS = 30_000;
/** A slot this close keeps the stream up; reruns fill the gap. */
const SLOT_SOON_MS = 15 * 60_000;

/** The video element's error codes that will never succeed on a retry. */
const PERMANENT_ERRORS: Record<number, string> = {
  3: "the file is damaged or can't be decoded",
  4: "the file is missing or in a format that can't be played",
};

/** A video whose title hasn't been fetched still has its id for one; never put that on air. */
const onAirTitle = (item: LibraryItem) => (item.title === item.id ? "A past stream" : item.title);

export function createEngine(store: RerunStore, options: EngineOptions = {}) {
  const clock = options.clock ?? systemClock;
  const maxRetries = options.maxRetries ?? 3;
  const stallMs = (options.stallSeconds ?? 25) * 1000;

  let seq = 0;
  let reload = 0;
  let current: LibraryItem | null = null;
  let phase: Phase = "idle";
  let position = 0;
  let startAt = 0;
  let attempts = 0;
  let lastProgress = 0;
  let retryAt: number | null = null;
  let lastPoll = -Infinity;
  /** The history entry for what's on now, until it has actually played. */
  let unplayed: object | null = null;
  let upcoming: SmartPick[] = [];
  let onAir = options.startsOnAir ?? true;
  /** Whether to pick up the interrupted video where it stopped, next time something starts. */
  let resumeSaved = true;
  /** While the opening countdown runs, nothing is on yet. */
  let startsAt = 0;
  const opening = () => onAir && clock.now() < startsAt;
  /** A change of programme the streamer has confirmed, counting down on screen. */
  let switching: { id: string; at: number } | null = null;
  let jump: { id: number; to: number } | null = null;
  let jumpId = clock.now();
  /** A player takes a moment to act on a jump; until then its reports are about the old place. */
  let settlesAt = 0;
  /** Something has been on since the channel went on air. */
  let started = false;
  let signOffAt = 0;
  let ended = false;
  let notices: Array<Notice & { at: number }> = [];
  let noticeId = clock.now();

  function announce(text: string): void {
    notices.push({ id: ++noticeId, text, at: clock.now() });
    console.log(`[oneencode] reruns: on-screen notice: ${text}`);
  }

  const available = options.available ?? (() => true);
  const canPlay = (item: LibraryItem | undefined) => !!item && item.status === "ok" && available(item);
  const playable = (id: string) => canPlay(store.get(id));
  const playableItems = () => store.data.items.filter(canPlay);
  /** Whether the channel may choose it by itself. Queuing or Play now still work on anything. */
  const inRotation = (item: LibraryItem) => canPlay(item) && !item.benched && !store.data.leftOut.includes(categoryOf(item.genre ?? genreFromTitle(item.title)));
  const rotation = () => store.data.items.filter(inRotation);
  const playerPresent = () => clock.now() - lastPoll <= PLAYER_GONE_MS;

  function begin(item: LibraryItem, from: number, record: boolean): void {
    current = item;
    resumeSaved = false;
    startAt = position = from;
    jump = null;
    settlesAt = 0;
    started = true;
    signOffAt = 0;
    attempts = reload = 0;
    phase = "loading";
    lastProgress = clock.now();
    retryAt = null;
    seq++;
    upcoming = upcoming.filter((pick) => pick.id !== item.id);
    unplayed = null;
    if (record) {
      const entry = { id: item.id, playedAt: clock.now() };
      store.data.history.push(entry);
      unplayed = entry;
    }
    store.data.currentId = item.id;
    store.data.resumeSeconds = from;
    store.save();
    console.log(`[oneencode] reruns: now playing ${item.id} "${item.title}"${from ? ` from ${from}s` : ""}`);
  }

  function stop(): void {
    current = null;
    phase = "idle";
    seq++;
  }

  /** How long a slot is expected to run. */
  function lengthMs(slot: Slot): number {
    const known = slot.videoId ? store.get(slot.videoId)?.durationSeconds : 0;
    return known ? known * 1000 : slot.minutes * 60_000;
  }

  const slotTitle = (slot: Slot) => (slot.kind === "live" ? slot.title : (store.get(slot.videoId ?? "") ? onAirTitle(store.get(slot.videoId!)!) : "Rerun"));
  const airings = (from: number, to: number) => occurrences(store.data.slots, from, to, lengthMs);
  const pending = (from: number, to: number) => airings(from, to).filter((o) => !store.data.aired.includes(o.key));

  function markAired(o: Occurrence): void {
    store.data.aired.push(o.key);
    store.save();
  }

  /** Take the video off air for a live show, remembering where it got to. */
  function split(): void {
    // Live wins over a change that was counting down, or a stream about to end.
    switching = null;
    signOffAt = 0;
    if (!current) return;
    store.data.interrupted = { id: current.id, position };
    current = null;
    store.data.currentId = null;
    seq++;
  }

  function release(): void {
    store.data.hold = null;
    phase = "idle";
    const resuming = store.data.delayed.length ? null : store.data.interrupted;
    if (onAir) advance();
    store.save();
    const now = store.get(store.data.currentId ?? "");
    if (now) announce(resuming?.id === now.id ? `${onAirTitle(now)} continues` : `Now showing: ${onAirTitle(now)}`);
  }

  function runSchedule(): void {
    const now = clock.now();
    const hold = store.data.hold;

    for (const o of pending(now - DAY_MS, now + 1)) {
      if (o.start > now) continue;
      if (o.slot.kind === "live") {
        // A live show long past (the app was closed) is simply gone.
        if (now - o.start > STANDBY_MS) {
          markAired(o);
          continue;
        }
        markAired(o);
        if (!store.data.hold) {
          split();
          store.data.hold = { kind: "standby", title: o.slot.title, since: now };
          store.save();
          announce(`Coming up live: ${o.slot.title}`);
        }
      } else if (store.data.hold) {
        markAired(o);
        if (o.slot.videoId && playable(o.slot.videoId)) {
          store.data.delayed.push(o.slot.videoId);
          announce(`${slotTitle(o.slot)} will follow the live show`);
        }
      } else if (now < o.end && o.slot.videoId && playable(o.slot.videoId)) {
        // Without a player nothing has been on screen, so wait for one and join in progress then.
        if (!playerPresent()) continue;
        markAired(o);
        const late = Math.floor((now - o.start) / 1000);
        begin(store.get(o.slot.videoId)!, late > 30 ? late : 0, true);
      }
    }

    if (hold?.kind === "standby" && now - hold.since > STANDBY_MS) {
      announce(`${hold.title} has been postponed`);
      release();
    }
  }

  /** What the info bar says is on next. */
  function nextProgramme(endsAt: number | null): Programme | null {
    const now = clock.now();
    const scheduled = pending(now, now + 7 * DAY_MS).find((o) => o.start > now);
    if (scheduled && (scheduled.slot.kind === "live" || (endsAt !== null && scheduled.start <= endsAt + 60_000))) {
      return { kind: scheduled.slot.kind, videoId: scheduled.slot.videoId, title: slotTitle(scheduled.slot), at: scheduled.start };
    }
    // A stream that ends with its queue mustn't promise viewers more.
    const ending = store.data.endWhenDone && !store.data.queue.some(playable);
    const id = store.data.delayed[0] ?? store.data.interrupted?.id ?? (ending ? undefined : upNext(1)[0]?.id);
    const item = id ? store.get(id) : undefined;
    if (item) return { kind: "rerun", videoId: item.id, title: onAirTitle(item), at: endsAt };
    return scheduled ? { kind: scheduled.slot.kind, videoId: scheduled.slot.videoId, title: slotTitle(scheduled.slot), at: scheduled.start } : null;
  }

  function advance(): void {
    while (store.data.delayed.length) {
      const id = store.data.delayed.shift()!;
      if (playable(id)) return begin(store.get(id)!, 0, true);
    }
    const rest = store.data.interrupted;
    store.data.interrupted = null;
    if (rest && playable(rest.id)) return begin(store.get(rest.id)!, Math.max(0, rest.position - SPLIT_REWIND_SECONDS), false);

    let next: LibraryItem | undefined;
    while (!next && store.data.queue.length) {
      const id = store.data.queue.shift()!;
      if (playable(id)) next = store.get(id);
    }
    const now = clock.now();
    if (!next && store.data.endWhenDone && started && !pending(now, now + SLOT_SOON_MS).length) return signOff();
    if (!next) {
      const [first] = upNext(1);
      if (first) next = store.get(first.id);
    }
    // With a single playable video it repeats; with none the channel idles.
    next ??= rotation()[0] ?? playableItems()[0];
    if (next) begin(next, 0, true);
    else stop();
  }

  function signOff(): void {
    current = null;
    switching = null;
    phase = "idle";
    seq++;
    store.data.currentId = null;
    store.save();
    signOffAt = clock.now() + SIGN_OFF_MS;
    console.log("[oneencode] reruns: nothing left queued; ending the stream shortly");
  }

  /** Stops the channel, keeping the place in the video that was on. */
  function stopChannel(): void {
    if (onAir) ended = true;
    onAir = false;
    startsAt = 0;
    signOffAt = 0;
    started = false;
    switching = null;
    store.data.hold = null;
    if (current) {
      store.data.currentId = current.id;
      store.data.resumeSeconds = position;
      current = null;
      resumeSaved = true;
      seq++;
    }
    phase = "idle";
    store.save();
  }

  /** Queued videos first, then smart picks that stay put until used or reshuffled. */
  function upNext(count: number): SmartPick[] {
    const queued = store.data.queue.filter(playable).map((id) => ({ id, reason: "queued by you" }));
    const busy = [...store.data.queue, ...(current ? [current.id] : [])];
    upcoming = upcoming.filter((pick) => playable(pick.id) && inRotation(store.get(pick.id)!) && !busy.includes(pick.id));
    const need = count - queued.length - upcoming.length;
    if (need > 0) {
      const taken = [...busy, ...upcoming.map((pick) => pick.id)];
      upcoming.push(...pickMany(rotation(), store.data.history, need, taken, clock));
    }
    return [...queued, ...upcoming].slice(0, count);
  }

  function retryOrSkip(why: string): void {
    if (!current) return;
    attempts++;
    if (attempts > maxRetries) {
      console.warn(`[oneencode] reruns: giving up on ${current.id} for now (${why})`);
      // It never made it on screen, so it shouldn't count as recently shown.
      store.data.history = store.data.history.filter((entry) => entry !== unplayed);
      advance();
      return;
    }
    retryAt = clock.now() + 3000 * 2 ** (attempts - 1);
    phase = "loading";
    console.warn(`[oneencode] reruns: ${why} on ${current.id}, retry ${attempts} of ${maxRetries}`);
  }

  /** Puts something on once a player is there to show it, resuming where a restart left off. */
  function wake(): void {
    if (!onAir || opening() || current || store.data.hold || signOffAt) return;
    const saved = store.data.currentId ? store.get(store.data.currentId) : undefined;
    if (saved && canPlay(saved) && resumeSaved) begin(saved, Math.max(0, store.data.resumeSeconds - 3), false);
    else if (playableItems().length) advance();
  }

  /** Rejects times that clash with a slot of the same kind; a live show may cut into a rerun. */
  function checkSlot(input: SlotInput, ignoreId?: string): void {
    const now = clock.now();
    if (!Number.isFinite(input.startsAt) || input.startsAt <= now) throw new Error("Pick a time in the future.");
    if (!(input.minutes >= 1 && input.minutes <= 1440)) throw new Error("The length must be between 1 minute and 24 hours.");
    if (input.kind === "rerun" && !(input.videoId && store.get(input.videoId))) throw new Error("Choose a video from the library.");
    if (input.kind === "live" && !input.title.trim()) throw new Error("Give the live show a name.");
    const candidate: Slot = { ...input, id: "candidate", skipped: [] };
    const horizon = now + 15 * DAY_MS;
    const others = occurrences(store.data.slots.filter((s) => s.id !== ignoreId && s.kind === input.kind), now, horizon, lengthMs);
    for (const mine of occurrences([candidate], now, horizon, lengthMs)) {
      const clash = others.find((o) => o.start < mine.end && mine.start < o.end);
      if (clash) throw new Error(`That overlaps ${slotTitle(clash.slot)} at ${airTime(clash.start, now)}.`);
    }
  }

  /** A one-off that has started can't be changed; a weekly slot's later airings always can. */
  function editable(id: string): Slot {
    const slot = store.data.slots.find((s) => s.id === id);
    if (!slot) throw new Error("That slot no longer exists.");
    if (!slot.weekly && slot.startsAt <= clock.now()) throw new Error("That has already started.");
    return slot;
  }

  const nextStart = (slot: Slot) => occurrences([slot], clock.now(), clock.now() + 15 * DAY_MS, lengthMs).find((o) => o.start > clock.now())?.start;

  function announceSlot(slot: Slot, what: "added" | "moved" | "off", at = nextStart(slot)): void {
    const title = slotTitle(slot);
    const when = at ? airTime(at, clock.now()) : "";
    const live = slot.kind === "live" ? "Live: " : "";
    if (what === "off") announce(`${title}${when ? ` at ${when}` : ""} is no longer showing`);
    else announce(what === "added" ? `New in the schedule: ${live}${title}, ${when}` : `${live}${title} is now at ${when}`);
  }

  /**
   * A slot taken off while it was on. Reruns held waiting for that live show
   * carry on; a show already confirmed is ended by the streamer, and a video
   * already playing is left to play.
   */
  function callOff(slot: Slot, title: string): void {
    if (slot.kind !== "live" || store.data.hold?.kind !== "standby") return;
    announce(`${title} has been called off`);
    release();
  }

  /** What's being announced right now; reading it starts nothing. */
  function announcements() {
    const now = clock.now();
    const hold = store.data.hold;
    notices = notices.filter((notice) => now - notice.at < NOTICE_MS);
    const soon = hold ? undefined : pending(now, now + COUNTDOWN_MS).find((o) => o.slot.kind === "live" && o.start > now);
    return {
      hold: hold ? { kind: hold.kind, title: hold.title } : null,
      countdown: switching
        ? { kind: "switch", title: store.get(switching.id)?.title ?? "", at: switching.at }
        : soon
          ? { kind: "live", title: soon.slot.title, at: soon.start }
          : null,
      notices: notices.map(({ id, text }) => ({ id, text })),
    };
  }

  /** Off air there's nothing to change: it goes to the front for when the channel starts. */
  function playFirst(id: string): true {
    store.data.queue = [id, ...store.data.queue.filter((queued) => queued !== id)];
    resumeSaved = false;
    store.save();
    return true;
  }

  /** Everything a player shows, without counting as one. */
  function view(): PlayerSnapshot {
    const now = clock.now();
    const duration = current?.durationSeconds ?? 0;
    const startedAt = current ? now - position * 1000 : null;
    const endsAt = startedAt !== null && duration ? startedAt + duration * 1000 : null;
    return {
      channelName: store.data.channelName,
      channelBug: store.data.channelBug,
      startedAt,
      endsAt,
      ...announcements(),
      opening: opening() ? { at: startsAt } : null,
      signOff: signOffAt ? { at: signOffAt } : null,
      ended,
      seek: jump,
      seq,
      reload,
      videoId: current?.id ?? null,
      startSeconds: startAt,
      paused: phase === "paused",
      title: current ? onAirTitle(current) : "",
      publishedText: current?.publishedText ?? "",
      overlayEveryMinutes: store.data.overlayEveryMinutes,
      next: nextProgramme(endsAt),
    };
  }

  return {
    view,
    /** Jump within what's on. False when nothing is. */
    seek(seconds: number): boolean {
      if (!current || !Number.isFinite(seconds)) return false;
      const end = current.durationSeconds ? current.durationSeconds - 2 : Infinity;
      const to = Math.floor(Math.max(0, Math.min(seconds, end)));
      position = startAt = to;
      jump = { id: ++jumpId, to };
      settlesAt = clock.now() + 2000;
      lastProgress = clock.now();
      store.data.resumeSeconds = to;
      store.save();
      return true;
    },
    /** Ends the opening countdown now. */
    skipOpening(): void {
      startsAt = 0;
    },
    /** `opensIn` holds an opening countdown first, so platforms and viewers catch up before the first video. */
    goOnAir(opensIn = 0): void {
      if (onAir) return;
      onAir = true;
      ended = false;
      started = false;
      startsAt = clock.now() + opensIn * 1000;
    },
    goOffAir: stopChannel,
    onAir: announcements,
    addSlot(input: SlotInput): Slot {
      checkSlot(input);
      const slot: Slot = { ...input, id: `slot-${clock.now().toString(36)}-${store.data.slots.length}`, skipped: [] };
      store.data.slots.push(slot);
      store.save();
      announceSlot(slot, "added");
      return slot;
    },
    updateSlot(id: string, input: SlotInput): void {
      const slot = editable(id);
      checkSlot(input, id);
      Object.assign(slot, input, { skipped: [] });
      store.save();
      announceSlot(slot, "moved");
    },
    /** Takes a slot off, even one that has started. */
    removeSlot(id: string): void {
      const slot = store.data.slots.find((s) => s.id === id);
      if (!slot) throw new Error("That slot no longer exists.");
      const running = airings(clock.now(), clock.now() + 1).find((o) => o.slot.id === id);
      const at = nextStart(slot);
      const title = slotTitle(slot);
      store.data.slots = store.data.slots.filter((s) => s !== slot);
      // A YouTube stream taken off isn't to be offered straight back.
      if (slot.youtube && !store.data.ignoredUpcoming.includes(slot.youtube)) store.data.ignoredUpcoming.push(slot.youtube);
      store.save();
      if (running) callOff(slot, title);
      // A finished one-off has nothing left to tell viewers about.
      else if (slot.weekly || slot.startsAt > clock.now()) announceSlot(slot, "off", at);
    },
    /** Call off one airing of a slot, including the one that's on. */
    skipAiring(id: string, start: number): void {
      const slot = store.data.slots.find((s) => s.id === id);
      const airing = slot && airings(clock.now(), Math.max(start, clock.now()) + 1).find((o) => o.slot.id === id && o.start === start);
      if (!slot || !airing) throw new Error("That has already finished.");
      slot.skipped = [...slot.skipped.filter((time) => time > clock.now() - DAY_MS), start];
      store.save();
      if (start <= clock.now()) callOff(slot, slotTitle(slot));
      else announceSlot(slot, "off", start);
    },
    /** Confirms the live show that's waiting, or starts one right now. */
    goLive(title = "Live"): void {
      const now = clock.now();
      const hold = store.data.hold;
      if (hold?.kind === "live") return;
      // Going on a few minutes early counts as the scheduled show.
      const due = pending(now, now + 15 * 60_000).find((o) => o.slot.kind === "live");
      if (due) markAired(due);
      const name = hold?.title ?? due?.slot.title ?? title;
      split();
      store.data.hold = { kind: "live", title: name, since: now };
      store.save();
      announce(name === "Live" ? "We are live now" : `Live now: ${name}`);
    },
    /** Ends the live show, or calls off one that was waiting. */
    endLive(): void {
      const hold = store.data.hold;
      if (!hold) return;
      if (hold.kind === "standby") announce(`${hold.title} has been postponed`);
      release();
    },

    snapshot(): PlayerSnapshot {
      lastPoll = clock.now();
      wake();
      return view();
    },

    event(eventSeq: number, type: PlayerEvent, value: number): void {
      // Events about a previous video are stale.
      if (!current || eventSeq !== seq) return;
      switch (type) {
        case "playing":
          lastProgress = clock.now();
          attempts = 0;
          unplayed = null;
          if (phase !== "paused") phase = "playing";
          break;
        case "progress":
          lastProgress = clock.now();
          if (clock.now() < settlesAt) break;
          position = value;
          if (phase === "loading") phase = "playing";
          if (position % 5 === 0) {
            store.data.resumeSeconds = position;
            store.save();
          }
          break;
        case "duration":
          if (value > 0 && current.durationSeconds !== value) {
            current.durationSeconds = value;
            store.save();
          }
          break;
        case "ended":
          advance();
          break;
        case "error": {
          const permanent = PERMANENT_ERRORS[value];
          if (permanent) {
            store.flag(current.id, permanent);
            advance();
          } else retryOrSkip(`player error ${value}`);
          break;
        }
      }
    },

    /** Call about once a second: drives retries and the stall watchdog. */
    tick(): void {
      if (!onAir || opening()) return;
      runSchedule();
      if (signOffAt) {
        // Queuing something, or changing your mind, keeps the stream going.
        if (store.data.queue.some(playable) || !store.data.endWhenDone) {
          signOffAt = 0;
          advance();
        } else if (clock.now() >= signOffAt) {
          stopChannel();
          console.log("[oneencode] reruns: the stream has ended");
          options.onEnd?.();
          return;
        }
      }
      if (switching && clock.now() >= switching.at) {
        const item = store.get(switching.id);
        switching = null;
        if (item && canPlay(item) && !store.data.hold) begin(item, 0, true);
      }
      if (!current || phase === "paused") return;
      const now = clock.now();
      if (!playerPresent()) {
        lastProgress = now;
        return;
      }
      if (retryAt !== null) {
        if (now < retryAt) return;
        retryAt = null;
        reload++;
        seq++;
        startAt = position;
        lastProgress = now;
        return;
      }
      // Loading gets longer: a cold start can be slow.
      if (now - lastProgress > stallMs + (phase === "loading" ? 15_000 : 0)) retryOrSkip("playback stalled");
    },

    /** Change programme after a countdown viewers can see; 0 changes at once. */
    switchTo(id: string, seconds: number): boolean {
      const item = store.get(id);
      if (!item || store.data.hold || !available(item)) return false;
      store.unflag(id);
      if (!onAir || opening()) return playFirst(id);
      if (seconds <= 0) {
        switching = null;
        begin(item, 0, true);
        return true;
      }
      switching = { id, at: clock.now() + seconds * 1000 };
      announce(`Coming up shortly: ${onAirTitle(item)}`);
      return true;
    },
    cancelSwitch(): void {
      if (!switching) return;
      switching = null;
      announce("The change of programme is off");
    },
    /** Take a video out of rotation until it's put back. */
    bench(id: string): void {
      const item = store.get(id);
      if (!item) return;
      item.benched = true;
      store.data.queue = store.data.queue.filter((queued) => queued !== id);
      upcoming = upcoming.filter((pick) => pick.id !== id);
      if (switching?.id === id) switching = null;
      store.save();
    },
    restore(id: string): void {
      const item = store.get(id);
      if (!item) return;
      delete item.benched;
      store.save();
    },
    /** Which broad kinds not to pick. Anything of those kinds already queued is dropped. */
    leaveOut(categories: string[]): void {
      store.data.leftOut = categories;
      store.data.queue = store.data.queue.filter((id) => {
        const item = store.get(id);
        return !!item && !categories.includes(categoryOf(item.genre ?? genreFromTitle(item.title)));
      });
      upcoming = [];
      store.save();
    },
    skip(): void {
      if (onAir && !opening() && !store.data.hold) advance();
    },
    pause(): void {
      if (current) phase = "paused";
    },
    resume(): void {
      if (phase !== "paused") return;
      phase = "playing";
      lastProgress = clock.now();
    },
    playNow(id: string): boolean {
      const item = store.get(id);
      if (!item || store.data.hold || !available(item)) return false;
      store.unflag(id);
      if (!onAir || opening()) return playFirst(id);
      begin(item, 0, true);
      return true;
    },
    enqueue(id: string): void {
      if (!store.get(id) || store.data.queue.includes(id)) return;
      store.data.queue.push(id);
      store.save();
    },
    dequeue(id: string): void {
      store.data.queue = store.data.queue.filter((queued) => queued !== id);
      store.save();
    },
    reshuffle(): void {
      upcoming = [];
    },
    /** Drop a removed video if it is on air. */
    removed(id: string): void {
      if (switching?.id === id) switching = null;
      if (current?.id === id) advance();
    },
    /** `wanted` is how far ahead to list; everything queued is always included. */
    status(wanted = 20) {
      return {
        phase,
        current: current?.id ?? null,
        position,
        playerConnected: playerPresent(),
        upNext: upNext(Math.max(wanted, store.data.queue.length)),
        hold: store.data.hold,
        switching,
        opening: opening() ? startsAt : null,
        onAir,
        interrupted: store.data.interrupted,
        schedule: airings(clock.now(), clock.now() + 7 * DAY_MS).map((o) => ({
          slotId: o.slot.id,
          kind: o.slot.kind,
          videoId: o.slot.videoId,
          title: slotTitle(o.slot),
          start: o.start,
          end: o.end,
          weekly: o.slot.weekly,
          minutes: o.slot.minutes,
        })),
      };
    },
  };
}

export type Engine = ReturnType<typeof createEngine>;
