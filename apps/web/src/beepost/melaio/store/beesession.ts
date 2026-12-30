// Hub stand-in for Melaio's WebSocket / SSE sessions (melaio-one/frontend/src/store/beesession.ts): the hub opens none.
import { create } from "zustand";

export interface Session { sid: string; kind: "ws" | "sse"; url: string }

export const useSessions = create<{ byItem: Record<string, Session | undefined> }>(() => ({ byItem: {} }));
