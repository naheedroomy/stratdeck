import { describe, it, expect } from "vitest";
import { parseCategoryName } from "../web/src/agents.js";

describe("parseCategoryName", () => {
  it("parses standard map and agent list separated by a dash", () => {
    const parsed = parseCategoryName("SUNSET - SAGE TEJO CYPHER OMEN WAYLAY");
    expect(parsed.label).toBe("SUNSET");
    expect(parsed.agents.map((a) => a.name)).toEqual([
      "Sage",
      "Tejo",
      "Cypher",
      "Omen",
      "Waylay",
    ]);
    expect(parsed.agents.map((a) => a.icon)).toEqual([
      "/agents/sage.webp",
      "/agents/tejo.webp",
      "/agents/cypher.webp",
      "/agents/omen.webp",
      "/agents/waylay.webp",
    ]);
  });

  it("handles stylized Unicode, KAY/O, aliases, and alternate delimiters", () => {
    const parsed = parseCategoryName("𝗔𝗦𝗖𝗘𝗡𝗧 · JETT, SOVA, OMEN, KAY/O, KJ");
    expect(parsed.label).toBe("ASCENT");
    expect(parsed.agents.map((a) => a.slug)).toEqual([
      "jett",
      "sova",
      "omen",
      "kayo",
      "killjoy",
    ]);
  });

  it("parses trailing agent lists even without a separator", () => {
    const parsed = parseCategoryName("LOTUS RAZE FADE OMEN VIPER KILLJOY");
    expect(parsed.label).toBe("LOTUS");
    expect(parsed.agents.map((a) => a.slug)).toEqual([
      "raze",
      "fade",
      "omen",
      "viper",
      "killjoy",
    ]);
  });

  it("handles common typos like Pheonix and UK spellings like Harbour", () => {
    const parsed = parseCategoryName("Haven - Neon Pheonix Omen Chamber Sova");
    expect(parsed.label).toBe("Haven");
    expect(parsed.agents.map((a) => a.name)).toEqual([
      "Neon",
      "Phoenix",
      "Omen",
      "Chamber",
      "Sova",
    ]);

    const uk = parseCategoryName("Pearl - Harbour Viper Astra Jett Fade");
    expect(uk.agents.map((a) => a.slug)).toEqual([
      "harbor",
      "viper",
      "astra",
      "jett",
      "fade",
    ]);
  });

  it("falls back to plain text when category does not list agents", () => {
    const parsed = parseCategoryName("GENERAL - PISTOL ROUNDS");
    expect(parsed.label).toBe("GENERAL - PISTOL ROUNDS");
    expect(parsed.agents).toEqual([]);
  });
});
