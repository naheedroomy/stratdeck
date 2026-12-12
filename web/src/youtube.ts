export interface YouTubeLink {
  id: string;
  url: string;
  thumbnail: string;
}

const URL_RE =
  /https?:\/\/(?:(?:www|m)\.)?(?:youtube\.com|youtu\.be)\/[^\s<>)\]]+/gi;

export function extractYouTubeLinks(text: string): YouTubeLink[] {
  const seen = new Set<string>();
  const links: YouTubeLink[] = [];

  for (const match of text.matchAll(URL_RE)) {
    const raw = match[0].replace(/[.,!?;:'"]+$/, "");
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      continue;
    }

    const host = parsed.hostname.toLowerCase();
    let id = "";
    if (host === "youtu.be" || host === "www.youtu.be") {
      id = parsed.pathname.split("/").filter(Boolean)[0] ?? "";
    } else if (host.endsWith("youtube.com")) {
      const parts = parsed.pathname.split("/").filter(Boolean);
      if (parts[0] === "watch") {
        id = parsed.searchParams.get("v") ?? "";
      } else if (
        parts[0] === "shorts" ||
        parts[0] === "embed" ||
        parts[0] === "live"
      ) {
        id = parts[1] ?? "";
      }
    }

    if (!/^[A-Za-z0-9_-]{11}$/.test(id) || seen.has(id)) continue;
    seen.add(id);
    links.push({
      id,
      url: raw,
      thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    });
  }

  return links;
}
