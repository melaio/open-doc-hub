// US-H6.1/AC5 — a comment's Markdown is rendered, its raw HTML is not. US-H6.5 — a mention shows the user's current name.
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CommentText } from "./CommentText";

describe("US-H6.1/AC5 comment text", () => {
  it("renders Markdown and drops raw HTML", () => {
    const { container } = render(
      <CommentText text={'Is **this** true?\n\n<script>window.hacked = true</script>\n\nInline <b onclick="x()">bold</b>\n\n<img src="x" onerror="x()">'} />,
    );
    expect(container.querySelector("strong")).toHaveTextContent("this");
    expect(container.querySelector("script, b, img, [onclick], [onerror]")).toBeNull();
    expect(container).not.toHaveTextContent("hacked");
  });

  it("gives links rel nofollow noopener, drops unsafe targets and loads no image", () => {
    const { container } = render(<CommentText text={"[docs](https://example.test/a) [bad](javascript:alert(1)) ![a chart](https://example.test/t.png)"} />);
    const link = screen.getByRole("link", { name: "docs" });
    expect(link).toHaveAttribute("href", "https://example.test/a");
    expect(link).toHaveAttribute("rel", "nofollow noopener");
    expect(container.innerHTML).not.toContain("javascript:");
    expect(container.querySelector("img")).toBeNull();
    expect(container).toHaveTextContent("a chart");
  });
});

describe("US-H6.5 mentions in a comment", () => {
  it("shows a mentioned user's name as plain text", () => {
    const id = "0b7c1c1e-6a53-4f0e-9d5c-3f1f7a1f2b10";
    const other = id.replace("0b", "1b");
    const { container } = render(<CommentText text={`**Hi** @[${id}] and @[${other}]`} mentions={[{ id, name: "Ana *B* [x](https://example.test)" }]} />);
    expect(container).toHaveTextContent("Hi @Ana *B* [x](https://example.test) and @unknown user");
    expect(container.querySelector("em, a")).toBeNull();
  });
});
