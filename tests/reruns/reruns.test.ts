import { beforeEach, describe, expect, it, vi } from "vitest";
import { createEngine } from "../../src/reruns/engine.js";
import { pickMany, similarity, type PickerClock } from "../../src/reruns/picker.js";
import { createRerunStore } from "../../src/reruns/store.js";
import { parseVideoIds } from "../../src/reruns/youtube.js";

let now = 1_700_000_000_000;
const clock: PickerClock = { now: () => now, hour: () => 20, random: () => 0 };
const ids = ["aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc"];

function setup(count = 3) {
  const store = createRerunStore(null);
  store.addOrUpdate(ids.slice(0, count).map((id) => ({ id, title: `Stream ${id}` })));
  return { store, engine: createEngine(store, { clock, maxRetries: 2, stallSeconds: 20 }) };
}

/** Advance time a second at a time with a player polling, as in real use. */
function run(engine: ReturnType<typeof createEngine>, seconds: number) {
  for (let i = 0; i < seconds; i++) {
    now += 1000;
    engine.snapshot();
    engine.tick();
  }
}

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("rerun engine", () => {
  it("starts nothing until a player is there to show it", () => {
    const { store, engine } = setup();
    engine.tick();
    expect(engine.status().current).toBeNull();
    expect(store.data.history).toHaveLength(0);
    expect(engine.snapshot().videoId).not.toBeNull();
    expect(store.data.history).toHaveLength(1);
  });

  it("plays the queue first and moves on when a video ends", () => {
    const { engine } = setup();
    const first = engine.snapshot();
    const queued = ids.find((id) => id !== first.videoId)!;
    engine.enqueue(queued);
    engine.event(first.seq, "ended", 0);
    expect(engine.snapshot().videoId).toBe(queued);
  });

  it("ignores events from a video that is no longer playing", () => {
    const { engine } = setup();
    const first = engine.snapshot();
    engine.skip();
    const second = engine.snapshot();
    engine.event(first.seq, "ended", 0);
    expect(engine.snapshot().seq).toBe(second.seq);
  });

  it("flags and skips a video that can't be embedded, without retrying", () => {
    const { store, engine } = setup();
    const first = engine.snapshot();
    engine.event(first.seq, "error", 4);
    expect(store.get(first.videoId!)?.status).toBe("flagged");
    expect(engine.snapshot().videoId).not.toBe(first.videoId);
  });

  it("reloads a stalled video with backoff, then gives up on it", () => {
    const { store, engine } = setup();
    const first = engine.snapshot().videoId!;
    run(engine, 40);
    expect(engine.snapshot()).toMatchObject({ videoId: first, reload: 1 });
    run(engine, 80);
    expect(engine.snapshot().videoId).not.toBe(first);
    expect(store.get(first)?.status).toBe("ok");
    expect(store.data.history.map((entry) => entry.id)).not.toContain(first);
  });

  it("keeps the whole library through a long outage", () => {
    const { store, engine } = setup();
    run(engine, 3600);
    expect(store.data.items.every((item) => item.status === "ok")).toBe(true);
    expect(engine.snapshot().videoId).not.toBeNull();
  });

  it("does not treat a closed player as a stall", () => {
    const { store, engine } = setup();
    engine.snapshot();
    for (let i = 0; i < 300; i++) {
      now += 1000;
      engine.tick();
    }
    expect(store.data.items.every((item) => item.status === "ok")).toBe(true);
  });

  it("resumes where it left off after a restart", () => {
    const { store, engine } = setup();
    const first = engine.snapshot();
    engine.event(first.seq, "progress", 125);
    const restarted = createEngine(store, { clock }).snapshot();
    expect(restarted).toMatchObject({ videoId: first.videoId, startSeconds: 122 });
  });

  it("repeats the only video there is, and idles with none", () => {
    const { store, engine } = setup(1);
    const first = engine.snapshot();
    engine.event(first.seq, "ended", 0);
    expect(engine.snapshot().videoId).toBe(ids[0]);
    store.remove(ids[0]);
    engine.removed(ids[0]);
    expect(engine.snapshot().videoId).toBeNull();
  });

  it("stays off air until started, and keeps its place when stopped", () => {
    const { store } = setup();
    const engine = createEngine(store, { clock, startsOnAir: false });
    expect(engine.snapshot().videoId).toBeNull();
    expect(engine.switchTo(ids[2], 30)).toBe(true);
    expect(engine.snapshot().videoId).toBeNull();
    engine.goOnAir();
    const first = engine.snapshot();
    expect(first.videoId).toBe(ids[2]);
    engine.event(first.seq, "progress", 90);
    engine.goOffAir();
    expect(engine.snapshot().videoId).toBeNull();
    engine.goOnAir();
    expect(engine.snapshot()).toMatchObject({ videoId: ids[2], startSeconds: 87 });
  });

  it("never comes back round to a removed video until it's put back", () => {
    const { store, engine } = setup();
    engine.snapshot();
    const gone = engine.status().upNext[0].id;
    engine.bench(gone);
    engine.reshuffle();
    for (let i = 0; i < 10; i++) {
      expect(engine.status().upNext.map((pick) => pick.id)).not.toContain(gone);
      engine.skip();
      expect(engine.snapshot().videoId).not.toBe(gone);
    }
    engine.restore(gone);
    expect(store.get(gone)?.benched).toBeUndefined();
  });

  it("leaves whole kinds out, and drops them from the queue", () => {
    const { store, engine } = setup();
    store.get(ids[1])!.title = "Music video night";
    engine.enqueue(ids[1]);
    engine.leaveOut(["music"]);
    expect(store.data.queue).toEqual([]);
    expect(engine.status().upNext.map((pick) => pick.id)).not.toContain(ids[1]);
  });

  it("holds an opening countdown before the first video", () => {
    const { store } = setup();
    const engine = createEngine(store, { clock, startsOnAir: false });
    engine.goOnAir(30);
    expect(engine.snapshot()).toMatchObject({ videoId: null, opening: { at: now + 30_000 } });
    engine.skip();
    expect(engine.snapshot().videoId).toBeNull();
    run(engine, 31);
    expect(engine.snapshot().videoId).not.toBeNull();
    expect(engine.snapshot().opening).toBeNull();
  });

  it("only plays what has been downloaded", () => {
    const { store } = setup();
    const engine = createEngine(store, { clock, available: (item) => item.id === ids[1] });
    expect(engine.snapshot().videoId).toBe(ids[1]);
    expect(engine.playNow(ids[0])).toBe(false);
    engine.skip();
    expect(engine.snapshot().videoId).toBe(ids[1]);
  });

  it("offers what plays next for the overlay", () => {
    const { engine } = setup();
    const snapshot = engine.snapshot();
    expect(snapshot.next?.videoId).toBeDefined();
    expect(snapshot.next?.videoId).not.toBe(snapshot.videoId);
  });
});

