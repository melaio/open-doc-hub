// US-H1.6/AC9: in a dev build (Vitest runs one) a screen's root has data-screen-id and shows its SCR-… badge; the
// production side is checked on the bundle by scripts/check-prod.mjs.
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Screen } from "./Screen";

describe("US-H1.6/AC9 Screen", () => {
  it("dev build: data-screen-id on the root and a badge with the ID", () => {
    expect(import.meta.env.DEV).toBe(true);
    const { container } = render(<Screen id="SCR-TEST-ONE"><p>body</p></Screen>);
    expect(container.firstElementChild).toHaveAttribute("data-screen-id", "SCR-TEST-ONE");
    expect(screen.getByText("SCR-TEST-ONE")).toHaveClass("screen-badge");
  });
});
