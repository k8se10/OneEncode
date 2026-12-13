import fs from "node:fs";
import path from "node:path";

/** Raster formats only: an SVG served from the dashboard's own origin could carry script. */
const FORMATS: Array<{ extension: string; type: string; matches: (b: Buffer) => boolean }> = [
  { extension: "png", type: "image/png", matches: (b) => b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) },
  { extension: "jpg", type: "image/jpeg", matches: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { extension: "webp", type: "image/webp", matches: (b) => b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP" },
  { extension: "gif", type: "image/gif", matches: (b) => b.toString("ascii", 0, 4) === "GIF8" },
];

export const MAX_LOGO_BYTES = 4 * 1024 * 1024;

export interface Logo {
  file: string;
  type: string;
  /** Changes when the logo does, so players reload it. */
  version: number;
}

/** The channel's own logo, kept as `channel-logo.<ext>` in the state folder. */
export function createLogoStore(directory: string) {
  const fileFor = (extension: string) => path.join(directory, `channel-logo.${extension}`);

  function current(): Logo | null {
    for (const format of FORMATS) {
      const file = fileFor(format.extension);
      if (fs.existsSync(file)) return { file, type: format.type, version: Math.floor(fs.statSync(file).mtimeMs) };
    }
    return null;
  }

  function remove(): void {
    for (const format of FORMATS) fs.rmSync(fileFor(format.extension), { force: true });
  }

  return {
    current,
    remove,
    save(data: Buffer): void {
      const format = FORMATS.find((candidate) => candidate.matches(data));
      if (!format || data.length > MAX_LOGO_BYTES) throw new Error("Use a PNG, JPG, WebP or GIF image under 4 MB.");
      fs.mkdirSync(directory, { recursive: true });
      remove();
      fs.writeFileSync(fileFor(format.extension), data);
    },
  };
}
