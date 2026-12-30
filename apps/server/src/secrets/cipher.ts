// AES-256-GCM under HUB_SECRET_KEY (US-H1.4/AC1, AC6). Each value gets its own random 96-bit nonce and is stored as
// base64(nonce | ciphertext | tag), next to the id of the key that sealed it, so the key can be rotated later.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const HELP = "it must be 32 random bytes written as 64 hex characters or as base64 (e.g. `openssl rand -base64 32`)";

/** The 32-byte key HUB_SECRET_KEY holds; the hub refuses to start without a valid one (spec H1 NFR "Config"). */
export function parseSecretKey(text: string | undefined): Buffer {
  const s = text?.trim() ?? "";
  if (!s) throw new Error(`HUB_SECRET_KEY is not set: the hub doesn't start without it; ${HELP}`);
  if (/^[0-9a-fA-F]{64}$/.test(s)) return Buffer.from(s, "hex");
  if (/^[A-Za-z0-9+/_-]{43}=?$/.test(s)) {
    const key = Buffer.from(s, "base64");
    if (key.length === 32) return key;
  }
  throw new Error(`HUB_SECRET_KEY is not a valid key: ${HELP}`);
}

/** US-H3.7: HUB_SECRET_KEY_PREVIOUS, the key being rotated out, checked as HUB_SECRET_KEY is. */
export function previousCipherOf(text: string): SecretCipher {
  try {
    return SecretCipher.fromText(text);
  } catch (e) {
    throw new Error((e instanceof Error ? e.message : String(e)).replace(/HUB_SECRET_KEY/g, "HUB_SECRET_KEY_PREVIOUS"));
  }
}

export class SecretCipher {
  /** Names the key without giving it away: the first 64 bits of a SHA-256 over it. */
  readonly keyId: string;

  constructor(private readonly key: Buffer) {
    if (key.length !== 32) throw new Error(`HUB_SECRET_KEY: ${HELP}`);
    this.keyId = createHash("sha256").update("beepost-hub secret key id\0").update(key).digest("hex").slice(0, 16);
  }

  static fromText(text: string | undefined): SecretCipher {
    return new SecretCipher(parseSecretKey(text));
  }

  /** `aad` binds the value to its place (notebook, profile, variable): a value copied to another row doesn't open. */
  seal(plain: string, aad: string): string {
    const nonce = randomBytes(NONCE_BYTES);
    const c = createCipheriv("aes-256-gcm", this.key, nonce, { authTagLength: TAG_BYTES });
    c.setAAD(Buffer.from(aad, "utf8"));
    const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
    return Buffer.concat([nonce, body, c.getAuthTag()]).toString("base64");
  }

  /** The plain value; undefined when it was sealed with another key or for another place, or was changed. */
  open(sealed: string, aad: string): string | undefined {
    const buf = Buffer.from(sealed, "base64");
    if (buf.length < NONCE_BYTES + TAG_BYTES) return undefined;
    try {
      const d = createDecipheriv("aes-256-gcm", this.key, buf.subarray(0, NONCE_BYTES), { authTagLength: TAG_BYTES });
      d.setAAD(Buffer.from(aad, "utf8"));
      d.setAuthTag(buf.subarray(buf.length - TAG_BYTES));
      return Buffer.concat([d.update(buf.subarray(NONCE_BYTES, buf.length - TAG_BYTES)), d.final()]).toString("utf8");
    } catch {
      return undefined;
    }
  }
}
