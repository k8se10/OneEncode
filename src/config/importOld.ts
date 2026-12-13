import fs from "node:fs";
import path from "node:path";
import { parseDocument, isMap, isSeq } from "yaml";

const FILES = ["config/legs.local.yaml", "config/secrets.local.yaml", "state/reruns.json"];

/**
 * Brings an older OneEncode folder's settings into the desktop app's data
 * folder. The originals are only read, so they stay behind as the backup.
 * Returns false when the folder holds no OneEncode settings.
 */
export function importOldSettings(fromDir: string, dataDir: string): boolean {
  if (!fs.existsSync(path.join(fromDir, FILES[0]))) return false;
  for (const file of FILES) {
    const source = path.join(fromDir, file);
    if (!fs.existsSync(source)) continue;
    const target = path.join(dataDir, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
  }

  // Recording folders were relative to the old folder; keep pointing there.
  const legsPath = path.join(dataDir, FILES[0]);
  const doc = parseDocument(fs.readFileSync(legsPath, "utf8"));
  const legs = doc.get("legs");
  if (isSeq(legs)) {
    for (const leg of legs.items) {
      if (!isMap(leg)) continue;
      const outputDir = leg.get("outputDir");
      if (typeof outputDir === "string") leg.set("outputDir", path.resolve(fromDir, outputDir));
    }
    fs.writeFileSync(legsPath, doc.toString(), "utf8");
  }
  return true;
}