describe("picker", () => {
  it("strongly prefers what hasn't just played", () => {
    const { store } = setup(2);
    store.data.history.push({ id: ids[0], playedAt: now });
    let hits = 0;
    for (let i = 0; i < 100; i++) {
      const [pick] = pickMany(store.data.items, store.data.history, 1, [], { ...clock, random: () => i / 100 });
      if (pick.id === ids[1]) hits++;
    }
    expect(hits).toBeGreaterThan(90);
  });

  it("measures title similarity by meaningful words", () => {
    expect(similarity("Zombies round 50 attempt", "Zombies round 30")).toBeGreaterThan(0.5);
    expect(similarity("Zombies", "Just chatting")).toBe(0);
  });
});

describe("parseVideoIds", () => {
  it("accepts the usual link shapes, one per line, without duplicates", () => {
    expect(
      parseVideoIds(
        "https://www.youtube.com/watch?v=aaaaaaaaaaa&t=1\nhttps://youtu.be/bbbbbbbbbbb?si=x\nhttps://youtube.com/live/ccccccccccc\nccccccccccc",
      ),
    ).toEqual(ids);
  });

  it("rejects other sites and junk", () => {
    expect(parseVideoIds("https://evil.example/watch?v=aaaaaaaaaaa hello")).toEqual([]);
  });
});
