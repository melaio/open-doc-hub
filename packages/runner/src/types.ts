// What the runner sends and gives back: the parts of Melaio's BeeSendReq and BeeResponse (frontend/src/lib/types.ts)
// and run.ts's StepRun the hub uses.
import type { BeeHeader } from "@beepost-hub/format";

/** Digest, AWS SigV4 or OAuth2: signed by Melaio's core as it sends; the hub doesn't send these yet. */
export interface BeeSignAuth {
  type: "digest" | "awsv4" | "oauth2"; user?: string; pass?: string; accessKey?: string; secretKey?: string; sessionToken?: string; region?: string; service?: string;
  grant?: string; tokenUrl?: string; authUrl?: string; refreshUrl?: string; redirectUrl?: string; clientId?: string; clientSecret?: string; scopes?: string; audience?: string; clientAuth?: "body"; cache?: string;
}

/** A request as it goes out: {{variables}} filled in, params on the URL, auth and Content-Type headers added. */
export interface BeeSendReq {
  method: string; url: string; headers?: BeeHeader[]; body?: string; bodyBase64?: boolean;
  parts?: { name: string; value?: string; file?: string; type?: string }[];
  bodyFile?: string;
  stream?: { kind: "ws" | "sse"; send?: string[]; max?: number; waitMs?: number; until?: string };
  grpc?: { method: string; maxMessages?: number; protoFiles?: Record<string, string> };
  timeoutMs?: number; noRedirects?: boolean; insecure?: boolean;
  itemId?: string; name?: string;
  /** Values masked in the result (passwords, tokens); runNotebook drops this list from what it returns. */
  secrets?: string[];
  auth?: BeeSignAuth;
  jar?: string; noCookies?: boolean;
}

/** What came back. base64: the body isn't UTF-8 text. */
export interface RunResponse {
  status: number; statusText?: string; url?: string; headers: BeeHeader[];
  grpc?: { code: number; message?: string }; trailers?: BeeHeader[];
  body: string; base64?: boolean; size: number; timeMs: number; error?: string;
}

export type StepState = "running" | "ok" | "failed" | "skipped";
export interface TestResult { name: string; ok: boolean; error?: string }

/** A request run, or one step of a flow (Melaio's StepRun). */
export interface StepRun {
  id: string; name: string; state: StepState;
  req?: BeeSendReq; res?: RunResponse;
  tests: TestResult[]; logs: string[];
  error?: string; output?: unknown;
  /** {{names}} nothing defined — sent as typed */
  missing?: string[];
  ms?: number;
  /** a branch step: the way it took (a case id, or "else") and why */
  route?: string;
  why?: string;
  /** "Run only if" was false and it was passed over */
  through?: boolean;
  /** a Wait step running: when it ends (Date.now() ms) */
  until?: number;
  /** a Visualize step: its own text, filled in */
  view?: { text: string; markdown?: boolean; template?: string };
  /** the variables this step set or changed (env.<name> for the environment's) */
  setVars?: Record<string, unknown>;
  /** a step tried again: each try */
  chain?: StepRun[];
}

/** A notebook's run (API-RUN-START's answer): every step, secrets masked. */
export interface RunResult {
  kind: "request" | "flow";
  id: string;
  name: string;
  state: "ok" | "failed";
  error?: string;
  ms: number;
  steps: StepRun[];
}
