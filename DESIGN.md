# Stratdeck interface

Stratdeck is a dark, dense tactical strategy reader synchronized from Discord, styled to share the visual system of Icarus (`tacticalVioletTheme`) so both apps feel like one workbench. Deep zinc grounds keep screenshots and notes dominant; violet is reserved exclusively for active selections, focus, and primary commands.

## Visual system

- **Surfaces & borders:** Ground `#09090b`, panels/sidebar/cards/dialogs `#18181b`, secondary surfaces & 1px borders `#27272a`, input borders `#3f3f46`, foreground ink `#fafafa`, control glyphs `#d4d4d8`, muted ink `#a1a1aa`.
- **One command color:** Primary violet `#7c3aed` with `#f9fafb` ink for primary actions and active pills; `#8b5cf6` (`accentInk` / `ring`) for links, carets, and focus outlines; `#4c1d95` for text selection.
- **Tactical semantics:** Attack `#ef4444` / `#f87171`, defense `#6ba6c9`, synced/copied `#69f0af`, stale/warning `#e5b762`. Never reused for general UI emphasis.
- **Raised surfaces & depth:** Depth is tonal first (background, panel, secondary) with 1px zinc borders. Primary actions, active segmented tabs, and active walkthrough steps use Icarus's lit-from-above raised gradient with 1px top rim light, 1px bottom shade, and 1px drop shadow. Selected sidebar categories use the raised zinc surface. Hover states stay flat. Floating dialogs carry soft elevation shadows (`0 8px 24px rgba(0, 0, 0, 0.28)`).
- **Radii & motion:** 6px nested tabs, 8px controls/inputs, 12px panels/cards/rows, 16px dialogs. Local system sans-serif only; no external font requests. All transitions use `cubic-bezier(0.23, 1, 0.32, 1)` (150–220ms). Buttons press to `scale(0.97)` on `:active` (100ms); cards, strategy rows, and images do not press or animate on hover.

## Behavior and accessibility

Stable channel/message links, keyboard progression, explicit category/filter state, reduced-motion support, visible violet focus outlines, labeled controls, touch-friendly targets, accessible image dialog, and safe Markdown are retained. Empty, error, stale, unavailable, notes-only, and media-warning states have explicit messaging. Original source content is never rewritten.

## Provenance

The app and synthetic fixture are locally built; no live team screenshots or source content are embedded as public assets. The application design is separate from the Papermorph originating workspace; see `NOTICE`.
