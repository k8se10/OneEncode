import { describe, expect, it, vi } from "vitest";

vi.mock("../../src/logging/logRotation.js", () => ({
  appendRotatingLog: () => {
    throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
  },
}));

const { logEvent } = await import("../../src/logging/logger.js");

describe("logEvent on a full disk", () => {
  it("never throws, and says so only once", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    for (let i = 0; i < 3; i++) {
      expect(() => logEvent({ event: "relay_health", status: "up" })).not.toThrow();
    }
    expect(error).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });
});
