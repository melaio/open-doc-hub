// The API the e2e runs reach (US-H1.6/AC6): echoes the method, path, the query as `args` (like httpbin, which Melaio's
// example notebooks call; US-H1.8/AC4), the X-Api-Key and X-User headers and the body; POST /v1/carts answers 201,
// everything else 200, each with an x-mock header.
import { createServer } from "node:http";

const port = Number(process.env.MOCK_PORT ?? 8788);

createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => { body += chunk; });
  req.on("end", () => {
    if (req.url === "/health") {
      res.end("ok");
      return;
    }
    const created = req.method === "POST" && (req.url ?? "").startsWith("/v1/carts");
    res.writeHead(created ? 201 : 200, { "content-type": "application/json", "x-mock": "yes" });
    const args = Object.fromEntries(new URL(req.url ?? "/", "http://mock").searchParams);
    res.end(JSON.stringify({ method: req.method, path: req.url, args, apiKey: req.headers["x-api-key"] ?? null, user: req.headers["x-user"] ?? null, body }));
  });
}).listen(port, "127.0.0.1", () => console.log(`mock api on http://127.0.0.1:${port}`));
