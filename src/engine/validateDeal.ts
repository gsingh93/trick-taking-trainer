import { initBidState, isBiddingComplete, submitBid, type BidState } from "./phase/bidding";
import { advanceToNextTrick, applyPlay, initGameState, resolveTrick } from "./state";
import type { Deal } from "./session";
import { SEATS, SUITS, type CardT, type PlayT, type Seat } from "./types";

function validCard(card: CardT): boolean {
  return !!card && SUITS.includes(card.suit) && Number.isInteger(card.rank) &&
    card.rank >= 2 && card.rank <= 14 && card.id === card.suit + card.rank;
}

function validTrick(trick: PlayT[]): boolean {
  return Array.isArray(trick) && trick.length <= 4 &&
    trick.every((play) => play && SEATS.includes(play.seat) && validCard(play.card));
}

function validatedBids(input: BidState, opening: Seat): BidState | null {
  let bids = initBidState(opening);
  if (!input || !Array.isArray(input.order) || input.order.length !== 4 ||
    !input.bids || !input.revealed || !Number.isInteger(input.index) ||
    input.index < 0 || input.index > 4) return null;
  for (const [i, seat] of bids.order.entries()) {
    const bid = input.bids[seat];
    if (input.order[i] !== seat || input.revealed[seat] !== (i < input.index)) return null;
    if (i < input.index) {
      if (bid == null) return null;
      bids = submitBid(bids, seat, bid);
      if (bids.index !== i + 1) return null;
    } else if (bid !== null) return null;
  }
  return bids;
}

// Reconstruct from public actions. Never install a serialized score, hand or
// turn directly, even for links that pass the structural checks.
export function validateDeal(value: unknown): Deal | null {
  if (!value || typeof value !== "object") return null;
  const { seed, aiMode, trump, game: input, bidState } = value as Deal;
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff ||
    (aiMode !== "random" && aiMode !== "bidding") ||
    !trump || typeof trump.enabled !== "boolean" || typeof trump.mustBreak !== "boolean" ||
    !SUITS.includes(trump.suit) || !input || !input.hands || !input.tricksWon ||
    !SEATS.includes(input.leader) || !SEATS.includes(input.turn) ||
    !SEATS.includes(input.trickStartLeader) || !SEATS.includes(input.trickStartTurn) ||
    !validTrick(input.trick) || !Array.isArray(input.trickHistory) ||
    input.trickHistory.length > 13 ||
    !input.trickHistory.every((t) => validTrick(t) && t.length === 4)) return null;

  const opening = input.trickHistory[0]?.[0].seat ?? input.trick[0]?.seat ?? input.leader;
  const bids = bidState && validatedBids(bidState, opening);
  if (aiMode === "random" ? bidState !== null : !bids) return null;
  if (bids && !isBiddingComplete(bids) && (input.trick.length || input.trickHistory.length)) return null;

  const rules = { enabled: trump.enabled, mustBreak: trump.mustBreak, suit: trump.suit };
  let game = initGameState(seed, opening);
  const scored = input.trick.length === 4 && input.trickHistory.length === input.trickNo;
  for (const [i, trick] of input.trickHistory.entries()) {
    for (const play of trick) game = applyPlay(game, play, rules);
    if (game.trick.length !== 4 || game.trickNo !== i + 1) return null;
    game = resolveTrick(game, rules);
    if (!scored || i + 1 < input.trickHistory.length) game = advanceToNextTrick(game);
  }
  if (!scored) {
    for (const play of input.trick) game = applyPlay(game, play, rules);
  }
  if (input.trickNo !== game.trickNo || input.handComplete !== game.handComplete ||
    input.turn !== game.turn || input.leader !== game.leader || input.trumpBroken !== game.trumpBroken ||
    input.trick.length !== game.trick.length ||
    input.trick.some((p, i) => p.seat !== game.trick[i].seat || p.card.id !== game.trick[i].card.id)) return null;

  for (const seat of SEATS) {
    const cards = input.hands[seat];
    if (input.tricksWon[seat] !== game.tricksWon[seat] || !Array.isArray(cards) ||
        cards.length !== game.hands[seat].length || !cards.every(validCard)) return null;
    const ids = new Set(cards.map((c) => c.id));
    if (!game.hands[seat].every((c) => ids.has(c.id))) return null;
  }
  return { seed, aiMode, trump: rules, game, bidState: bids };
}
