import { describe, it, expect } from "vitest";
import { extractYouTubeLinks } from "../web/src/youtube.js";

describe("extractYouTubeLinks", () => {
  it("extracts watch, youtu.be, shorts, and live links with thumbnails", () => {
    const text = [
      "A default molly: https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s",
      "B lineup https://youtu.be/abcDEF12345?t=10.",
      "Short: https://youtube.com/shorts/987654321ab",
      "Duplicate ignored: https://youtu.be/dQw4w9WgXcQ",
      "Non-YT: https://example.com/watch?v=dQw4w9WgXcQ",
    ].join("\n");

    expect(extractYouTubeLinks(text)).toEqual([
      {
        id: "dQw4w9WgXcQ",
        url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s",
        thumbnail: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
      },
      {
        id: "abcDEF12345",
        url: "https://youtu.be/abcDEF12345?t=10",
        thumbnail: "https://i.ytimg.com/vi/abcDEF12345/hqdefault.jpg",
      },
      {
        id: "987654321ab",
        url: "https://youtube.com/shorts/987654321ab",
        thumbnail: "https://i.ytimg.com/vi/987654321ab/hqdefault.jpg",
      },
    ]);
  });

  it("ignores invalid video IDs", () => {
    expect(extractYouTubeLinks("https://youtu.be/short")).toEqual([]);
  });
});
