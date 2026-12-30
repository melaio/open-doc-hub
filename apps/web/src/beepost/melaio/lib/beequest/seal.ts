// A flow file locked with a password: AES-256-GCM, the key made from the password with PBKDF2 (SHA-256) —
// all in Web Crypto. Nothing but the ciphertext and what's needed to open it goes in (not even the name).

export const SEALED = "beepost.flow.sealed";
/** sealed flows saved before the rename (Beegirl, then Beequest), still opened as they are */
export const SEALED_WAS = ["beegirl.flow.sealed", "beequest.flow.sealed"] as const;
export interface Sealed { format: typeof SEALED | (typeof SEALED_WAS)[number]; version: 1; kdf: "PBKDF2-SHA-256"; iter: number; salt: string; iv: string; data: string }

const ITER = 310_000;
const b64 = (b: Uint8Array) => { let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s); };
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function keyOf(pass: string, salt: Uint8Array<ArrayBuffer>, iter: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pass), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: iter }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function seal(text: string, pass: string): Promise<Sealed> {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyOf(pass, salt, ITER), new TextEncoder().encode(text));
  return { format: SEALED, version: 1, kdf: "PBKDF2-SHA-256", iter: ITER, salt: b64(salt), iv: b64(iv), data: b64(new Uint8Array(ct)) };
}

export async function unseal(s: Sealed, pass: string): Promise<string> {
  if (s.version !== 1 || s.kdf !== "PBKDF2-SHA-256") throw new Error("this encrypted flow is from a newer Melaio");
  try {
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(s.iv) }, await keyOf(pass, unb64(s.salt), s.iter), unb64(s.data));
    return new TextDecoder().decode(pt);
  } catch { throw new Error("wrong password (or the file was changed)"); }
}

export const isSealed = (j: unknown): j is Sealed =>
  !!j && typeof j === "object" && ((j as Sealed).format === SEALED || (SEALED_WAS as readonly unknown[]).includes((j as Sealed).format)) && typeof (j as Sealed).data === "string";
