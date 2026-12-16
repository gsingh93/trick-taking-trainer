import { useEffect, type Dispatch } from "react";
import { chooseCardToPlay } from "@/engine/ai/random";
import { chooseCardToPlayForBid } from "@/engine/ai/bidFocus";
import { estimateBid } from "@/engine/ai/bidHeuristic";
import { shouldRunAi } from "@/engine/ai/logic";
import { currentBidder } from "@/engine/phase/bidding";
import type { Session, SessionAction } from "@/engine/session";
import type { VoidGrid } from "@/engine/state";
import type { Seat } from "@/engine/types";
import type { Settings } from "./settings";

export function useGameTimers({
  session, dispatch, settings, debugAutoPlay, isViewingHistory, blocked, actualVoid, legalBySeat,
}: {
  session: Session;
  dispatch: Dispatch<SessionAction>;
  settings: Settings;
  debugAutoPlay: boolean;
  isViewingHistory: boolean;
  blocked: boolean;
  actualVoid: VoidGrid;
  legalBySeat: Record<Seat, Set<string>>;
}) {
  const { phase, game, bidState, trump, aiMode } = session;
  const { aiEnabled, aiPlayMe, aiDelayMs, suitCountPromptEnabled, suitCountPromptSuits,
    suitCountSkipSelfOffSuit, pauseBeforeNextTrick } = settings;
  const delay = debugAutoPlay ? 0 : aiDelayMs;

  useEffect(() => {
    if (isViewingHistory || phase.type !== "resolving") return;
    const timer = window.setTimeout(() => dispatch({
      type: "resolve",
      expected: game,
      pause: !debugAutoPlay && pauseBeforeNextTrick,
      count: {
        enabled: !debugAutoPlay && suitCountPromptEnabled,
        suits: suitCountPromptSuits,
        skipIfSelfOffSuit: suitCountSkipSelfOffSuit,
      },
    }), delay);
    return () => window.clearTimeout(timer);
  }, [game, phase, delay, dispatch, debugAutoPlay, isViewingHistory, pauseBeforeNextTrick,
    suitCountPromptEnabled, suitCountPromptSuits, suitCountSkipSelfOffSuit]);

  useEffect(() => {
    if (isViewingHistory || blocked) return;
    if (phase.type === "bidding" && bidState) {
      const seat = currentBidder(bidState);
      if (!seat || (seat === "Me" && !debugAutoPlay)) return;
      const timer = window.setTimeout(() => dispatch({
        type: "bid", expected: bidState, seat, bid: estimateBid(game.hands[seat], trump),
      }), delay);
      return () => window.clearTimeout(timer);
    }
    if (phase.type !== "playing") return;
    const { hands, turn, trick, leader, trickHistory, tricksWon } = game;
    if (!shouldRunAi({
      context: { turn, leader, trickLength: trick.length, phase: phase.type, blocked, isViewingHistory },
      settings: { enabled: aiEnabled || debugAutoPlay, playMe: aiPlayMe || debugAutoPlay },
    })) return;
    const timer = window.setTimeout(() => {
      const hand = hands[turn];
      const legalIds = legalBySeat[turn];
      const choice = aiMode === "bidding"
        ? chooseCardToPlayForBid({
            seat: turn, hand, legalIds, trick, trickHistory, leader, trump, tricksWon,
            bid: bidState?.bids[turn] ?? null, actualVoid,
          })
        : chooseCardToPlay(hand, legalIds);
      const card = hand.find((c) => c.id === choice?.cardId);
      if (card) dispatch({ type: "play", expected: game, play: { seat: turn, card } });
    }, delay);
    return () => window.clearTimeout(timer);
  }, [actualVoid, aiEnabled, aiMode, aiPlayMe, bidState, blocked, debugAutoPlay, delay,
    dispatch, game, isViewingHistory, legalBySeat, phase, trump]);
}
