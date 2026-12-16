import { canPlayCard, type PlayGate } from "../flow";
import type { Seat } from "../types";

export type AiSettings = {
  enabled: boolean;
  playMe: boolean;
};

export type AiDecisionContext = PlayGate & {
  turn: Seat;
  leader: Seat;
};

export function shouldRunAi({ context, settings }: { context: AiDecisionContext; settings: AiSettings }): boolean {
  if (!settings.enabled || !canPlayCard(context)) return false;
  if (context.turn === "Me" && !settings.playMe) return false;
  return context.trickLength > 0 || context.turn === context.leader;
}
