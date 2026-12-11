import { describe, it, expect } from "vitest";
import {
  buildLibraryPath,
  buildStrategyPath,
  parseRoute,
  slugifyCategory,
  slugifyStrategy,
} from "../web/src/router.js";

describe("URL routing", () => {
  const sunset = {
    id: "1580944846301040720",
    name: "SUNSET - SAGE TEJO CYPHER OMEN WAYLAY",
  };
  const strat = {
    id: "1580954361012555888",
    title: "A Default",
    tags: ["attack"] as const,
  };

  it("slugifies category and strategy names with their Discord IDs", () => {
    expect(slugifyCategory(sunset)).toBe("sunset-1580944846301040720");
    expect(slugifyStrategy(strat)).toBe("a-default-1580954361012555888");
    expect(buildLibraryPath(sunset, "attack")).toBe(
      "/sunset-1580944846301040720/attack",
    );
    expect(buildStrategyPath(sunset, strat, "2")).toBe(
      "/sunset-1580944846301040720/attack/a-default-1580954361012555888/2",
    );
    expect(buildStrategyPath(sunset, { ...strat, tags: ["defense"] }, "notes")).toBe(
      "/sunset-1580944846301040720/defense/a-default-1580954361012555888/notes",
    );
  });

  it("parses category + side URLs and defaults missing side to attack", () => {
    expect(parseRoute("/sunset-1580944846301040720/defense")).toEqual({
      categoryId: "1580944846301040720",
      side: "defense",
      strategyId: "",
      step: "",
    });
    expect(parseRoute("/sunset-1580944846301040720/lineups")).toEqual({
      categoryId: "1580944846301040720",
      side: "lineups",
      strategyId: "",
      step: "",
    });
    expect(parseRoute("/sunset-1580944846301040720")).toEqual({
      categoryId: "1580944846301040720",
      side: "attack",
      strategyId: "",
      step: "",
    });
  });

  it("parses named strategy URLs, slide numbers, and legacy links", () => {
    expect(
      parseRoute("/sunset-1580944846301040720/attack/a-default-555/3"),
    ).toEqual({
      categoryId: "1580944846301040720",
      side: "attack",
      strategyId: "555",
      step: "3",
    });
    expect(
      parseRoute("/sunset-1580944846301040720/defense/b-retake-555/notes"),
    ).toEqual({
      categoryId: "1580944846301040720",
      side: "defense",
      strategyId: "555",
      step: "notes",
    });
    expect(parseRoute("/sunset-1580944846301040720/strategy/555/2")).toEqual({
      categoryId: "1580944846301040720",
      side: "attack",
      strategyId: "555",
      step: "2",
    });
    expect(parseRoute("/", "#/strategy/555/step/777")).toEqual({
      categoryId: "",
      side: "attack",
      strategyId: "555",
      step: "777",
    });
  });
});
