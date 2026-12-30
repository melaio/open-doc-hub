// Hub stand-in for Melaio's IPC (melaio-one/frontend/src/lib/ipc.ts): only the calls Beepost's screens make. The
// hub has no desktop: saving a file is a download, gRPC, local files, cookies, history and versions aren't here, and
// a send goes through the sender SCR-BEEPOST-TOOL sets (setSender), never straight from the browser.
import type { BeeCookie, BeeCookieEdit, BeeGRPCDiscovery, BeeHistoryEntry, BeeResponse, BeeSendReq, BeeVersion, LooseFile } from "./types";

export const errMsg = (e: unknown): string =>
  e instanceof Error ? e.message : e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : String(e);
export const errRaw = errMsg;
export const isCancelled = (e: unknown): boolean => e instanceof Error && (e.name === "CancelError" || e.name === "AbortError");

const notHere = (what: string): never => {
  throw new Error(`${what} isn't available on the hub: use Melaio for it`);
};

export type Sender = (req: BeeSendReq, signal?: AbortSignal) => Promise<BeeResponse>;
let sender: Sender | undefined;
/** How a send leaves the hub's web UI (set by SCR-BEEPOST-TOOL). */
export const setSender = (fn: Sender | undefined): void => {
  sender = fn;
};

/** A text saved as a file: the browser downloads it under that name. */
function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name.split(/[\\/]/).pop() || "download.txt";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface Api {
  beeSend(req: BeeSendReq, signal?: AbortSignal): Promise<BeeResponse>;
  beeGRPCDiscover(req: BeeSendReq, service: string, signal?: AbortSignal): Promise<BeeGRPCDiscovery>;
  beeHistory(limit: number): Promise<BeeHistoryEntry[]>;
  beeVersions(itemId: string): Promise<BeeVersion[]>;
  beeForgetTokens(): Promise<void>;
  beeCookies(jar: string): Promise<BeeCookie[]>;
  beeEditCookies(jar: string, e: BeeCookieEdit): Promise<BeeCookie[]>;
  copyText(text: string): Promise<boolean>;
  pickTextFiles(): Promise<string[]>;
  readLooseFile(path: string): Promise<LooseFile>;
  saveTextFileAs(name: string, dir: string): Promise<string>;
  writeLooseFile(path: string, text: string, encoding: string, baseMtime: number, force: boolean): Promise<LooseFile>;
}

export const api: Api = {
  beeSend: async (req, signal) => (sender ? sender(req, signal) : notHere("Sending from the browser")),
  beeGRPCDiscover: async () => notHere("gRPC"),
  beeHistory: async () => [],
  beeVersions: async () => [],
  beeForgetTokens: async () => undefined,
  beeCookies: async () => [],
  beeEditCookies: async () => [],
  copyText: async (text) => {
    await navigator.clipboard.writeText(text);
    return true;
  },
  pickTextFiles: async () => notHere("Opening a local file"),
  readLooseFile: async () => notHere("Reading a local file"),
  // Saving a file: the name now, the text when writeLooseFile comes, then downloaded.
  saveTextFileAs: async (name) => name,
  writeLooseFile: async (path, text) => {
    download(path, text);
    const name = path.split(/[\\/]/).pop() || path;
    return { path, name, text, size: text.length, mtime: Date.now(), eol: "\n", encoding: "utf-8" };
  },
};
