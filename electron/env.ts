/**
 * Where the desktop app keeps things. Imported before anything from src/, which
 * resolves config, state and logs against the working directory.
 */
import fs from "node:fs";
import path from "node:path";
import { app } from "electron";

app.setName("OneEncode");

/** Set to run against a throwaway data folder. */
const override = process.env.ONEENCODE_DATA;
if (override) app.setPath("userData", path.join(override, "electron"));

export const resourcesDir = app.isPackaged ? path.join(process.resourcesPath, "app-files") : app.getAppPath();
/** Run from source, the project folder is the data folder, as it is for `npm start`. */
export const dataDir = override ?? (app.isPackaged ? path.join(app.getPath("userData"), "data") : app.getAppPath());

/** Put the shipped templates where the pipeline looks for them. */
function seedTemplates(): void {
  const configDir = path.join(dataDir, "config");
  fs.mkdirSync(configDir, { recursive: true });
  for (const name of ["mediamtx.yml", "platformProfiles.yaml"]) {
    fs.copyFileSync(path.join(resourcesDir, "config", name), path.join(configDir, name));
  }
  // New users' recordings go somewhere they'll find them, not into app data.
  const recordings = path.join(app.getPath("videos"), "OneEncode");
  const defaults = fs.readFileSync(path.join(resourcesDir, "config", "legs.default.yaml"), "utf8");
  fs.writeFileSync(path.join(configDir, "legs.default.yaml"), defaults.replace(/outputDir: recordings/g, `outputDir: ${JSON.stringify(recordings)}`));
}

fs.mkdirSync(dataDir, { recursive: true });
if (path.resolve(dataDir) !== path.resolve(resourcesDir)) seedTemplates();
process.chdir(dataDir);
process.env.ONEENCODE_RESOURCES = resourcesDir;
// ffmpeg.exe ships alongside the other resources.
process.env.PATH = `${resourcesDir}${path.delimiter}${process.env.PATH ?? ""}`;
