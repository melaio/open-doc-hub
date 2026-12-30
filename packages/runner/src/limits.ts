// The runner's limits (US-H1.5/AC6, AC8; spec H1 NFR "Limits"): a run that goes over one stops with an error naming it.
export interface RunLimits {
  /** one request, and a request notebook's whole run (the server's HUB_RUN_TIMEOUT_MS) */
  requestMs: number;
  /** a flow notebook's whole run (HUB_RUN_FLOW_TIMEOUT_MS) */
  flowMs: number;
  /** a response body, at most (HUB_RUN_MAX_BODY_BYTES) */
  bodyBytes: number;
  /** one script (Melaio's SCRIPT_TIMEOUT) */
  scriptMs: number;
  /** one script's isolate heap, in MB */
  scriptMemoryMb: number;
}

export const DEFAULT_LIMITS: Readonly<RunLimits> = {
  requestMs: 30_000,
  flowMs: 300_000,
  bodyBytes: 5 * 1024 * 1024,
  scriptMs: 5000,
  scriptMemoryMb: 64,
};

/** A limit the run went over; its message names the limit. */
export class LimitError extends Error {
  override name = "LimitError";
}

/** 300000 → "5 min", 30000 → "30 s", 1500 → "1.5 s", 200 → "200 ms". */
export const limitMs = (ms: number): string =>
  ms >= 60_000 && ms % 60_000 === 0 ? `${ms / 60_000} min` : ms >= 1000 ? `${Number((ms / 1000).toFixed(1))} s` : `${ms} ms`;

const MB = 1024 * 1024;
/** 5242880 → "5 MB", 2048 → "2 KB". */
export const limitBytes = (n: number): string =>
  n >= MB && n % MB === 0 ? `${n / MB} MB` : n >= 1024 && n % 1024 === 0 ? `${n / 1024} KB` : `${n} bytes`;

export const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Why a run's signal stopped it: a limit's message, else "Stopped". */
export const reasonOf = (signal: AbortSignal): string => (signal.reason instanceof LimitError ? signal.reason.message : "Stopped");
