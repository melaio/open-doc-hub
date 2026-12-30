// TOTP codes (RFC 6238) for a flow's TOTP step: the digits an authenticator app
// shows, from its secret (base32, or the otpauth:// link a QR code holds).
export type TotpAlg = "SHA-1" | "SHA-256" | "SHA-512";
export interface TotpOpts { digits?: number; period?: number; algorithm?: TotpAlg }

/** Base32 (RFC 4648; any case, spaces, dashes and padding ignored) as bytes. */
export function base32(s: string) {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const out: number[] = [];
  let bits = 0, val = 0;
  // Spaces, dashes, padding and the invisible characters a copy from a page carries.
  for (const c of s.toUpperCase().replace(/[\s=_\u00AD\u200B-\u200D\u2060\uFEFF-]/g, "")) {
    const i = A.indexOf(c);
    if (i < 0) throw new Error(`the secret isn't base32 (“${c}”)`);
    val = ((val << 5) | i) & 0xffff; bits += 5;
    if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; }
  }
  return new Uint8Array(out);
}

/** An otpauth://totp/… link as its secret and settings; a plain secret passes through. */
export function parseOtpauth(s: string): { secret: string } & TotpOpts {
  const t = s.trim();
  if (!/^otpauth:\/\//i.test(t)) return { secret: t };
  const q = new URL(t).searchParams;
  const alg = q.get("algorithm")?.toUpperCase().replace(/^SHA-?/, "SHA-") as TotpAlg | undefined;
  return { secret: q.get("secret") ?? "", digits: Number(q.get("digits")) || undefined, period: Number(q.get("period")) || undefined, algorithm: alg };
}

/** The code for `now`, and the seconds it has left. */
export async function totp(secret: string, o: TotpOpts = {}, now = Date.now()): Promise<{ code: string; left: number }> {
  const digits = o.digits ?? 6, period = o.period ?? 30;
  const key = base32(secret);
  if (!key.length) throw new Error("the secret is empty");
  const counter = Math.floor(now / 1000 / period);
  const msg = new DataView(new ArrayBuffer(8));
  msg.setUint32(0, Math.floor(counter / 2 ** 32)); msg.setUint32(4, counter >>> 0);
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: o.algorithm ?? "SHA-1" }, false, ["sign"]);
  const h = new Uint8Array(await crypto.subtle.sign("HMAC", k, msg.buffer));
  const off = h[h.length - 1] & 15;
  const bin = ((h[off] & 127) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return { code: String(bin % 10 ** digits).padStart(digits, "0"), left: period - (Math.floor(now / 1000) % period) };
}
