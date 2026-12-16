import { describe, expect, it } from "vitest";
import { SEATS, SUITS, type TrumpConfig } from "../types";
import { applyPlay, computeLegalBySeat, resetTrick, resolveTrick } from "../state";
import { replayDeal, restoreDeal, sessionReducer, startDeal, type Session } from "../session";
import { decodeSharePayload, encodeSharePayload } from "@/debug/share";
import { buildSnapshotText, parseSnapshotText, snapshotDeal } from "@/debug/snapshot";
import { validateDeal } from "../validateDeal";

const rules: TrumpConfig = { enabled: true, suit: "S", mustBreak: true };
const labels = { Left: "West", Across: "North", Right: "East", Me: "South" };
const count = { enabled: true, suits: SUITS, skipIfSelfOffSuit: false };

function play(session: Session) {
  const { game, trump } = session;
  const seat = game.turn;
  const legal = computeLegalBySeat(game, trump)[seat];
  const card = game.hands[seat].find((c) => legal.has(c.id))!;
  return sessionReducer(session, { type: "play", play: { seat, card }, expected: game });
}

function roundTrip(session: Session) {
  const { game, seed, aiMode, trump, bidState } = session;
  const encoded = encodeSharePayload({ v: 1, game, seed, aiMode, trump, bidState });
  const decoded = decodeSharePayload(encoded);
  expect(decoded).not.toBeNull();
  return restoreDeal(decoded!);
}

function snapshot(session: Session) {
  const { game, seed, aiMode, trump, bidState } = session;
  const text = buildSnapshotText({
    ...game, seed, aiMode, trump, history: game.trickHistory,
    bids: bidState?.bids ?? { Me: null, Left: null, Right: null, Across: null },
    seatLabels: labels, suitOrder: SUITS, sortAscending: true,
  });
  const parsed = parseSnapshotText(text, labels, !trump.mustBreak);
  if (!parsed.ok) throw new Error(parsed.error);
  return snapshotDeal(parsed.value);
}

describe("session transitions", () => {
  it.each(SEATS)("plays 13 tricks with %s leading and checks every reset and replay", (opening) => {
    let session = startDeal(591545365, opening, "random", rules);
    for (let n = 1; n <= 13; n++) {
      const start = session.game;
      for (let i = 0; i < 4; i++) session = play(session);
      const pending = session.game;
      expect(session.phase.type).toBe("resolving");
      expect(resetTrick(pending, rules).tricksWon).toEqual(start.tricksWon);
      expect(applyPlay(pending, pending.trick[0], rules)).toBe(pending);
      const resolve = { type: "resolve", expected: pending, count, pause: true } as const;
      const reset = sessionReducer(session, { type: "resetTrick" });
      expect(sessionReducer(reset, resolve)).toBe(reset);
      const scored = sessionReducer(session, resolve);
      const game = scored.game;
      expect(sessionReducer(scored, resolve)).toBe(scored);
      expect(resolveTrick(game, rules)).toBe(game);
      expect(game.trickHistory).toHaveLength(n);
      expect(Object.values(game.tricksWon).reduce((a, b) => a + b)).toBe(n);
      expect(resetTrick(game, rules).tricksWon).toEqual(start.tricksWon);
      expect(resetTrick(game, rules).turn).toBe(start.leader);
      expect(replayDeal(scored, n - 1, 0).game).toEqual(start);
      expect(replayDeal(scored, n - 1, 4).game).toEqual(game);
      expect(roundTrip(session).game).toEqual(game);
      expect(roundTrip(scored).game).toEqual(game);
      expect(snapshot(scored)?.game).toEqual(game);
      session = sessionReducer(scored, { type: scored.phase.type === "count" ? "dismissCount" : "advance" });
      expect(session.game.trickNo).toBe(Math.min(n + 1, 13));
      expect(session.game.turn).toBe(game.leader);
    }
    expect(session.phase.type).toBe("complete");
    expect(sessionReducer(session, { type: "advance" })).toBe(session);
    expect(roundTrip(session).phase.type).toBe("complete");
  });

  it("finishes exactly once when a suit-count question is dismissed on the last trick", () => {
    let session = startDeal(2, "Me", "random", rules);
    for (let n = 1; n <= 13; n++) {
      for (let i = 0; i < 4; i++) session = play(session);
      session = sessionReducer(session, {
        type: "resolve", expected: session.game, pause: false, count: { ...count, enabled: n === 13 },
      });
    }
    expect(session.phase).toEqual({ type: "count", suit: "D" });
    const finished = sessionReducer(session, { type: "dismissCount" });
    expect(finished.phase.type).toBe("complete");
    expect(finished.game).toBe(session.game);
    expect(finished.game.trickNo).toBe(13);
    expect(finished.game.trickHistory).toHaveLength(13);
    expect(sessionReducer(finished, { type: "dismissCount" })).toBe(finished);
  });

  it("rejects plays during bidding, wrong seats, missing cards, mismatched ranks and stale actions", () => {
    const bidding = startDeal(1, "Me", "bidding", rules);
    expect(play(bidding)).toBe(bidding);
    const session = startDeal(1, "Me", "random", rules);
    const { game } = session;
    const card = game.hands.Me[0];
    expect(applyPlay(game, { seat: "Left", card: game.hands.Left[0] }, rules)).toBe(game);
    expect(applyPlay(game, { seat: "Me", card: game.hands.Left[0] }, rules)).toBe(game);
    expect(applyPlay(game, { seat: "Me", card: { ...card, rank: 14 } }, rules)).toBe(game);
    expect(sessionReducer(session, { type: "play", expected: bidding.game, play: { seat: "Me", card } })).toBe(session);
  });

  it("preserves a partially bid deal starting at North across both export formats", () => {
    const initial = startDeal(12, "Across", "bidding", rules);
    const session = sessionReducer(initial, { type: "bid", expected: initial.bidState!, seat: "Across", bid: 0 });
    for (const result of [roundTrip(session), snapshot(session)]) {
      expect(result?.bidState).toEqual(session.bidState);
      expect(result?.game.turn).toBe("Across");
      expect(result?.aiMode).toBe("bidding");
    }
  });

  it("accepts plain v1 links and rejects corrupt hands, phases, rules and bids", () => {
    const session = startDeal(1, "Left", "bidding", rules);
    const payload = { v: 1, ...session };
    expect(decodeSharePayload(btoa(JSON.stringify(payload)))?.game).toEqual(session.game);
    expect(decodeSharePayload(btoa('{"v":1}'))).toBeNull();
    expect(decodeSharePayload("!")).toBeNull();
    expect(decodeSharePayload(encodeSharePayload({ ...payload, v: 1, seed: 2 }))).toBeNull();
    const { game, bidState } = session;
    for (const patch of [
      { turn: "Me" }, { handComplete: true }, { trickNo: 14 }, { trumpBroken: true },
      { tricksWon: { ...game.tricksWon, Left: 1 } },
      { hands: { ...game.hands, Me: game.hands.Left } },
      { trick: [null] }, { trickHistory: [[{}]] },
    ]) expect(validateDeal({ ...session, game: { ...game, ...patch } })).toBeNull();
    for (const patch of [
      { aiMode: "random" }, { trump: { ...rules, suit: "X" } },
      { bidState: null }, { bidState: { ...bidState, index: 1 } },
      { bidState: { ...bidState, order: SEATS.slice().reverse() } },
    ]) expect(validateDeal({ ...session, ...patch })).toBeNull();
  });
});
