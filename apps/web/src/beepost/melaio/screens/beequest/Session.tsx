// Hub stand-in for Melaio's WebSocket / SSE session panel (melaio-one/frontend/src/screens/beequest/Session.tsx):
// a live session needs the desktop, so neither the Connect button nor the panel shows on the hub.
import type { BeeItem } from "../../lib/types";
import type { ReqData } from "../../lib/beequest/model";

export function ConnectButton(_props: { item: BeeItem; kind: "ws" | "sse"; onConnect(): void }) {
  return null;
}

export function SessionPanel(_props: { item: BeeItem; r: ReqData }) {
  return null;
}
