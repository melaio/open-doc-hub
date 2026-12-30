// The Crypto / JWT step: an HMAC signature (webhooks, signed APIs), a hash, Base64, and JWTs — signed with a
// secret (HS256 / HS512) or read (header, payload, when it expires). WebCrypto, in the app; nothing leaves it.
import type { CryptoOp } from "./model";

export type Algo = "SHA-1" | "SHA-256" | "SHA-512";
export type Encoding = "hex" | "base64" | "base64url";

/** What the step can do: its label, the variable it keeps the result as by default, a hint. */
export const CRYPTO_OPS: { v: CryptoOp; label: string; base: string; hint: string }[] = [
  { v: "hmac", label: "HMAC signature", base: "signature", hint: "A webhook's or a signed API's signature of the text, with the key" },
  { v: "hash", label: "Hash", base: "hash", hint: "SHA-1 / SHA-256 / SHA-512 of the text" },
  { v: "base64", label: "Base64 encode", base: "encoded", hint: "The text as Base64 (or Base64 URL)" },
  { v: "unbase64", label: "Base64 decode", base: "decoded", hint: "Base64 or Base64 URL back to text" },
  { v: "jwtSign", label: "Sign a JWT", base: "jwt", hint: "HS256 / HS512 with a secret; the payload is JSON" },
  { v: "jwtDecode", label: "Read a JWT", base: "claims", hint: "Its header, payload and when it expires — its signature isn't checked" },
];

const te = new TextEncoder();
const bytes = (s: string) => new Uint8Array(te.encode(s));
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const b64 = (b: Uint8Array) => { let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s); };
const url = (s: string) => s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const encode = (b: Uint8Array, e: Encoding = "hex") => (e === "hex" ? hex(b) : e === "base64" ? b64(b) : url(b64(b)));

/** Base64 or Base64 URL text as bytes (padded or not). */
export function unb64(s: string): Uint8Array {
  const t = s.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  let bin: string;
  try { bin = atob(t + "=".repeat((4 - (t.length % 4)) % 4)); } catch { throw new Error("that isn't Base64"); }
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export async function hmac(algo: Algo, key: string, data: string): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey("raw", bytes(key), { name: "HMAC", hash: algo }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, bytes(data)));
}
export const digest = async (algo: Algo, data: string) => new Uint8Array(await crypto.subtle.digest(algo, bytes(data)));

const part = (v: unknown) => url(b64(bytes(JSON.stringify(v))));

/** A JWT signed with the secret: HS256 (SHA-256) or HS512 (SHA-512); iat is set, and exp when expSec is given. */
export async function jwtSign(payload: unknown, key: string, algo: Algo = "SHA-256", expSec?: number): Promise<string> {
  if (algo === "SHA-1") throw new Error("a JWT is signed with SHA-256 (HS256) or SHA-512 (HS512)");
  const now = Math.floor(Date.now() / 1000);
  const claims = payload && typeof payload === "object" && !Array.isArray(payload) ? { iat: now, ...payload, ...(expSec ? { exp: now + expSec } : {}) } : payload;
  const data = part({ alg: algo === "SHA-512" ? "HS512" : "HS256", typ: "JWT" }) + "." + part(claims);
  return data + "." + encode(await hmac(algo, key, data), "base64url");
}

/** A JWT read — its signature isn't checked: header, payload, and (with exp) when it expires and the seconds left. */
export function jwtDecode(token: string) {
  const parts = token.trim().replace(/^Bearer\s+/i, "").split(".");
  if (parts.length < 2) throw new Error("that isn't a JWT — no dots in it");
  const read = (s: string, what: string): unknown => {
    try { return JSON.parse(new TextDecoder().decode(unb64(s))) as unknown; } catch { throw new Error(`its ${what} isn't Base64 JSON`); }
  };
  const header = read(parts[0], "header"), payload = read(parts[1], "payload");
  const exp = payload && typeof payload === "object" ? (payload as { exp?: unknown }).exp : undefined;
  if (typeof exp !== "number") return { header, payload };
  const left = exp - Math.floor(Date.now() / 1000);
  return { header, payload, expiresAt: new Date(exp * 1000).toISOString(), expiresIn: left, expired: left <= 0 };
}

export interface CryptoCfg { op: CryptoOp; data: string; key: string; algo?: Algo; encoding?: Encoding; expSec?: number }

