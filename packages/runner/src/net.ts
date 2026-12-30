// The runner's way out (US-H1.5/AC4, AC5). Each address a request connects to is checked against the private ranges
// and HUB_RUN_ALLOW: an IP written in the URL before connecting, a host name in the connection's own DNS lookup — so
// the address checked is the address used, and a name can't resolve to a public address when checked and a private one
// when connected (DNS rebinding). send.ts checks every redirect the same way.
import { promises as dns, type LookupAddress, type LookupOptions } from "node:dns";
import { BlockList, isIP } from "node:net";
import { Agent } from "undici";

/** Never reached unless HUB_RUN_ALLOW lists them: loopback, private (RFC 1918, fc00::/7), link-local (the cloud
 *  metadata address 169.254.169.254 is in it), "this host" (0.0.0.0/8, ::) and carrier-grade NAT. IPv4-mapped IPv6
 *  addresses (::ffff:127.0.0.1) are checked as the IPv4 address they hold. */
export const PRIVATE_RANGES: readonly string[] = [
  "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12", "192.168.0.0/16",
  "::/128", "::1/128", "fc00::/7", "fe80::/10",
];

const PRIVATE = new BlockList();
for (const r of PRIVATE_RANGES) {
  const [a, b] = r.split("/");
  PRIVATE.addSubnet(a, Number(b), isIP(a) === 6 ? "ipv6" : "ipv4");
}

/** A host name's addresses (default: the system resolver, as a connection would get them). */
export type Resolver = (host: string) => Promise<{ address: string; family: number }[]>;

export interface NetPolicy {
  /** HUB_RUN_ALLOW: CIDRs (10.0.0.0/8, an IP alone) and host names, comma-separated */
  allow?: string;
  /** HUB_RUN_DENY_PUBLIC=true: what HUB_RUN_ALLOW lists is the only way out */
  denyPublic?: boolean;
  resolve?: Resolver;
}

/** A request the guard stopped; its message says which address and why. */
export class BlockedError extends Error {
  override name = "BlockedError";
}

const bare = (host: string) => host.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
const systemResolve: Resolver = (host) => dns.lookup(host, { all: true, verbatim: true });

export class NetGuard {
  private readonly hosts = new Set<string>();
  private readonly cidrs = new BlockList();
  private readonly denyPublic: boolean;
  private readonly resolve: Resolver;
  private readonly agents: { safe?: Agent; insecure?: Agent } = {};

  constructor(policy: NetPolicy = {}) {
    for (const raw of (policy.allow ?? "").split(",")) {
      const entry = raw.trim().toLowerCase();
      if (!entry) continue;
      const [addr, bits, more] = entry.split("/");
      const ip = bare(addr), fam = isIP(ip);
      if (fam) {
        const max = fam === 4 ? 32 : 128, n = bits === undefined ? max : Number(bits);
        if (more !== undefined || (bits !== undefined && !/^\d+$/.test(bits)) || n > max) throw new Error(`HUB_RUN_ALLOW: “${raw.trim()}” is not a valid CIDR`);
        this.cidrs.addSubnet(ip, n, fam === 4 ? "ipv4" : "ipv6");
      } else if (bits === undefined && /^[a-z0-9_.-]+$/.test(ip)) this.hosts.add(ip);
      else throw new Error(`HUB_RUN_ALLOW: “${raw.trim()}” is neither a CIDR nor a host name`);
    }
    this.denyPublic = !!policy.denyPublic;
    this.resolve = policy.resolve ?? systemResolve;
  }

  /** Why `host`, at `address`, may not be reached; "" when it may. */
  why(host: string, address: string): string {
    const h = bare(host), a = bare(address), fam = isIP(a);
    if (!fam) return `blocked: ${a} is not an IP address`;
    if (this.hosts.has(h)) return "";
    const type = fam === 6 ? "ipv6" : "ipv4";
    if (this.cidrs.check(a, type)) return "";
    const label = h === a ? a : `${h} → ${a}`;
    if (PRIVATE.check(a, type)) return `blocked: ${label} is a private, loopback or link-local address (HUB_RUN_ALLOW lets it through)`;
    if (this.denyPublic) return `blocked: ${label} is not in HUB_RUN_ALLOW (HUB_RUN_DENY_PUBLIC=true)`;
    return "";
  }

  /** A URL whose host is an IP address, checked before connecting: no DNS lookup happens for it. */
  checkUrl(url: URL): void {
    const h = bare(url.hostname);
    if (!isIP(h)) return;
    const w = this.why(h, h);
    if (w) throw new BlockedError(w);
  }

  /** The addresses a connection to `host` may use: each one checked; none left → BlockedError. */
  async addresses(host: string, family = 0): Promise<LookupAddress[]> {
    const found = (await this.resolve(host)).filter((x) => !family || x.family === family);
    if (!found.length) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: "ENOTFOUND" });
    const why = found.map((x) => this.why(host, x.address));
    const ok = found.filter((_, i) => !why[i]);
    if (!ok.length) throw new BlockedError(why[0]);
    return ok;
  }

  /** net.connect's lookup: what the connection resolves goes through addresses(). */
  readonly lookup = (hostname: string, options: LookupOptions, cb: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void): void => {
    const family = options.family === "IPv4" ? 4 : options.family === "IPv6" ? 6 : options.family ?? 0;
    void this.addresses(hostname, family).then(
      (ok) => (options.all ? cb(null, ok) : cb(null, ok[0].address, ok[0].family)),
      (e: NodeJS.ErrnoException) => cb(e, ""),
    );
  };

  /** The undici dispatcher requests go through (insecure: TLS certificates not checked, the request's own setting). */
  dispatcher(insecure = false): Agent {
    const k = insecure ? "insecure" : "safe";
    return (this.agents[k] ??= new Agent({ connect: { lookup: this.lookup, ...(insecure ? { rejectUnauthorized: false } : {}) } }));
  }

  async close(): Promise<void> {
    await Promise.all(Object.values(this.agents).map((a) => a?.close()));
  }
}
