import { canFollowSuit, compareCardsInTrick, isTrump, nextSeat, trickLeadSuit, winningPlay } from "./rules";
import { shouldPromptSuitCount } from "./state";
import { OPPONENTS, type CardT, type PlayT, type Rank, type Seat, type Suit, type TrumpConfig } from "./types";
import type { VoidGrid } from "./state";
import { evaluateWinIntent } from "./winIntent";

export type PromptContext = {
  trick: PlayT[];
  trickNo: number;
  hands: Record<Seat, CardT[]>;
  trump: TrumpConfig;
  actualVoid: VoidGrid;
};

export type VoidTrackingSettings = {
  enabled: boolean;
  suits: Suit[];
  skipLowImpact: boolean;
  onlyWhenLeading: boolean;
  promptScope: "global" | "per-suit";
};

export type VoidPromptEligibilityArgs = {
  context: PromptContext;
  settings: VoidTrackingSettings;
  anyVoidObserved: boolean;
};

export function getVoidPromptLead(args: VoidPromptEligibilityArgs): { leadSeat: Seat; leadSuit: Suit } | null {
  const { context, settings, anyVoidObserved } = args;
  if (!settings.enabled) return null;
  if (context.trick.length !== 1) return null;
  // Skip the very first trick since no void information can exist yet.
  if (context.trickNo === 1) return null;
  const leadSeat = context.trick[0].seat;
  const leadSuit = context.trick[0].card.suit;
  if (!settings.suits.includes(leadSuit)) return null;
  if (settings.skipLowImpact && leadSeat !== "Me") {
    const lastSeat = nextSeat(nextSeat(nextSeat(leadSeat)));
    // If we're last, the void prompt won't change our decision.
    if (lastSeat === "Me") return null;
    // Otherwise, skip when we can't follow suit and have no trump.
    const hasLeadSuit = canFollowSuit(context.hands.Me, leadSuit);
    const hasTrump = context.hands.Me.some((card) => isTrump(card, context.trump));
    if (!hasLeadSuit && !hasTrump) return null;
  }
  // Honor "only when leading" by suppressing opponent-led prompts.
  if (settings.onlyWhenLeading && leadSeat !== "Me") return null;
  const shouldPrompt =
    settings.promptScope === "global"
      ? anyVoidObserved
      : OPPONENTS.some((o) => context.actualVoid[o][leadSuit]);
  if (!shouldPrompt) return null;
  return { leadSeat, leadSuit };
}

export type WinIntentSettings = {
  enabled: boolean;
  minRank: Rank;
  warnHonorsOnly: boolean;
  warnTrump: boolean;
};

export type WinIntentEligibilityArgs = {
  context: PromptContext;
  card: CardT;
  seat: Seat;
  aiPlayMe: boolean;
  trickHistory: PlayT[][];
  settings: WinIntentSettings;
};

export type SuitCountContext = {
  trickHistory: PlayT[][];
  trick: PlayT[];
  selfSeat: Seat;
};

export type SuitCountSettings = {
  enabled: boolean;
  suits: Suit[];
  skipIfSelfOffSuit: boolean;
};

export function getSuitCountPromptSuit(args: { context: SuitCountContext; settings: SuitCountSettings }): Suit | null {
  const { context, settings } = args;
  if (!settings.enabled) return null;
  const promptSuit = shouldPromptSuitCount(context.trickHistory, context.trick, {
    skipIfSelfOffSuit: settings.skipIfSelfOffSuit,
    selfSeat: context.selfSeat,
  });
  if (!promptSuit) return null;
  if (!settings.suits.includes(promptSuit)) return null;
  return promptSuit;
}


function alreadyLosingTrick(card: CardT, suit: Suit, trick: PlayT[], trump: TrumpConfig): boolean {
  if (!trick.length) return false;
  const currentBest = winningPlay(trick, trump).card;
  return compareCardsInTrick(card, currentBest, suit, trump) === -1;
}

export function shouldPromptWinIntent(args: WinIntentEligibilityArgs): boolean {
  const { context, card, seat, aiPlayMe, trickHistory, settings } = args;
  if (!settings.enabled) return false;
  if (seat !== "Me") return false;
  if (aiPlayMe) return false;
  if (context.trick.length >= 3) return false;
  // Skip the first trick since we lack enough info for a useful warning.
  if (context.trickNo === 1) return false;
  if (card.rank < settings.minRank) return false;
  const leadSuit = trickLeadSuit(context.trick) ?? card.suit;
  if (alreadyLosingTrick(card, leadSuit, context.trick, context.trump)) return false;
  const assessment = evaluateWinIntent({
    card,
    trickHistory,
    trick: context.trick,
    hand: context.hands.Me,
    trump: context.trump,
    actualVoid: context.actualVoid,
    winIntentWarnHonorsOnly: settings.warnHonorsOnly,
    winIntentWarnTrump: settings.warnTrump,
  });
  return assessment.warning !== null;
}
