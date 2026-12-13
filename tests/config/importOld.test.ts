import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as yaml from "js-yaml";
import { importOldSettings } from "../../src/config/importOld.js";

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "oneencode-import-"));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe("importOldSettings", () => {
  it("copies settings, keeps recordings pointing at the old folder and leaves the originals alone", () => {
    const old = path.join(root, "old");
    const data = path.join(root, "data");
    fs.mkdirSync(path.join(old, "config"), { recursive: true });
    const original = "# my legs\nlegs:\n  - id: archive\n    outputDir: recordings\n  - id: twitch\n";
    fs.writeFileSync(path.join(old, "config/legs.local.yaml"), original);
    fs.writeFileSync(path.join(old, "config/secrets.local.yaml"), "KEY: value\n");

    expect(importOldSettings(old, data)).toBe(true);

    const legs = (yaml.load(fs.readFileSync(path.join(data, "config/legs.local.yaml"), "utf8")) as { legs: Array<{ outputDir?: string }> }).legs;
    expect(legs[0].outputDir).toBe(path.join(old, "recordings"));
    expect(legs[1].outputDir).toBeUndefined();
    expect(fs.existsSync(path.join(data, "config/secrets.local.yaml"))).toBe(true);
    expect(fs.readFileSync(path.join(old, "config/legs.local.yaml"), "utf8")).toBe(original);
  });

  it("refuses a folder with no settings in it", () => {
    expect(importOldSettings(root, path.join(root, "data"))).toBe(false);
  });
});
