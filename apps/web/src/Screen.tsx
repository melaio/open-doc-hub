// Correlation IDs (AGENTS.md, US-H1.6/AC9): in a dev build a screen's root element has data-screen-id and a badge in
// its corner shows its SCR-…; a production build has neither: `import.meta.env.DEV` is false there and the bundler
// drops the whole branch (scripts/check-prod.mjs checks the bundle).
import type { ReactNode } from "react";

/** badgeLeft: the badge goes to the left corner, for a screen that holds another one (SCR-MANAGE-SHELL). */
export function Screen({ id, className, badgeLeft = false, children }: { id: string; className?: string; badgeLeft?: boolean; children: ReactNode }) {
  if (import.meta.env.DEV) {
    return (
      <div className={className} data-screen-id={id}>
        {children}
        <span
          className="screen-badge"
          style={{
            position: "fixed", ...(badgeLeft ? { left: 8 } : { right: 8 }), bottom: 8, zIndex: 1000, padding: "2px 8px", borderRadius: 6,
            background: "#1c1e23", color: "#fff", font: "11px/1.6 Menlo, monospace", opacity: 0.8, pointerEvents: "none",
          }}
        >
          {id}
        </span>
      </div>
    );
  }
  return <div className={className}>{children}</div>;
}
