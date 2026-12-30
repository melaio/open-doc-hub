// The shared Markdown renderer: GitHub's additions work, and raw HTML still never reaches the page.
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Markdown } from "./Markdown";

afterEach(cleanup);

describe("Markdown", () => {
  it("shows a table, a task list, strikethrough and a bare link", () => {
    const { container } = render(<Markdown text={"| Name | Port |\n|---|---|\n| hub | 8080 |\n\n- [x] done\n\n~~old~~ and ~5\n\nhttps://example.com/docs"} />);
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("columnheader").map((c) => c.textContent)).toEqual(["Name", "Port"]);
    expect(within(table).getAllByRole("cell").map((c) => c.textContent)).toEqual(["hub", "8080"]);
    expect(container.querySelector<HTMLInputElement>("input[type=checkbox]")?.checked).toBe(true);
    expect(container.querySelector("del")?.textContent).toBe("old");
    expect(screen.getByRole("link").getAttribute("href")).toBe("https://example.com/docs");
  });

  it("drops raw HTML, in a table cell too", () => {
    const { container } = render(<Markdown text={"| A |\n|---|\n| <img src=x onerror=alert(1)> |\n\n<script>alert(1)</script>"} />);
    expect(container.querySelector("img, script")).toBeNull();
  });
});
