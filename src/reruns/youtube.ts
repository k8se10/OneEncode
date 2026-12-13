const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

export function isVideoId(value: string): boolean {
  return VIDEO_ID.test(value);
}

function videoIdOf(text: string): string | null {
  if (VIDEO_ID.test(text)) return text;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www|m)\./, "");
  const segments = url.pathname.split("/").filter(Boolean);
  let id: string | null | undefined;
  if (host === "youtu.be") id = segments[0];
  else if (host === "youtube.com") {
    id = url.searchParams.get("v") ?? (["live", "embed", "shorts"].includes(segments[0]) ? segments[1] : null);
  }
  return id && VIDEO_ID.test(id) ? id : null;
}

/** Video ids from pasted text: links or bare ids, separated by spaces or new lines. */
export function parseVideoIds(text: string): string[] {
  const found = text.split(/\s+/).flatMap((part) => videoIdOf(part) ?? []);
  return [...new Set(found)];
}

/** Title from YouTube's public oEmbed endpoint (documented, no key or login). Falls back to the id. */
export async function fetchTitle(id: string): Promise<string> {
  try {
    const watch = encodeURIComponent(`https://www.youtube.com/watch?v=${id}`);
    const res = await fetch(`https://www.youtube.com/oembed?url=${watch}&format=json`, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return id;
    const body = (await res.json()) as { title?: unknown };
    return typeof body.title === "string" && body.title ? body.title : id;
  } catch {
    return id;
  }
}
