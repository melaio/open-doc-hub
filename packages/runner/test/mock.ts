// A local mock server for the runner's tests: it keeps what it got and answers by route (`METHOD /path` or `/path`),
// else echoes the request back as JSON.
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { BeeItem } from "@beepost-hub/format";

export interface Got { method: string; url: string; headers: Record<string, string | string[] | undefined>; body: string }
export type Route = (got: Got, res: ServerResponse) => void | Promise<void>;
export interface Mock { origin: string; port: number; got: Got[]; close(): Promise<void> }

export const json = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify(body));
};
export const echo: Route = (got, res) => json(res, 200, got);

/** A route answering with a MockRes function (cases.ts's respond). */
export const fromRespond = (f: (q: Got) => { status: number; headers: Record<string, string>; body: string }): Route => (g, res) => {
  const r = f(g);
  res.writeHead(r.status, r.headers);
  res.end(r.body);
};

export async function startMock(routes: Record<string, Route> = {}, fallback: Route = echo): Promise<Mock> {
  const got: Got[] = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const g: Got = { method: req.method ?? "", url: req.url ?? "", headers: req.headers, body: Buffer.concat(chunks).toString("utf8") };
    got.push(g);
    const path = g.url.split("?")[0];
    await (routes[`${g.method} ${path}`] ?? routes[path] ?? fallback)(g, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    origin: `http://127.0.0.1:${port}`,
    port,
    got,
    close: () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }),
  };
}

/** A notebook as the runner gets it (format's notebookItem): its id, kind, name and beepost cell's data. */
export const item = (id: string, kind: "request" | "flow" | "env", name: string, data: unknown): BeeItem => ({ id, kind, name, data });
