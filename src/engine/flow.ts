import type { Session } from "./session";

export type PlayGate = {
  phase: Session["phase"]["type"];
  blocked: boolean;
  isViewingHistory: boolean;
  trickLength: number;
};

export function canPlayCard(gate: PlayGate): boolean {
  return gate.phase === "playing" && !gate.blocked && !gate.isViewingHistory && gate.trickLength < 4;
}

export function canAdvanceTrick(gate: PlayGate): boolean {
  return gate.phase === "paused" && !gate.blocked && !gate.isViewingHistory;
}
