import type { Category, Strategy } from "../../src/core/types.js";
import { parseCategoryName } from "./agents.js";

export type SideTab = "attack" | "defense" | "lineups";

export interface AppRoute {
  categoryId: string;
  side: SideTab;
  strategyId: string;
  step: string;
}

const SIDES = new Set<string>(["attack", "defense", "lineups"]);

export function slugifyCategory(category: Pick<Category, "id" | "name">): string {
  const label = parseCategoryName(category.name).label;
  const slug = label
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug ? `${slug}-${category.id}` : category.id;
}

function extractCategoryId(segment: string): string {
  const decoded = decodeURIComponent(segment);
  const trailing = decoded.match(/(?:^|-)(\d+)$/);
  return trailing?.[1] ?? "";
}

export function parseRoute(pathname: string, hash = ""): AppRoute {
  // Backwards compatibility for legacy #/strategy/:id(/step/:step) links
  if (hash.startsWith("#/strategy/")) {
    const parts = hash.slice(2).split("/").filter(Boolean);
    const strategyId = parts[1] ? decodeURIComponent(parts[1]) : "";
    const step =
      parts[2] === "step" && parts[3] ? decodeURIComponent(parts[3]) : "";
    return { categoryId: "", side: "attack", strategyId, step };
  }

  const parts = pathname.split("/").filter(Boolean);
  if (parts.length === 0) {
    return { categoryId: "", side: "attack", strategyId: "", step: "" };
  }

  // /strategy/:id(/:step or /step/:step)
  if (parts[0] === "strategy" && parts[1]) {
    const strategyId = decodeURIComponent(parts[1]);
    const step =
      parts[2] === "step" && parts[3]
        ? decodeURIComponent(parts[3])
        : parts[2]
          ? decodeURIComponent(parts[2])
          : "";
    return { categoryId: "", side: "attack", strategyId, step };
  }

  const categoryId = extractCategoryId(parts[0]!);
  if (!categoryId) {
    return { categoryId: "", side: "attack", strategyId: "", step: "" };
  }

  // /:catSegment/strategy/:id(/:step)
  if (parts[1] === "strategy" && parts[2]) {
    const strategyId = decodeURIComponent(parts[2]);
    const step =
      parts[3] === "step" && parts[4]
        ? decodeURIComponent(parts[4])
        : parts[3]
          ? decodeURIComponent(parts[3])
          : "";
    return { categoryId, side: "attack", strategyId, step };
  }

  // /:catSegment/:side
  const maybeSide = parts[1]?.toLowerCase() ?? "";
  const side: SideTab = SIDES.has(maybeSide) ? (maybeSide as SideTab) : "attack";
  return { categoryId, side, strategyId: "", step: "" };
}

export function buildLibraryPath(
  category: Pick<Category, "id" | "name"> | undefined,
  side: SideTab,
): string {
  if (!category) return "/";
  return `/${slugifyCategory(category)}/${side}`;
}

export function buildStrategyPath(
  category: Pick<Category, "id" | "name"> | undefined,
  strategyId: string,
  step?: string,
): string {
  const idPart = encodeURIComponent(strategyId);
  const stepPart = step ? `/${encodeURIComponent(step)}` : "";
  if (!category) return `/strategy/${idPart}${stepPart}`;
  return `/${slugifyCategory(category)}/strategy/${idPart}${stepPart}`;
}

export function resolveStepSelection(
  strategy: Strategy | null,
  stepParam: string,
): { notesSelected: boolean; index: number } {
  if (!strategy || !strategy.steps.length) {
    return { notesSelected: true, index: 0 };
  }
  if (stepParam === "notes") {
    return { notesSelected: true, index: 0 };
  }
  if (/^\d+$/.test(stepParam)) {
    const asNumber = Number(stepParam);
    if (asNumber >= 1 && asNumber <= strategy.steps.length) {
      return { notesSelected: false, index: asNumber - 1 };
    }
  }
  const byId = strategy.steps.findIndex((s) => s.id === stepParam);
  if (byId >= 0) {
    return { notesSelected: false, index: byId };
  }
  return { notesSelected: false, index: 0 };
}
