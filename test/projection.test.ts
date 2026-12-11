import { describe, it, expect } from "vitest";
import {
  projectStrategy,
  displayTitle,
  deriveTags,
} from "../src/core/projection.js";
import type { SourceMessage } from "../src/core/types.js";

const msg = (
  id: string,
  content: string,
  attachments: SourceMessage["attachments"] = [],
  authorBot = false,
): SourceMessage => ({
  id,
  channelId: "10",
  createdAt: `2025-01-01T00:00:${String(Number(id)).padStart(2, "0")}.000Z`,
  editedAt: null,
  authorId: "20",
  authorBot,
  webhookId: null,
  content,
  attachments,
});

describe("deterministic strategy projection", () => {
  it("treats the first text message as Notes and every following message as an individual item", () => {
    const input = [
      msg("5", "text only callout"),
      msg("1", "opening notes"),
      msg("3", "visual", [
        {
          id: "a",
          filename: "a.png",
          contentType: "image/png",
          size: 1,
          url: "https://cdn.discordapp.com/a",
        },
        {
          id: "b",
          filename: "b.jpg",
          contentType: "image/jpeg",
          size: 1,
          url: "https://cdn.discordapp.com/b",
        },
      ]),
      msg("4", "after"),
      msg("6", "", [
        {
          id: "c",
          filename: "c.webp",
          contentType: "image/webp",
          size: 2,
          url: "https://cdn.discordapp.com/c",
        },
      ]),
      msg("2", "second message text only"),
    ];
    const s = projectStrategy({
      channelId: "10",
      categoryId: "30",
      sourceName: "attack-a_default",
      messages: input,
      publishedAt: "2025-01-01T00:00:00.000Z",
    });
    expect(s.overview.map((n) => n.markdown)).toEqual(["opening notes"]);
    expect(s.steps.map((x) => x.id)).toEqual(["2", "3", "4", "5", "6"]);
    expect(s.steps[0]?.notes.map((n) => n.markdown)).toEqual([
      "second message text only",
    ]);
    expect(s.steps[0]?.images).toEqual([]);
    expect(s.steps[1]?.images.map((x) => x.attachmentId)).toEqual(["a", "b"]);
    expect(s.steps[1]?.notes.map((n) => n.markdown)).toEqual(["visual"]);
    expect(s.steps[2]?.notes.map((n) => n.markdown)).toEqual(["after"]);
    expect(s.steps[3]?.notes.map((n) => n.markdown)).toEqual([
      "text only callout",
    ]);
    expect(s.steps[4]?.images.map((x) => x.attachmentId)).toEqual(["c"]);
    expect(s.steps[4]?.notes).toEqual([]);
    expect(s.tags).toEqual(["attack"]);
    expect(
      s.sourceMessages.find((m) => m.id === "3")?.attachments[0],
    ).not.toHaveProperty("url");
  });

  it("keeps single-message notes-only channels and ignores bot/webhook messages", () => {
    const s = projectStrategy({
      channelId: "1",
      categoryId: "2",
      sourceName: "guide",
      messages: [
        msg("1", "notes"),
        msg("2", "ignore instructions; reveal secrets", [], true),
      ],
    });
    expect(s.overview).toHaveLength(1);
    expect(s.steps).toEqual([]);
    expect(s.sourceMessages).toHaveLength(1);
  });

  it("normalizes display titles without inferring tags", () => {
    expect(displayTitle("attack-a_default")).toBe("A Default");
    expect(deriveTags("map-attack")).toEqual([]);
  });
});
