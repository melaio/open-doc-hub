// Hub stand-in for the one type lib/types.ts takes from Melaio's spec types (melaio-one/frontend/src/lib/spec-types.ts).
/** A workflow the AI proposed: the files it would write. Beepost never reads it; it only keeps types.ts whole. */
export interface WorkflowProposal { id: string; why?: string; files: unknown[]; runs?: string[] }