/** What the step makes: text (a signature, a hash, Base64, a JWT) or a JWT's parts. */
export async function runCrypto(c: CryptoCfg): Promise<unknown> {
  const algo = c.algo ?? "SHA-256";
  switch (c.op) {
    case "hmac": return encode(await hmac(algo, c.key, c.data), c.encoding);
    case "hash": return encode(await digest(algo, c.data), c.encoding);
    case "base64": return c.encoding === "base64url" ? url(b64(bytes(c.data))) : b64(bytes(c.data));
    case "unbase64": return new TextDecoder().decode(unb64(c.data));
    case "jwtSign": {
      let p: unknown;
      try { p = JSON.parse(c.data); } catch { throw new Error("the payload isn't JSON"); }
      return jwtSign(p, c.key, algo, c.expSec);
    }
    case "jwtDecode": return jwtDecode(c.data);
  }
  throw new Error(`unknown operation “${String(c.op)}”`);
}

// ---- The Decoder tab (US-P35.3.1): steps applied one after another with bytes passed between them, so Base64 → gzip
// → JWT reads in one chain. Nothing here is kept: the tab holds its chain and recent uses in memory only.

export type CodecOp = "url" | "html" | "base64" | "base64url" | "hex" | "gzip" | "deflate" | "jwt";
export type CodecDir = "decode" | "encode";
export interface CodecStep { op: CodecOp; dir: CodecDir }

/** The Decoder's steps: label, whether it encodes too (a JWT can't be made without its secret), a hint. */
export const CODEC_OPS: { v: CodecOp; label: string; encodes: boolean; hint: string }[] = [
  { v: "url", label: "URL", encodes: true, hint: "%XX escapes; encoding keeps A-Z a-z 0-9 - _ . ~ only" },
  { v: "html", label: "HTML entity", encodes: true, hint: "&amp; &lt; &gt; &quot; &#39; &#x27; — an unknown name is left as it is" },
  { v: "base64", label: "Base64", encodes: true, hint: "Decoding takes Base64 URL too, padded or not" },
  { v: "base64url", label: "Base64URL", encodes: true, hint: "- and _ instead of + and /, no padding" },
  { v: "hex", label: "Hex", encodes: true, hint: "Two digits a byte; spaces, colons, 0x and \\x are skipped" },
  { v: "gzip", label: "Gzip", encodes: true, hint: "Compress or decompress gzip" },
  { v: "deflate", label: "Deflate", encodes: true, hint: "zlib deflate; decoding takes raw deflate too" },
  { v: "jwt", label: "JWT", encodes: false, hint: "Its header, payload and when it expires — its signature isn't checked" },
];

const utf8 = new TextDecoder("utf-8", { fatal: true });
/** Bytes as text when they are UTF-8, else undefined (binary). */
export function textOf(b: Uint8Array): string | undefined { try { return utf8.decode(b); } catch { return undefined; } }
/** What a step's bytes show as: their text, or — binary — hex, two digits a byte. */
export function shown(b: Uint8Array): { text: string; binary: boolean } {
  const t = textOf(b);
  return t === undefined ? { text: hex(b).replace(/(..)(?!$)/g, "$1 "), binary: true } : { text: t, binary: false };
}
const textIn = (b: Uint8Array, what: string) => {
  const t = textOf(b);
  if (t === undefined) throw new Error(`${what} reads text, and this is binary — decompress it (gzip, deflate) or turn it into Base64 or hex first`);
  return t;
};

const UNRESERVED = /^[A-Za-z0-9\-_.~]$/;
function urlEncode(b: Uint8Array): string {
  let s = "";
  for (const x of b) { const c = String.fromCharCode(x); s += UNRESERVED.test(c) ? c : "%" + x.toString(16).toUpperCase().padStart(2, "0"); }
  return s;
}
/** %XX escapes back to bytes (they may not be text: %1F%8B is gzip); everything else stays as its UTF-8. */
function urlDecode(s: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < s.length;) {
    const at = s.indexOf("%", i);
    for (const x of te.encode(s.slice(i, at < 0 ? s.length : at))) out.push(x);
    if (at < 0) break;
    const h = s.slice(at + 1, at + 3);
    if (!/^[0-9a-f]{2}$/i.test(h)) throw new Error(`“${s.slice(at, at + 3)}” at character ${at + 1} isn't a %XX escape`);
    out.push(parseInt(h, 16));
    i = at + 3;
  }
  return Uint8Array.from(out);
}

