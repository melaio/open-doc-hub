// US-H5.3/AC4 — a group reader's portal: the endpoint line without Run or Open with Beepost; a reader is never ranked as
// a member.
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { atLeast } from "../util";
import { RunInBeepost } from "./apiref/RunInBeepost";

const line = (canRun?: boolean) =>
  render(
    <MemoryRouter>
      <RunInBeepost ws="w" col="billing" notebook="get-invoices.json" method="GET" path="/invoices" canRun={canRun} />
    </MemoryRouter>,
  );

describe("US-H5.3/AC4 group readers in the portal", () => {
  it("a member gets Run and its menu", () => {
    line();
    expect(screen.getByTitle("Run this request in Beepost on the web")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "More ways to run this request" })).toBeInTheDocument();
  });

  it("a reader gets the method and path line only", () => {
    line(false);
    expect(screen.getByText("GET")).toBeInTheDocument();
    expect(screen.queryByTitle("Run this request in Beepost on the web")).toBeNull();
    expect(screen.queryByRole("button", { name: "More ways to run this request" })).toBeNull();
  });

  it("a reader is below every role", () => {
    expect(atLeast("reader", "viewer")).toBe(false);
    expect(atLeast("viewer", "viewer")).toBe(true);
  });
});
