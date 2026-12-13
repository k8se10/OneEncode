/**
 * Which kind of stream a video is, judged from its title, so the channel can
 * dress each programme to match. The streamer can overrule it per video.
 */
const KEYWORDS: Record<string, string> = {
  // Order matters: the more specific kinds are tried first.
  horror: "horror|scary|zombies?|outlast|phasmophobia|resident evil|dead by daylight|silent hill|five nights|fnaf|amnesia|dying light|infected|nightmare|haunted|lethal company",
  royale: "battle royale|warzone|fortnite|apex|pubg|royale",
  shooter: "cod|call of duty|mw2|mw3|black ops|bo6|valorant|counter[ -]strike|cs2|csgo|battlefield|halo|overwatch|r6|siege|destiny|deathmatch|sniper|multiplayer|killstreak",
  sports: "fifa|fc ?2[4-9]|football|soccer|premier league|nba|madden|nfl|wwe|ufc|rocket league|pro clubs|career mode|ultimate team|golf|cricket",
  racing: "forza|gran turismo|f1|formula|racing|race|need for speed|nfs|drift|assetto|iracing|mario kart|rally|trackmania",
  sandbox: "minecraft|terraria|roblox|lego|smp|skyblock|rust|ark|valheim|palworld|satisfactory|factorio|gmod|building",
  fantasy: "elden ring|dark souls|bloodborne|sekiro|skyrim|zelda|witcher|baldur'?s gate|diablo|final fantasy|warcraft|rpg|dragon|boss fight|souls|runescape|path of exile",
  strategy: "strategy|civilization|civ ?6|age of empires|starcraft|total war|xcom|chess|tft|league of legends|dota|hearthstone|cities skylines|tower defen[cs]e",
  retro: "retro|arcade|8[ -]bit|16[ -]bit|pixel|snes|sega|mega drive|game ?boy|ps1|ps2|n64|speedrun",
  music: "music|dj|beats|karaoke|guitar|piano|singing|concert|beat saber|album",
  tech: "dev|development|coding|programming|devlog|software|engine|modding|reverse engineering|update|release|tutorial|tech",
  chat: "just chatting|chatting|q ?& ?a|ama|irl|react|reacting|catch[ -]up|podcast|talk|chill|cooking|art|drawing|unboxing",
};

export const GENRES = Object.keys(KEYWORDS);

// Whole words only: "art" must not match "start".
const patterns = GENRES.map((genre) => ({ genre, pattern: new RegExp(`(^|[^a-z0-9])(${KEYWORDS[genre]})($|[^a-z0-9])`, "i") }));

export const CATEGORIES = ["games", "music", "talk"] as const;
export type Category = (typeof CATEGORIES)[number];

/** The broad kind, for leaving things out of rotation. A title that says nothing counts as games. */
export function categoryOf(genre: string | null): Category {
  if (genre === "music") return "music";
  return genre === "chat" || genre === "tech" ? "talk" : "games";
}

/** The kind of stream a title suggests, or null when it doesn't say. */
export function genreFromTitle(title: string): string | null {
  return patterns.find((candidate) => candidate.pattern.test(title))?.genre ?? null;
}
