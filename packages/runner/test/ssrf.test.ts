// US-H1.5/AC4, AC5: private, loopback, link-local and metadata addresses are blocked — written in the URL, behind a
// host name (checked after DNS resolution) and on every redirect — unless HUB_RUN_ALLOW lists them;
// HUB_RUN_DENY_PUBLIC=true makes the allowlist the only way out.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NetGuard, runNotebook, type Resolver, type RunResult } from "../src";
import { item, json, startMock, type Mock } from "./mock";

let mock: Mock;
const guards: NetGuard[] = [];
const guard = (...a: ConstructorParameters<typeof NetGuard>) => { const g = new NetGuard(...a); guards.push(g); return g; };
/** A resolver with fixed answers: a DNS name resolving where the test says. */
const dnsOf = (table: Record<string, string>): Resolver => async (host) => {
  const address = table[host];
  if (!address) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: "ENOTFOUND" });
  return [{ address, family: address.includes(":") ? 6 : 4 }];
};

beforeAll(async () => {
  mock = await startMock({
    "/ok": (_g, res) => json(res, 200, { ok: true }),
    "/to-metadata": (_g, res) => { res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data/" }); res.end(); },
    "/to-name": (_g, res) => { res.writeHead(302, { location: `http://evil.test:${mock.port}/ok` }); res.end(); },
    "/to-ok": (_g, res) => { res.writeHead(302, { location: "/ok" }); res.end(); },
  });
});
afterAll(async () => {
  await mock.close();
  await Promise.all(guards.map((g) => g.close()));
});

function get(net: NetGuard, url: string): Promise<RunResult> {
  const target = item("repo:get.json", "request", "Get", { method: "GET", url });
  return runNotebook({ target, items: [target], env: {}, secrets: [], net, limits: { requestMs: 5000 } });
}

describe("US-H1.5/AC4 blocked addresses", () => {
  it.each([
    ["http://127.0.0.1:9/", "127.0.0.1"],
    ["http://127.1.2.3/", "127.1.2.3"],
    ["http://2130706433/", "127.0.0.1"],
    ["http://[::1]:9/", "::1"],
    ["http://10.0.0.5/", "10.0.0.5"],
    ["http://172.16.0.1/", "172.16.0.1"],
    ["http://172.31.255.254/", "172.31.255.254"],
    ["http://192.168.1.1/", "192.168.1.1"],
    ["http://169.254.169.254/latest/meta-data/", "169.254.169.254"],
    ["http://[fc00::1]/", "fc00::1"],
    ["http://[fd12:3456::1]/", "fd12:3456::1"],
    ["http://[::ffff:127.0.0.1]/", "::ffff:7f00:1"],
  ])("blocks %s", async (url, address) => {
    const r = await get(guard(), url);
    expect(r.state).toBe("failed");
    expect(r.error).toBe(`blocked: ${address} is a private, loopback or link-local address (HUB_RUN_ALLOW lets it through)`);
    expect(r.steps[0].res).toBeUndefined();
  });

  it("blocks a host name resolving to 127.0.0.1, checked after DNS resolution", async () => {
    const r = await get(guard({ resolve: dnsOf({ "evil.test": "127.0.0.1" }) }), `http://evil.test:${mock.port}/ok`);
    expect(r.error).toBe("blocked: evil.test → 127.0.0.1 is a private, loopback or link-local address (HUB_RUN_ALLOW lets it through)");
    expect(mock.got).toHaveLength(0);
  });

  it("blocks localhost through the system resolver", async () => {
    const r = await get(guard(), `http://localhost:${mock.port}/ok`);
    expect(r.error).toMatch(/^blocked: localhost → (127\.0\.0\.1|::1) is a private, loopback or link-local address/);
    expect(mock.got).toHaveLength(0);
  });

  it("checks every redirect: a redirect to 169.254.169.254 is blocked", async () => {
    const r = await get(guard({ allow: "127.0.0.1/32" }), `${mock.origin}/to-metadata`);
    expect(r.error).toBe("blocked: 169.254.169.254 is a private, loopback or link-local address (HUB_RUN_ALLOW lets it through)");
    expect(mock.got.at(-1)?.url).toBe("/to-metadata");
  });

  it("checks every redirect after DNS resolution: a redirect to a name resolving to a private address is blocked", async () => {
    const before = mock.got.length;
    const r = await get(guard({ allow: "127.0.0.1/32", resolve: dnsOf({ "evil.test": "127.0.0.2" }) }), `${mock.origin}/to-name`);
    expect(r.error).toBe("blocked: evil.test → 127.0.0.2 is a private, loopback or link-local address (HUB_RUN_ALLOW lets it through)");
    expect(mock.got.slice(before).map((g) => g.url)).toEqual(["/to-name"]);
  });

  it("follows an allowed redirect", async () => {
    const r = await get(guard({ allow: "127.0.0.1/32" }), `${mock.origin}/to-ok`);
    expect(r.state).toBe("ok");
    expect(r.steps[0].res).toMatchObject({ status: 200, url: `${mock.origin}/ok` });
  });
});

describe("US-H1.5/AC5 HUB_RUN_ALLOW and HUB_RUN_DENY_PUBLIC", () => {
  it("allows an address in a CIDR of HUB_RUN_ALLOW", async () => {
    const r = await get(guard({ allow: "10.0.0.0/8, 127.0.0.0/30" }), `${mock.origin}/ok`);
    expect(r.state).toBe("ok");
    expect(r.steps[0].res?.status).toBe(200);
  });

  it("allows a host name of HUB_RUN_ALLOW, whatever it resolves to; another name to the same address stays blocked", async () => {
    const net = guard({ allow: "api.internal", resolve: dnsOf({ "api.internal": "127.0.0.1", "other.internal": "127.0.0.1" }) });
    const ok = await get(net, `http://api.internal:${mock.port}/ok`);
    expect(ok.state).toBe("ok");
    expect(ok.steps[0].res?.status).toBe(200);
    const no = await get(net, `http://other.internal:${mock.port}/ok`);
    expect(no.error).toMatch(/^blocked: other\.internal → 127\.0\.0\.1/);
  });

  it("allows public addresses by default", () => {
    const open = guard();
    expect(open.why("example.com", "93.184.216.34")).toBe("");
    expect(open.why("example.com", "2606:2800:220:1:248:1893:25c8:1946")).toBe("");
    expect(open.why("x.test", "172.32.0.1")).toBe(""); // just outside 172.16/12
  });

  it("with HUB_RUN_DENY_PUBLIC=true, only what HUB_RUN_ALLOW lists goes out", async () => {
    const closed = guard({ denyPublic: true, allow: "api.example.com, 198.51.100.0/24", resolve: dnsOf({ "public.test": "203.0.113.10" }) });
    expect(closed.why("example.com", "93.184.216.34")).toBe("blocked: example.com → 93.184.216.34 is not in HUB_RUN_ALLOW (HUB_RUN_DENY_PUBLIC=true)");
    expect(closed.why("api.example.com", "93.184.216.34")).toBe("");
    expect(closed.why("x.test", "198.51.100.7")).toBe("");
    expect(closed.why("x.test", "10.0.0.1")).toMatch(/private/);
    const r = await get(closed, "http://public.test/");
    expect(r.error).toBe("blocked: public.test → 203.0.113.10 is not in HUB_RUN_ALLOW (HUB_RUN_DENY_PUBLIC=true)");
  });

  it("rejects an entry that is neither a CIDR nor a host name", () => {
    expect(() => new NetGuard({ allow: "10.0.0.0/33" })).toThrow("HUB_RUN_ALLOW: “10.0.0.0/33” is not a valid CIDR");
    expect(() => new NetGuard({ allow: "http://x" })).toThrow(/HUB_RUN_ALLOW: “http:\/\/x” is neither a CIDR nor a host name/);
  });
});
