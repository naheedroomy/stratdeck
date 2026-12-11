import { describe, it, expect } from "vitest";
import {
  buildLibraryPath,
  buildStrategyPath,
  parseRoute,
  slugifyCategory,
} from "../web/src/router.js";

describe("URL routing", () => {
  const sunset = {
    id: "1580944846301040720",
    name: "SUNSET - SAGE TEJO CYPHER OMEN WAYLAY",
  };

  it("slugifies category map names with their Discord category ID", () => {
    expect(slugifyCategory(sunset)).toBe("sunset-1580944846301040720");
    expect(buildLibraryPath(sunset, "attack")).toBe(
      "/sunset-1580944846301040720/attack",
    );
    expect(buildLibraryPath(sunset, "lineups")).toBe(
      "/sunset-1580944846301040720/lineups",
    );
    expect(buildStrategyPath(sunset, "999", "2")).toBe(
      "/sunset-1580944846301040720/strategy/999/2",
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

  it("parses strategy + slide number URLs and legacy hash links", () => {
    expect(parseRoute("/sunset-1580944846301040720/strategy/555/3")).toEqual({
      categoryId: "1580944846301040720",
      side: "attack",
      strategyId: "555",
      step: "3",
    });
    expect(
      parseRoute("/sunset-1580944846301040720/strategy/555/notes"),
    ).toEqual({
      categoryId: "1580944846301040720",
      side: "attack",
      strategyId: "555",
      step: "notes",
    });
    expect(parseRoute("/", "#/strategy/555/step/777")).toEqual({
      categoryId: "",
      side: "attack",
      strategyId: "555",
      step: "777",
    });
  });
});
