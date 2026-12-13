// Gathers the license of every package built into the app and dashboard, so the installer can carry them.
import fs from "node:fs";
import path from "node:path";

const out = process.argv[2];
const seen = new Map();

function collect(dir, names) {
  for (const name of names) {
    // Nested first, then hoisted, as Node itself resolves it.
    let from = dir;
    let home = null;
    while (!home) {
      const candidate = path.join(from, "node_modules", name);
      if (fs.existsSync(path.join(candidate, "package.json"))) home = candidate;
      else if (path.dirname(from) === from) break;
      else from = path.dirname(from);
    }
    if (!home) continue;
    const info = JSON.parse(fs.readFileSync(path.join(home, "package.json"), "utf8"));
    const key = `${info.name}@${info.version}`;
    if (seen.has(key)) continue;
    const file = fs.readdirSync(home).find((entry) => /^(licen[cs]e|copying)(\.|$)/i.test(entry));
    const text = file ? fs.readFileSync(path.join(home, file), "utf8").trim() : `License: ${info.license ?? "not stated"}`;
    seen.set(key, `${key} (${info.license ?? "see below"})\n\n${text}`);
    collect(home, Object.keys(info.dependencies ?? {}));
  }
}

for (const root of [".", "web"]) {
  collect(path.resolve(root), Object.keys(JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).dependencies ?? {}));
}
const divider = `\n\n${"-".repeat(70)}\n\n`;
fs.writeFileSync(out, `Third-party packages built into OneEncode${divider}${[...seen.keys()].sort().map((key) => seen.get(key)).join(divider)}\n`);
console.log(`  ${seen.size} package notices`);
