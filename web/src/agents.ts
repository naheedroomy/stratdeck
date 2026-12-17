export interface AgentInfo {
  slug: string;
  name: string;
  icon: string;
}

export interface ParsedCategory {
  raw: string;
  label: string;
  agents: AgentInfo[];
}

const AGENT_ENTRIES: readonly [string, string][] = [
  ["astra", "Astra"],
  ["breach", "Breach"],
  ["brimstone", "Brimstone"],
  ["chamber", "Chamber"],
  ["clove", "Clove"],
  ["cypher", "Cypher"],
  ["deadlock", "Deadlock"],
  ["fade", "Fade"],
  ["gekko", "Gekko"],
  ["harbor", "Harbor"],
  ["hush", "Hush"],
  ["iso", "Iso"],
  ["jett", "Jett"],
  ["kayo", "KAY/O"],
  ["killjoy", "Killjoy"],
  ["miks", "Miks"],
  ["neon", "Neon"],
  ["omen", "Omen"],
  ["phoenix", "Phoenix"],
  ["raze", "Raze"],
  ["reyna", "Reyna"],
  ["sage", "Sage"],
  ["skye", "Skye"],
  ["sova", "Sova"],
  ["tejo", "Tejo"],
  ["veto", "Veto"],
  ["viper", "Viper"],
  ["vyse", "Vyse"],
  ["waylay", "Waylay"],
  ["yoru", "Yoru"],
];

const AGENT_MAP = new Map<string, AgentInfo>(
  AGENT_ENTRIES.map(([slug, name]) => [
    slug,
    { slug, name, icon: `/agents/${slug}.webp` },
  ]),
);

const ALIASES: Record<string, string> = {
  brim: "brimstone",
  kj: "killjoy",
  phx: "phoenix",
  pheonix: "phoenix",
  harbour: "harbor",
  kay0: "kayo",
};

function damerauOne(a: string, b: string): boolean {
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0;
  while (i < la && i < lb && a[i] === b[i]) i++;
  if (i === la && i === lb) return true;
  if (la === lb) {
    // Adjacent transposition (e.g. pheonix <-> phoenix)
    if (
      i + 1 < la &&
      a[i] === b[i + 1] &&
      a[i + 1] === b[i] &&
      a.slice(i + 2) === b.slice(i + 2)
    ) {
      return true;
    }
    // Single substitution
    return a.slice(i + 1) === b.slice(i + 1);
  }
  // Single insertion or deletion
  return la > lb
    ? a.slice(i + 1) === b.slice(i)
    : a.slice(i) === b.slice(i + 1);
}

function lookupAgent(token: string, allowFuzzy = false): AgentInfo | undefined {
  const key = token
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  if (!key) return undefined;
  const direct = AGENT_MAP.get(ALIASES[key] ?? key);
  if (direct) return direct;
  if (!allowFuzzy || key.length < 4) return undefined;

  let matched: AgentInfo | undefined;
  for (const [slug, info] of AGENT_MAP) {
    if (damerauOne(key, slug)) {
      if (matched) return undefined; // Ambiguous
      matched = info;
    }
  }
  return matched;
}

function parseAgentList(text: string): AgentInfo[] | null {
  const tokens = text
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (tokens.length === 0) return null;
  const agents: AgentInfo[] = [];
  for (const token of tokens) {
    const agent = lookupAgent(token, true);
    if (!agent) return null;
    agents.push(agent);
  }
  return agents;
}

export function parseCategoryName(raw: string): ParsedCategory {
  const norm = raw.normalize("NFKC").trim();
  if (!norm) return { raw, label: raw, agents: [] };

  // Pattern 1: "MAP - AGENT1 AGENT2 ..." (supports -, –, —, |, ·, :)
  const sepMatch = norm.match(/^(.+?)\s*[-–—|·:]\s+(.+)$/);
  if (sepMatch) {
    const left = sepMatch[1]!.trim();
    const right = sepMatch[2]!.trim();
    const agents = parseAgentList(right);
    if (left && agents && agents.length > 0) {
      return { raw, label: left, agents };
    }
  }

  // Pattern 2: "MAP AGENT1 AGENT2 ..." (at least 2 trailing agent tokens after a non-agent prefix)
  const tokens = norm.split(/[\s,]+/).filter(Boolean);
  if (tokens.length >= 3) {
    let splitAt = tokens.length;
    while (splitAt > 0 && lookupAgent(tokens[splitAt - 1]!, false)) {
      splitAt--;
    }
    const trailingCount = tokens.length - splitAt;
    if (splitAt > 0 && trailingCount >= 2) {
      const label = tokens.slice(0, splitAt).join(" ");
      const agents = tokens
        .slice(splitAt)
        .map((t) => lookupAgent(t, false)!)
        .filter(Boolean);
      return { raw, label, agents };
    }
  }

  return { raw, label: raw, agents: [] };
}
