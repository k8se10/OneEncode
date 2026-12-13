import path from "node:path";

/**
 * A file that ships with OneEncode (MediaMTX, the built dashboard), as opposed
 * to the user's own config and state, which live under the working directory.
 * The desktop app installs the two in different places; from source they're the
 * same folder.
 */
export function resourcePath(relative: string): string {
  return path.resolve(process.env.ONEENCODE_RESOURCES ?? process.cwd(), relative);
}