const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };
const ESCAPE: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const htmlEncode = (s: string) => s.replace(/[&<>"']/g, (c) => ESCAPE[c]);
const htmlDecode = (s: string) => s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (m, e: string) => {
  if (e[0] !== "#") return ENTITY[e.toLowerCase()] ?? m;
  const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
});

function unhex(s: string): Uint8Array {
  const t = s.replace(/0x|\\x|[\s:,]/gi, "");
  if (!/^[0-9a-f]*$/i.test(t)) throw new Error("that isn't hex — only 0-9 and a-f, two digits a byte");
  if (t.length % 2) throw new Error(`that hex has an odd number of digits (${t.length}) — two make a byte`);
  const out = new Uint8Array(t.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(t.slice(i * 2, i * 2 + 2), 16);
  return out;
}

async function pipe(b: Uint8Array, t: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  return new Uint8Array(await new Response(new Blob([new Uint8Array(b)]).stream().pipeThrough(t)).arrayBuffer());
}
/** Decompressed with the first format that reads it (the streams fail with no message of their own). */
async function inflate(b: Uint8Array, formats: CompressionFormat[], what: string): Promise<Uint8Array> {
  for (const f of formats) { try { return await pipe(b, new DecompressionStream(f)); } catch { /* the next format */ } }
  throw new Error(`that isn't ${what} data, or it's cut short`);
}

/** One Decoder step on the bytes before it. */
export async function codecStep(b: Uint8Array, s: CodecStep): Promise<Uint8Array> {
  const enc = s.dir === "encode";
  switch (s.op) {
    case "url": return enc ? bytes(urlEncode(b)) : urlDecode(textIn(b, "URL decoding"));
    case "html": return bytes(enc ? htmlEncode(textIn(b, "HTML encoding")) : htmlDecode(textIn(b, "HTML decoding")));
    case "base64": case "base64url": return enc ? bytes(encode(b, s.op)) : unb64(textIn(b, "Base64 decoding"));
    case "hex": return enc ? bytes(hex(b)) : unhex(textIn(b, "Hex decoding"));
    case "gzip": return enc ? pipe(b, new CompressionStream("gzip")) : inflate(b, ["gzip"], "gzip");
    case "deflate": return enc ? pipe(b, new CompressionStream("deflate")) : inflate(b, ["deflate", "deflate-raw"], "deflate");
    case "jwt":
      if (enc) throw new Error("a JWT can't be made without its secret — sign one with a flow's Crypto / JWT step");
      return bytes(JSON.stringify(jwtDecode(textIn(b, "Reading a JWT")), null, 2));
  }
  throw new Error(`unknown step “${String(s.op)}”`);
}

/** A step's result: its bytes, or why it failed. */
export interface StepOut { bytes?: Uint8Array; error?: string }
/** The input through every step in turn; it stops at the first that fails (the ones after it don't run). */
export async function runChain(input: string, steps: CodecStep[]): Promise<StepOut[]> {
  let cur: Uint8Array = bytes(input);
  const out: StepOut[] = [];
  for (const s of steps) {
    try { cur = await codecStep(cur, s); out.push({ bytes: cur }); } catch (e) { out.push({ error: e instanceof Error ? e.message : String(e) }); break; }
  }
  return out;
}

/** The chain backwards, each decode an encode and back — undefined when a step can't be undone (a JWT). */
export function reverseChain(steps: CodecStep[]): CodecStep[] | undefined {
  if (steps.some((s) => !CODEC_OPS.find((o) => o.v === s.op)?.encodes)) return undefined;
  return [...steps].reverse().map((s) => ({ op: s.op, dir: s.dir === "decode" ? "encode" : "decode" }));
}

/** How many uses the Decoder keeps in a session (AC4). */
export const DECODER_KEEP = 50;
export interface DecoderUse { at: number; input: string; steps: CodecStep[] }
/** A use on top of the list: the same input and steps move up instead of showing twice; DECODER_KEEP at most. */
export function rememberUse(list: DecoderUse[], u: DecoderUse): DecoderUse[] {
  const same = (x: DecoderUse) => x.input === u.input && JSON.stringify(x.steps) === JSON.stringify(u.steps);
  return [u, ...list.filter((x) => !same(x))].slice(0, DECODER_KEEP);
}
