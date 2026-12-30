// SCR-NOT-FOUND — a page that doesn't exist or that the caller may not see; it doesn't say which (US-H7.1/AC3, AC4).
import { Link } from "react-router-dom";
import { Layout } from "../Layout";
import { Screen } from "../Screen";

export function NotFound() {
  return (
    <Screen id="SCR-NOT-FOUND">
      <Layout crumbs={[{ label: "Not found" }]}>
        <h1>Page not found</h1>
        <p className="muted">404 · This page doesn't exist, or you don't have access to it.</p>
        <Link className="btn" to="/">Back to your workspaces</Link>
      </Layout>
    </Screen>
  );
}
