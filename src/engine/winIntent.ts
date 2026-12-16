import type { CardT, PlayT, Rank, Seat, Suit, TrumpConfig } from "./types";
import { isTrump, trickLeadSuit } from "./rules";
import type { VoidGrid } from "./state";
import { remainingOpponentSeats } from "./voids";

export function remainingHigherRanksInSuit(
  card: CardT,
  suit: Suit,
  trickHistory: PlayT[][],
  trick: PlayT[],
  hand: CardT[]
): Rank[] {
  const played = new Set<Rank>();
  for (const t of trickHistory) {
    for (const play of t) {
      if (play.card.suit === suit) played.add(play.card.rank);
    }
  }
  for (const play of trick) {
    if (play.card.suit === suit) played.add(play.card.rank);
  }
  for (const c of hand) {
    if (c.suit === suit) played.add(c.rank);
  }
  const ranks: Rank[] = [];
  for (let r = card.rank + 1; r <= 14; r += 1) {
    if (!played.has(r as Rank)) ranks.push(r as Rank);
  }
  return ranks;
}

export function evaluateWinIntent(args: {
  card: CardT;
  trickHistory: PlayT[][];
  trick: PlayT[];
  hand: CardT[];
  trump: TrumpConfig;
  winIntentWarnTrump: boolean;
  winIntentWarnHonorsOnly: boolean;
  actualVoid: VoidGrid;
}): { warning: string | null; higherRanks: Rank[]; trumpThreats: Seat[] } {
  const {
    card,
    trickHistory,
    trick,
    hand,
    trump,
    winIntentWarnTrump,
    winIntentWarnHonorsOnly,
    actualVoid,
  } = args;
  const leadSuit = trickLeadSuit(trick) ?? card.suit;
  const remaining = remainingOpponentSeats(trick);
  const canFollow = remaining.some((seat) => !actualVoid[seat][card.suit]);
  // A ruff can only be beaten by a higher trump. A known void in the
  // led suit prevents following but can make a ruff possible.
  const higherRanks = canFollow
    ? remainingHigherRanksInSuit(card, card.suit, trickHistory, trick, hand)
        .filter((rank) => !winIntentWarnHonorsOnly || rank >= 11)
    : [];
  const honorWarning = higherRanks.length > 0;
  const trumpThreats: Seat[] = [];
  if (winIntentWarnTrump && trump.enabled && !isTrump(card, trump) && leadSuit !== trump.suit) {
    const seen = new Set<Rank>();
    for (const c of hand) if (c.suit === trump.suit) seen.add(c.rank);
    for (const { card: c } of [...trickHistory.flat(), ...trick]) {
      if (c.suit === trump.suit) seen.add(c.rank);
    }
    if (seen.size < 13) {
      for (const seat of remaining) {
        if (actualVoid[seat][leadSuit] && !actualVoid[seat][trump.suit]) trumpThreats.push(seat);
      }
    }
  }
  const trumpWarning = trumpThreats.length > 0;
  if (honorWarning && trumpWarning) {
    return { warning: "This card can be beaten by a higher card or trump", higherRanks, trumpThreats };
  }
  if (honorWarning) {
    return { warning: "This card can be beaten by a higher card", higherRanks, trumpThreats };
  }
  if (trumpWarning) {
    return { warning: "This card can be trumped", higherRanks, trumpThreats };
  }
  return { warning: null, higherRanks, trumpThreats };
}
