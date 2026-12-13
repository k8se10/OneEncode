import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createLogoStore } from "../../src/reruns/logo.js";

let directory: string;
beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "oneencode-logo-"));
});
afterEach(() => {
  fs.rmSync(directory, { recursive: true, force: true });
});

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);

describe("channel logo", () => {
  it("keeps one logo at a time and can remove it", () => {
    const logo = createLogoStore(directory);
    expect(logo.current()).toBeNull();
    logo.save(png);
    logo.save(jpg);
    expect(logo.current()?.type).toBe("image/jpeg");
    expect(fs.readdirSync(directory)).toEqual(["channel-logo.jpg"]);
    logo.remove();
    expect(logo.current()).toBeNull();
  });

  it("refuses anything that isn't a picture, SVG included", () => {
    expect(() => createLogoStore(directory).save(Buffer.from("<svg onload=alert(1)>"))).toThrow(/PNG/);
  });
});
