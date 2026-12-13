import { beforeEach, describe, expect, it, vi } from "vitest";
import { createEngine } from "../../src/reruns/engine.js";
import type { PickerClock } from "../../src/reruns/picker.js";
import { createRerunStore } from "../../src/reruns/store.js";
import { createUpcoming, parseLiveTab, parseStartTime } from "../../src/reruns/upcoming.js";

const NOW = new Date(2026, 5, 1, 18, 0).getTime();
const clock: PickerClock = { now: () => NOW, hour: () => 18, random: () => 0 };

const tile = (contentId: string, title: string, badge: string) => ({
  lockupViewModel: {
    contentId,
    contentImage: { badges: [{ thumbnailBadgeViewModel: { text: badge } }] },
    metadata: { lockupMetadataViewModel: { title: { content: title } } },
  },
});
const tab = (...tiles: object[]) => `<script>var ytInitialData = ${JSON.stringify({ contents: tiles })};</script>`;
const watch = (time: number) => `{"scheduledStartTime":"${time / 1000}"}`;

/** A channel with one stream to come, and one already over. */
function setup(startsAt = NOW + 3_600_000) {
  const store = createRerunStore(null);
  store.data.owners = [{ channelId: "UCabc", url: "https://www.youtube.com/@me", name: "Me" }];
  const engine = createEngine(store, { clock });
  const state = { startsAt };
  const upcoming = createUpcoming(
    store,
    engine,
    async (url) => (url.includes("/streams") ? tab(tile("aaaaaaaaaaa", "Friday night", "Upcoming"), tile("bbbbbbbbbbb", "Old one", "2:11:00")) : watch(state.startsAt)),
    () => NOW,
  );
  return { store, engine, upcoming, state };
}

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("streams scheduled on YouTube", () => {
  it("reads which streams are still to come, and when", () => {
    expect(parseLiveTab(tab(tile("aaaaaaaaaaa", "Friday night", "Upcoming"), tile("bbbbbbbbbbb", "Old one", "2:11:00")))).toEqual([
      { videoId: "aaaaaaaaaaa", title: "Friday night" },
    ]);
    expect(parseStartTime(watch(NOW))).toBe(NOW);
    expect(() => parseLiveTab("<html>a cookie notice</html>")).toThrow();
  });

  it("only offers them: nothing is scheduled until the streamer says it is a live show", async () => {
    const { store, engine, upcoming } = setup();
    await upcoming.check();
    expect(upcoming.status().suggestions).toMatchObject([{ videoId: "aaaaaaaaaaa", title: "Friday night", channel: "Me" }]);
    expect(store.data.slots).toHaveLength(0);
    expect(engine.view().notices).toHaveLength(0);

    upcoming.accept("aaaaaaaaaaa");
    expect(store.data.slots).toMatchObject([{ kind: "live", title: "Friday night", youtube: "aaaaaaaaaaa" }]);
    expect(upcoming.status().suggestions).toHaveLength(0);
  });

  it("moves an accepted show when YouTube moves it, but leaves the streamer's own change alone", async () => {
    const { store, engine, upcoming, state } = setup();
    await upcoming.check();
    upcoming.accept("aaaaaaaaaaa");
    const slot = store.data.slots[0];
    engine.updateSlot(slot.id, { ...slot, startsAt: slot.startsAt + 60_000 });
    await upcoming.check();
    expect(store.data.slots[0].startsAt).toBe(state.startsAt + 60_000);

    state.startsAt += 1_800_000;
    await upcoming.check();
    expect(store.data.slots[0].startsAt).toBe(state.startsAt);
  });

  it("doesn't offer the rerun stream again once told what it is", async () => {
    const { store, upcoming } = setup();
    await upcoming.check();
    upcoming.dismiss("aaaaaaaaaaa");
    await upcoming.check();
    expect(upcoming.status().suggestions).toHaveLength(0);
    expect(store.data.slots).toHaveLength(0);
  });
});
