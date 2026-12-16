import { initBidState, isBiddingComplete, submitBid, type BidState } from "./phase/bidding";
import { getSuitCountPromptSuit, type SuitCountSettings } from "./prompts";
import {
  advanceToNextTrick, applyPlay, buildHistorySnapshot, initGameState, isTrickScored,
  resetTrick, resolveTrick, type GameState,
} from "./state";
import type { PlayT, Seat, Suit, TrumpConfig } from "./types";

export type Deal = {
  seed: number;
  aiMode: "random" | "bidding";
  trump: TrumpConfig;
  game: GameState;
  bidState: BidState | null;
};

type Phase =
  | { type: "bidding" | "playing" | "resolving" | "paused" | "complete" }
  | { type: "count"; suit: Suit };

export type Session = Deal & { phase: Phase };

export function openingSeat(game: GameState): Seat {
  return game.trickHistory[0]?.[0].seat ?? game.trick[0]?.seat ?? game.leader;
}

export function startDeal(seed: number, opening: Seat, aiMode: Deal["aiMode"], trump: TrumpConfig): Session {
  const bidState = aiMode === "bidding" ? initBidState(opening) : null;
  return {
    seed, aiMode, trump, bidState,
    game: initGameState(seed, opening),
    phase: { type: bidState ? "bidding" : "playing" },
  };
}

// A shared table can be captured on either side of the fourth-card timer.
export function restoreDeal(deal: Deal): Session {
  const game = deal.game.trick.length === 4 && !isTrickScored(deal.game)
    ? resolveTrick(deal.game, deal.trump)
    : deal.game;
  const type = game.handComplete ? "complete"
    : game.trick.length === 4 ? "paused"
    : deal.bidState && !isBiddingComplete(deal.bidState) ? "bidding"
    : "playing";
  return { ...deal, game, phase: { type } };
}

export function replayDeal(deal: Deal, index: number, step: number): Deal {
  const snapshot = buildHistorySnapshot(deal.game.trickHistory, index, step, deal.seed, deal.trump);
  const { historySlice, awaitContinue: _paused, ...game } = snapshot;
  return { ...deal, game: { ...game, trickHistory: historySlice } };
}

export type SessionAction =
  | { type: "replace"; session: Session }
  | { type: "bid"; seat: Seat; bid: number; expected: BidState }
  | { type: "play"; play: PlayT; expected: GameState }
  | { type: "resolve"; expected: GameState; count: SuitCountSettings; pause: boolean }
  | { type: "advance" }
  | { type: "dismissCount" }
  | { type: "resetTrick" };

function advance(session: Session): Session {
  if (session.game.handComplete) return { ...session, phase: { type: "complete" } };
  return { ...session, game: advanceToNextTrick(session.game), phase: { type: "playing" } };
}

export function sessionReducer(session: Session, action: SessionAction): Session {
  const { phase, game, trump, bidState } = session;
  switch (action.type) {
    case "replace":
      return action.session;
    case "bid": {
      if (phase.type !== "bidding" || !bidState || bidState !== action.expected) return session;
      const next = submitBid(bidState, action.seat, action.bid);
      if (next === bidState) return session;
      return { ...session, bidState: next, phase: { type: isBiddingComplete(next) ? "playing" : "bidding" } };
    }
    case "play": {
      if (phase.type !== "playing" || game !== action.expected) return session;
      const next = applyPlay(game, action.play, trump);
      if (next === game) return session;
      return { ...session, game: next, phase: { type: next.trick.length === 4 ? "resolving" : "playing" } };
    }
    case "resolve": {
      if (phase.type !== "resolving" || game !== action.expected) return session;
      const suit = getSuitCountPromptSuit({
        context: { trick: game.trick, trickHistory: game.trickHistory, selfSeat: "Me" },
        settings: action.count,
      });
      const scored = { ...session, game: resolveTrick(game, trump) };
      if (suit) return { ...scored, phase: { type: "count", suit } };
      if (action.pause && !scored.game.handComplete) return { ...scored, phase: { type: "paused" } };
      return advance(scored);
    }
    case "advance":
      return phase.type === "paused" ? advance(session) : session;
    case "dismissCount":
      return phase.type === "count" ? advance(session) : session;
    case "resetTrick":
      if (!game.trick.length) return session;
      return { ...session, game: resetTrick(game, trump), phase: { type: "playing" } };
  }
}
