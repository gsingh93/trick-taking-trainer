import { describe, expect, it } from "vitest";
import {
  applyPlay,
  computeActualVoid,
  computeLegalBySeat,
  shouldPromptSuitCount,
  initGameState,
  isPlayLegal,
  resetTrick,
  replayStateFromHistory,
  resolveTrick,
  advanceToNextTrick,
  buildHistorySnapshot,
  isHandInProgress,
  type GameState,
} from "../state";
import type { CardT, PlayT, TrumpConfig } from "../types";

describe("state", () => {
  it("applyPlay removes the card and advances the trick", () => {
    const trump: TrumpConfig = { enabled: false, suit: "S", mustBreak: true };
    const base = initGameState(1);
    const card = base.hands.Me[0];
    const next = applyPlay(base, { seat: "Me", card }, trump);
    expect(next.trick).toHaveLength(1);
    expect(next.hands.Me.find((c) => c.id === card.id)).toBeUndefined();
  });

  it("isHandInProgress tracks whether any trick has started", () => {
    const base = initGameState(1);
    expect(isHandInProgress(base)).toBe(false);
    const card = base.hands.Me[0];
    const played = applyPlay(base, { seat: "Me", card }, { enabled: false, suit: "S", mustBreak: true });
    expect(isHandInProgress(played)).toBe(true);
  });

  it("resolveTrick updates winner and history", () => {
    const trump: TrumpConfig = { enabled: false, suit: "S", mustBreak: true };
    const base = initGameState(1);
    const trick: PlayT[] = [
      { seat: "Me", card: { suit: "H", rank: 10, id: "H10" } },
      { seat: "Left", card: { suit: "H", rank: 12, id: "H12" } },
      { seat: "Across", card: { suit: "H", rank: 3, id: "H3" } },
      { seat: "Right", card: { suit: "H", rank: 14, id: "H14" } },
    ];
    const next = resolveTrick({ ...base, trick }, trump);
    expect(next.trickHistory).toHaveLength(1);
    expect(next.tricksWon.Right).toBe(1);
    expect(next.leader).toBe("Right");
  });

  it("resolveTrick completes the hand on trick 13", () => {
    const trump: TrumpConfig = { enabled: false, suit: "S", mustBreak: true };
    const base = initGameState(1);
    const trick: PlayT[] = [
      { seat: "Me", card: { suit: "H", rank: 10, id: "H10" } },
      { seat: "Left", card: { suit: "H", rank: 12, id: "H12" } },
      { seat: "Across", card: { suit: "H", rank: 3, id: "H3" } },
      { seat: "Right", card: { suit: "H", rank: 14, id: "H14" } },
    ];
    const next = resolveTrick({ ...base, trick, trickNo: 13 }, trump);
    expect(next.handComplete).toBe(true);
  });

  it("advanceToNextTrick clears the trick and increments the number", () => {
    const base = initGameState(1);
    const trump: TrumpConfig = { enabled: false, suit: "S", mustBreak: true };
    let game = base;
    for (let i = 0; i < 4; i++) {
      expect(advanceToNextTrick(game)).toBe(game);
      const seat = game.turn;
      const legal = computeLegalBySeat(game, trump)[seat];
      const card = game.hands[seat].find((c) => legal.has(c.id))!;
      game = applyPlay(game, { seat, card }, trump);
    }
    expect(advanceToNextTrick(game)).toBe(game);
    const advanced = advanceToNextTrick(resolveTrick(game, trump));
    expect(advanced.trick).toHaveLength(0);
    expect(advanced.trickNo).toBe(2);
    expect(advanced.turn).toBe("Right");
    expect(resetTrick(advanced, trump)).toBe(advanced);
  });

  it("resetTrick restores cards and leader", () => {
    const trump: TrumpConfig = { enabled: false, suit: "S", mustBreak: true };
    const base = initGameState(1);
    const card = base.hands.Me[0];
    const played = applyPlay(base, { seat: "Me", card }, trump);
    const reset = resetTrick(played, trump);
    expect(reset.trick).toHaveLength(0);
    expect(reset.hands.Me.find((c) => c.id === card.id)).toBeDefined();
    expect(reset.turn).toBe(reset.trickStartTurn);
  });

  it("resetTrick rolls back tricksWon and history when resetting a completed trick", () => {
    const trump: TrumpConfig = { enabled: false, suit: "S", mustBreak: true };
    const base = initGameState(1);
    const trick: PlayT[] = [
      { seat: "Me", card: { suit: "H", rank: 10, id: "H10" } },
      { seat: "Left", card: { suit: "H", rank: 12, id: "H12" } },
      { seat: "Across", card: { suit: "H", rank: 3, id: "H3" } },
      { seat: "Right", card: { suit: "H", rank: 14, id: "H14" } },
    ];
    const resolved = resolveTrick({ ...base, trick }, trump);
    expect(resolved.tricksWon.Right).toBe(1);
    expect(resolved.trickHistory).toHaveLength(1);
    const reset = resetTrick({ ...resolved }, trump);
    expect(reset.tricksWon.Right).toBe(0);
    expect(reset.trickHistory).toHaveLength(0);
  });

  it("resetTrick recomputes trumpBroken from remaining history", () => {
    const trump: TrumpConfig = { enabled: true, suit: "S", mustBreak: true };
    const base = initGameState(1);
    const trick: PlayT[] = [
      { seat: "Me", card: { suit: "S", rank: 10, id: "S10" } },
      { seat: "Left", card: { suit: "H", rank: 12, id: "H12" } },
      { seat: "Across", card: { suit: "H", rank: 3, id: "H3" } },
      { seat: "Right", card: { suit: "H", rank: 14, id: "H14" } },
    ];
    const resolved = resolveTrick({ ...base, trick, trumpBroken: true }, trump);
    const reset = resetTrick({ ...resolved }, trump);
    expect(reset.trumpBroken).toBe(false);
  });

  it("computeActualVoid flags off-suit plays", () => {
    const trick: PlayT[] = [
      { seat: "Left", card: { suit: "H", rank: 2, id: "H2" } },
      { seat: "Across", card: { suit: "S", rank: 3, id: "S3" } },
    ];
    const actual = computeActualVoid([], trick);
    expect(actual.Across.H).toBe(true);
  });

  it("computeActualVoid accumulates voids from history", () => {
    const history: PlayT[][] = [
      [
        { seat: "Me", card: { suit: "S", rank: 2, id: "S2" } },
        { seat: "Left", card: { suit: "H", rank: 3, id: "H3" } },
      ],
      [
        { seat: "Across", card: { suit: "D", rank: 4, id: "D4" } },
        { seat: "Right", card: { suit: "C", rank: 5, id: "C5" } },
      ],
    ];
    const actual = computeActualVoid(history, []);
    expect(actual.Left.S).toBe(true);
    expect(actual.Right.D).toBe(true);
  });

  it("shouldPromptSuitCount returns the lead suit on first off-suit", () => {
    const trick: PlayT[] = [
      { seat: "Me", card: { suit: "H", rank: 10, id: "H10" } },
      { seat: "Left", card: { suit: "S", rank: 2, id: "S2" } },
      { seat: "Across", card: { suit: "H", rank: 3, id: "H3" } },
      { seat: "Right", card: { suit: "H", rank: 4, id: "H4" } },
    ];
    expect(shouldPromptSuitCount([], trick)).toBe("H");
  });

  it("shouldPromptSuitCount skips when Me is first off-suit and skip is enabled", () => {
    const trick: PlayT[] = [
      { seat: "Left", card: { suit: "H", rank: 10, id: "H10" } },
      { seat: "Me", card: { suit: "S", rank: 2, id: "S2" } },
      { seat: "Across", card: { suit: "H", rank: 3, id: "H3" } },
      { seat: "Right", card: { suit: "H", rank: 4, id: "H4" } },
    ];
    expect(shouldPromptSuitCount([], trick, { skipIfSelfOffSuit: true, selfSeat: "Me" })).toBeNull();
  });

  it("shouldPromptSuitCount still prompts when skip is enabled but an opponent is first off-suit", () => {
    const trick: PlayT[] = [
      { seat: "Me", card: { suit: "H", rank: 10, id: "H10" } },
      { seat: "Left", card: { suit: "S", rank: 2, id: "S2" } },
      { seat: "Across", card: { suit: "H", rank: 3, id: "H3" } },
      { seat: "Right", card: { suit: "H", rank: 4, id: "H4" } },
    ];
    expect(shouldPromptSuitCount([], trick, { skipIfSelfOffSuit: true, selfSeat: "Me" })).toBe("H");
  });

  it("shouldPromptSuitCount skips when Me later discards off-suit in the trick", () => {
    const trick: PlayT[] = [
      { seat: "Left", card: { suit: "H", rank: 10, id: "H10" } },
      { seat: "Across", card: { suit: "S", rank: 2, id: "S2" } },
      { seat: "Me", card: { suit: "D", rank: 3, id: "D3" } },
      { seat: "Right", card: { suit: "H", rank: 4, id: "H4" } },
    ];
    expect(shouldPromptSuitCount([], trick, { skipIfSelfOffSuit: true, selfSeat: "Me" })).toBeNull();
  });

  it("shouldPromptSuitCount skips if the suit already had an off-suit", () => {
    const history: PlayT[][] = [
      [
        { seat: "Me", card: { suit: "H", rank: 10, id: "H10" } },
        { seat: "Left", card: { suit: "S", rank: 2, id: "S2" } },
        { seat: "Across", card: { suit: "H", rank: 3, id: "H3" } },
        { seat: "Right", card: { suit: "H", rank: 4, id: "H4" } },
      ],
    ];
    const trick: PlayT[] = [
      { seat: "Me", card: { suit: "H", rank: 9, id: "H9" } },
      { seat: "Left", card: { suit: "D", rank: 2, id: "D2" } },
      { seat: "Across", card: { suit: "H", rank: 5, id: "H5" } },
      { seat: "Right", card: { suit: "H", rank: 6, id: "H6" } },
    ];
    expect(shouldPromptSuitCount(history, trick)).toBeNull();
  });

  it("buildHistorySnapshot reflects step state and history slice", () => {
    const trump: TrumpConfig = { enabled: false, suit: "S", mustBreak: true };
    const history: PlayT[][] = [
      [
        { seat: "Me", card: { suit: "H", rank: 10, id: "H10" } },
        { seat: "Left", card: { suit: "H", rank: 12, id: "H12" } },
        { seat: "Across", card: { suit: "H", rank: 3, id: "H3" } },
        { seat: "Right", card: { suit: "H", rank: 14, id: "H14" } },
      ],
    ];
    const start = buildHistorySnapshot(history, 0, 0, 1, trump);
    expect(start.trick).toHaveLength(0);
    const end = buildHistorySnapshot(history, 0, 4, 1, trump);
    expect(end.trick).toHaveLength(4);
    expect(end.historySlice).toHaveLength(1);
    expect(end.tricksWon.Right).toBe(1);
  });

  it("buildHistorySnapshot advances turn during a partial trick", () => {
    const trump: TrumpConfig = { enabled: false, suit: "S", mustBreak: true };
    const history: PlayT[][] = [
      [
        { seat: "Me", card: { suit: "H", rank: 10, id: "H10" } },
        { seat: "Left", card: { suit: "H", rank: 12, id: "H12" } },
      ],
    ];
    const snapshot = buildHistorySnapshot(history, 0, 1, 1, trump);
    expect(snapshot.turn).toBe("Left");
  });

  it("replayStateFromHistory pauses after a completed trick when pauseBeforeNextTrick is enabled", () => {
    const trump: TrumpConfig = { enabled: false, suit: "S", mustBreak: true };
    const history: PlayT[][] = [
      [
        { seat: "Me", card: { suit: "H", rank: 10, id: "H10" } },
        { seat: "Left", card: { suit: "H", rank: 12, id: "H12" } },
        { seat: "Across", card: { suit: "H", rank: 3, id: "H3" } },
        { seat: "Right", card: { suit: "H", rank: 14, id: "H14" } },
      ],
    ];
    const replay = replayStateFromHistory(history, 1, trump, true);
    expect(replay.awaitContinue).toBe(true);
    expect(replay.trick).toHaveLength(4);
    expect(replay.trickNo).toBe(1);
  });

  it("replayStateFromHistory advances to next trick without pausing", () => {
    const trump: TrumpConfig = { enabled: false, suit: "S", mustBreak: true };
    const history: PlayT[][] = [
      [
        { seat: "Me", card: { suit: "H", rank: 10, id: "H10" } },
        { seat: "Left", card: { suit: "H", rank: 12, id: "H12" } },
        { seat: "Across", card: { suit: "H", rank: 3, id: "H3" } },
        { seat: "Right", card: { suit: "H", rank: 14, id: "H14" } },
      ],
    ];
    const replay = replayStateFromHistory(history, 1, trump, false);
    expect(replay.awaitContinue).toBe(false);
    expect(replay.trick).toHaveLength(0);
    expect(replay.trickNo).toBe(2);
  });

  it("replayStateFromHistory advances and preserves leader after multiple tricks", () => {
    const trump: TrumpConfig = { enabled: false, suit: "S", mustBreak: true };
    const history: PlayT[][] = [
      [
        { seat: "Me", card: { suit: "H", rank: 10, id: "H10" } },
        { seat: "Left", card: { suit: "H", rank: 12, id: "H12" } },
        { seat: "Across", card: { suit: "H", rank: 3, id: "H3" } },
        { seat: "Right", card: { suit: "H", rank: 14, id: "H14" } },
      ],
      [
        { seat: "Right", card: { suit: "D", rank: 10, id: "D10" } },
        { seat: "Me", card: { suit: "D", rank: 9, id: "D9" } },
        { seat: "Left", card: { suit: "D", rank: 8, id: "D8" } },
        { seat: "Across", card: { suit: "D", rank: 7, id: "D7" } },
      ],
    ];
    const replay = replayStateFromHistory(history, 1, trump, false);
    expect(replay.awaitContinue).toBe(false);
    expect(replay.trick).toHaveLength(0);
    expect(replay.trickNo).toBe(3);
    expect(replay.leader).toBe("Right");
  });

  it("replayStateFromHistory keeps trick one-based when no tricks are complete", () => {
    const trump: TrumpConfig = { enabled: false, suit: "S", mustBreak: true };
    const replay = replayStateFromHistory([], 1, trump, false);
    expect(replay.trickNo).toBe(1);
    expect(replay.trick).toHaveLength(0);
  });

  it("buildHistorySnapshot marks awaitContinue when the trick is completed", () => {
    const trump: TrumpConfig = { enabled: false, suit: "S", mustBreak: true };
    const history: PlayT[][] = [
      [
        { seat: "Me", card: { suit: "H", rank: 10, id: "H10" } },
        { seat: "Left", card: { suit: "H", rank: 12, id: "H12" } },
        { seat: "Across", card: { suit: "H", rank: 3, id: "H3" } },
        { seat: "Right", card: { suit: "H", rank: 14, id: "H14" } },
      ],
    ];
    const snapshot = buildHistorySnapshot(history, 0, 4, 1, trump);
    expect(snapshot.awaitContinue).toBe(true);
    expect(snapshot.historySlice).toHaveLength(1);
  });

  it("replayStateFromHistory returns last trick when the hand is complete", () => {
    const trump: TrumpConfig = { enabled: false, suit: "S", mustBreak: true };
    const history: PlayT[][] = Array.from({ length: 13 }, (_, i) => [
      { seat: "Me", card: { suit: "H", rank: 10, id: `H10-${i}` } },
      { seat: "Left", card: { suit: "H", rank: 12, id: `H12-${i}` } },
      { seat: "Across", card: { suit: "H", rank: 3, id: `H3-${i}` } },
      { seat: "Right", card: { suit: "H", rank: 14, id: `H14-${i}` } },
    ]);
    const replay = replayStateFromHistory(history, 1, trump, false);
    expect(replay.handComplete).toBe(true);
    expect(replay.trickNo).toBe(13);
    expect(replay.trick).toEqual(history[12]);
  });

  it("replayStateFromHistory returns last completed trick when pausing between tricks", () => {
    const trump: TrumpConfig = { enabled: false, suit: "S", mustBreak: true };
    const history: PlayT[][] = [
      [
        { seat: "Me", card: { suit: "H", rank: 10, id: "H10" } },
        { seat: "Left", card: { suit: "H", rank: 12, id: "H12" } },
        { seat: "Across", card: { suit: "H", rank: 3, id: "H3" } },
        { seat: "Right", card: { suit: "H", rank: 14, id: "H14" } },
      ],
      [
        { seat: "Right", card: { suit: "D", rank: 10, id: "D10" } },
        { seat: "Me", card: { suit: "D", rank: 9, id: "D9" } },
        { seat: "Left", card: { suit: "D", rank: 8, id: "D8" } },
        { seat: "Across", card: { suit: "D", rank: 7, id: "D7" } },
      ],
    ];
    const replay = replayStateFromHistory(history, 1, trump, true);
    expect(replay.awaitContinue).toBe(true);
    expect(replay.trick).toEqual(history[1]);
    expect(replay.trickNo).toBe(2);
  });

  it("shouldPromptSuitCount returns the lead suit when first off-suit occurs", () => {
    const history: PlayT[][] = [
      [
        { seat: "Me", card: { suit: "S", rank: 10, id: "S10" } },
        { seat: "Left", card: { suit: "S", rank: 2, id: "S2" } },
      ],
    ];
    const trick: PlayT[] = [
      { seat: "Me", card: { suit: "D", rank: 9, id: "D9" } },
      { seat: "Left", card: { suit: "D", rank: 2, id: "D2" } },
      { seat: "Across", card: { suit: "H", rank: 3, id: "H3" } },
    ];
    expect(shouldPromptSuitCount(history, trick)).toBe("D");
  });

  it("computeLegalBySeat and isPlayLegal agree on legality", () => {
    const trump: TrumpConfig = { enabled: false, suit: "S", mustBreak: true };
    const base = initGameState(1);
    const card = base.hands.Me[0];
    const legal = computeLegalBySeat(base, trump);
    expect(legal.Me.has(card.id)).toBe(true);
    expect(isPlayLegal({ state: base, seat: "Me", card, trump })).toBe(true);
  });

  it("computeLegalBySeat blocks leading trump before break when non-trump exists", () => {
    const trump: TrumpConfig = { enabled: true, suit: "S", mustBreak: true };
    const base = initGameState(1);
    const state: GameState = {
      ...base,
      hands: {
        ...base.hands,
        Me: [
          { suit: "S", rank: 2, id: "S2" },
          { suit: "H", rank: 3, id: "H3" },
        ],
      },
      leader: "Me",
      turn: "Me",
      trick: [],
      trumpBroken: false,
    };
    const legal = computeLegalBySeat(state, trump);
    expect(legal.Me.has("S2")).toBe(false);
  });

  it("shouldPromptSuitCount returns null when the trick has no lead", () => {
    expect(shouldPromptSuitCount([], [])).toBeNull();
  });

  it("shouldPromptSuitCount returns null when everyone follows suit", () => {
    const trick: PlayT[] = [
      { seat: "Me", card: { suit: "H", rank: 9, id: "H9" } },
      { seat: "Left", card: { suit: "H", rank: 2, id: "H2" } },
      { seat: "Across", card: { suit: "H", rank: 3, id: "H3" } },
    ];
    expect(shouldPromptSuitCount([], trick)).toBeNull();
  });

  it("isPlayLegal rejects off-suit when following is possible", () => {
    const trump: TrumpConfig = { enabled: false, suit: "S", mustBreak: true };
    const base = initGameState(1);
    const hand: CardT[] = [
      { suit: "H", rank: 2, id: "H2" },
      { suit: "S", rank: 14, id: "S14" },
    ];
    const lead: PlayT[] = [{ seat: "Left", card: { suit: "H", rank: 10, id: "H10" } }];
    const state: GameState = {
      ...base,
      hands: { ...base.hands, Me: hand },
      leader: "Left",
      turn: "Me",
      trick: lead,
    };
    expect(isPlayLegal({ state, seat: "Me", card: hand[1], trump })).toBe(false);
  });
});
