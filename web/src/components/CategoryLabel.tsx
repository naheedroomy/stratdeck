import { parseCategoryName } from "../agents.js";

export function CategoryLabel({
  name,
  variant = "inline",
}: {
  name: string;
  variant?: "sidebar" | "heading" | "breadcrumb" | "pill" | "inline";
}) {
  const parsed = parseCategoryName(name);
  if (parsed.agents.length === 0) {
    return <span className={`category-text category-${variant}`}>{parsed.label}</span>;
  }

  return (
    <span className={`category-rich category-${variant}`}>
      <span className="category-map">{parsed.label}</span>
      <span className="agent-roster" aria-label={parsed.agents.map((a) => a.name).join(", ")}>
        {parsed.agents.map((agent, i) => (
          <img
            key={`${agent.slug}-${i}`}
            className="agent-icon"
            src={agent.icon}
            alt={agent.name}
            title={agent.name}
            loading="lazy"
            decoding="async"
          />
        ))}
      </span>
    </span>
  );
}
