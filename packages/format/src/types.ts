// The parts of melaio-one/frontend/src/lib/types.ts the notebook format needs (US-H1.1).

export type BeeKind = "request" | "flow" | "env" | "folder" | "collection";
/** A saved request, flow, environment or folder. data: its content (model.ts), kept as is. */
export interface BeeItem { id: string; kind: BeeKind; name: string; parent?: string; /** its place among its siblings (unset = as created) */ pos?: number; data?: unknown; updatedAt?: string }
export interface BeeHeader { name: string; value: string }
/** A response as a run gives it: the fields a response case written into a doc reads (Melaio's has more). */
export interface BeeResponse { status: number; statusText?: string; headers: BeeHeader[]; body: string; base64?: boolean; size: number; timeMs: number }
