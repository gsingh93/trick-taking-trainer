import { useCallback, useEffect, useMemo, useReducer, useState } from "react";
import { canAdvanceTrick, canPlayCard } from "@/engine/flow";
import { buildBidBreakdown, estimateBid } from "@/engine/ai/bidHeuristic";
import { evaluateWinIntent } from "@/engine/winIntent";
import { determineTrickWinner } from "@/engine/rules";
import { getVoidPromptLead, shouldPromptWinIntent } from "@/engine/prompts";
import { createRng, dealNewHands } from "@/engine/deck";
import { computeLegalBySeat, computeActualVoid, isHandInProgress } from "@/engine/state";
import { currentBidder, evaluateExactBids } from "@/engine/phase/bidding";
import { openingSeat, replayDeal, restoreDeal, sessionReducer, startDeal, type Session } from "@/engine/session";
import { SUITS, OPPONENTS, SEATS, type Suit, type Opp, type Seat, type Rank, type CardT, type PlayT, type TrumpConfig } from "@/engine/types";
import { decodeSharePayload } from "@/debug/share";
import { buildSnapshotText } from "@/debug/snapshot";
import { initialSettings, isValidSeed, persistSettings, SETTINGS_KEY, type Settings } from "@/state/settings";
import { createVoidSelections } from "@/state/promptState";
import { copyShareLink as writeShareLink } from "@/state/shareHelpers";
import { useGameTimers } from "@/state/useGameTimers";
import { rankGlyph, suitGlyph } from "@/ui/cardUtils";
import { SettingsCard } from "@/components/SettingsCard";
import { TrickHistoryCard } from "@/components/TrickHistoryCard";
import { TableCard } from "@/components/TableCard";
import { HelpCard } from "@/components/HelpCard";
import { DebugPanel } from "@/components/DebugPanel";
import { PromptOverlays } from "@/components/PromptOverlays";
import { HeaderBar } from "@/components/HeaderBar";
import { SettingsPanel } from "@/components/SettingsPanel";

function formatWinIntentDetails(args: {
  higherRanks: Rank[];
  warnHonorsOnly: boolean;
  trumpSuit: Suit;
  trumpThreatLabels: string[];
}): string[] {
  const { higherRanks, warnHonorsOnly, trumpSuit, trumpThreatLabels } = args;
  const details: string[] = [];
  if (higherRanks.length) {
    const label = warnHonorsOnly ? "Higher honors remaining" : "Higher cards remaining";
    details.push(`${label}: ${higherRanks.map(rankGlyph).join(", ")}`);
  }
  if (trumpThreatLabels.length) {
    const who = trumpThreatLabels.length ? ` (${trumpThreatLabels.join(", ")})` : "";
    details.push(`Trump threat: an opponent may trump with ${suitGlyph(trumpSuit)}${who}`);
  }
  return details;
}

function pickFirstSeat(preferred: Seat, randomize: boolean): Seat {
  if (!randomize) return preferred;
  return SEATS[Math.floor(Math.random() * SEATS.length)];
}

const hiddenHands = { Left: false, Across: false, Right: false, Me: true };
const invalidLink = "This share link is incomplete or invalid.";

function initialDeal(settings: Settings) {
  const { hash } = window.location;
  const shared = hash.startsWith("#state=") && decodeSharePayload(hash.slice(7));
  const session = shared ? restoreDeal(shared) : startDeal(
    settings.dealSeed, pickFirstSeat(settings.firstSeat, settings.firstSeatRandom), settings.aiMode, settings.trump
  );
  return { session, error: shared === null ? invalidLink : null, imported: !!shared };
}

export default function App() {
  const [settings, setSettings] = useState(initialSettings);
  const {
    modeOpenHandVerify, voidTrackingEnabled, voidTrackingSuits, voidPromptSkipLowImpact,
    voidPromptOnlyWhenLeading, voidPromptScope, suitCountPromptEnabled, suitCountPromptSuits,
    suitCountSkipSelfOffSuit, checkErrorsEnabled, winIntentPromptEnabled, winIntentWarnTrump,
    winIntentWarnHonorsOnly, winIntentMinRank, aiEnabled, aiPlayMe, aiDelayMs, pauseBeforeNextTrick,
    seatLabelMode, suitOrderMode, suitStyleMode, sortAscending, darkMode, settingsOpen, seedHistory,
  } = settings;
  const update = <K extends keyof Settings>(key: K) => (value: Settings[K]) =>
    setSettings((prev) => ({ ...prev, [key]: value }));
  useEffect(() => persistSettings(SETTINGS_KEY, settings), [settings]);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode);
  }, [darkMode]);

  const [initial] = useState(() => initialDeal(settings));
  const [session, dispatch] = useReducer(sessionReducer, initial.session);
  const [imported, setImported] = useState(initial.imported);
  const { game, phase, bidState, seed: dealSeed, aiMode, trump } = session;
  const { hands, trickHistory, trick, trickNo, handComplete, tricksWon } = game;
  const firstSeat = openingSeat(game);
  const handInProgress = isHandInProgress(game);
  const biddingActive = aiMode === "bidding";
  const biddingComplete = phase.type !== "bidding";
  const activeBidder = bidState ? currentBidder(bidState) : null;
  const firstSeatLocked = handInProgress || (biddingActive && biddingComplete);
  const rulesLocked = handInProgress || !!bidState?.index;
  const awaitContinue = phase.type === "paused";
  const isResolving = phase.type === "resolving";
  const [bidOverride, setBidOverride] = useState<string | null>(null);
  const bidInput = bidOverride ?? (aiEnabled && aiPlayMe && activeBidder === "Me"
    ? String(estimateBid(hands.Me, trump)) : "0");

  const [seedInput, setSeedInput] = useState(String(dealSeed));
  const [seedError, setSeedError] = useState<string | null>(null);
  const [shareError, setShareError] = useState(initial.error);
  const [aiDelayInput, setAiDelayInput] = useState(String(aiDelayMs));
  const [reveal, setReveal] = useState(hiddenHands);
  const [viewedTrickIndex, setViewedTrickIndex] = useState<number | null>(null);
  const [viewedTrickStep, setViewedTrickStep] = useState(0);
  const [historyPlaying, setHistoryPlaying] = useState(false);
  const [debugAutoPlay, setDebugAutoPlay] = useState(false);
  const [debugPrompt, setDebugPrompt] = useState<"void" | "suit" | null>(null);
  const [peekPrompt, setPeekPrompt] = useState<null | "bid" | "suit" | "void" | "intent">(null);
  const [supportsHover, setSupportsHover] = useState(true);
  const [dismissedLead, setDismissedLead] = useState<PlayT[] | null>(null);
  const [leadSelections, setLeadSelections] = useState(createVoidSelections);
  const [leadMismatch, setLeadMismatch] = useState(createVoidSelections);
  const [leadWarning, setLeadWarning] = useState<string | null>(null);
  const [suitCountAnswer, setSuitCountAnswer] = useState("0");
  const [suitCountMismatch, setSuitCountMismatch] = useState(false);
  const [pendingIntentCard, setPendingIntentCard] = useState<CardT | null>(null);
  const [intentWarning, setIntentWarning] = useState<string | null>(null);
  const [intentDetails, setIntentDetails] = useState<string[]>([]);

  function commitAiDelayInput(rawValue: string) {
    const parsed = Number(rawValue);
    const value = Number.isFinite(parsed) && parsed >= 0 ? Math.min(2147483647, Math.floor(parsed)) : 0;
    update("aiDelayMs")(value);
    setAiDelayInput(String(value));
  }

  const bidResults = useMemo(() => {
    if (!bidState || !biddingComplete) return null;
    return evaluateExactBids(bidState.bids, tricksWon);
  }, [bidState, biddingComplete, tricksWon]);
  const bidResultDisplay = useMemo(() => {
    if (!handComplete || !biddingActive || !bidResults) return null;
    return SEATS.reduce(
      (acc, seat) => {
        const result = bidResults[seat];
        const label = result.bid == null ? "No bid" : result.made ? "Made" : "Missed";
        const className = result.made ? "text-emerald-700 dark:text-emerald-300" : "text-destructive";
        acc[seat] = { label, className };
        return acc;
      },
      {} as Record<Seat, { label: string; className: string }>
    );
  }, [handComplete, biddingActive, bidResults]);

  const shownHands = useMemo(() => {
    const visible: Record<Seat, boolean> = { ...reveal };
    if (modeOpenHandVerify) {
      visible.Left = true;
      visible.Across = true;
      visible.Right = true;
    }
    visible.Me = true;
    return visible;
  }, [reveal, modeOpenHandVerify]);

  const seatLabels = useMemo<Record<Seat, string>>(() => {
    return seatLabelMode === "compass"
      ? { Left: "West", Across: "North", Right: "East", Me: "South" }
      : { Left: "Left", Across: "Across", Right: "Right", Me: "Me" };
  }, [seatLabelMode]);

  const bidDisplay = useMemo<Record<Seat, string> | null>(() => {
    if (!bidState) return null;
    return {
      Left: bidState.revealed.Left && bidState.bids.Left != null ? String(bidState.bids.Left) : "?",
      Across:
        bidState.revealed.Across && bidState.bids.Across != null ? String(bidState.bids.Across) : "?",
      Right: bidState.revealed.Right && bidState.bids.Right != null ? String(bidState.bids.Right) : "?",
      Me: bidState.revealed.Me && bidState.bids.Me != null ? String(bidState.bids.Me) : "?",
    };
  }, [bidState]);

  const suitOrder = useMemo<Suit[]>(() => {
    return suitOrderMode === "bridge" ? ["S", "H", "D", "C"] : ["C", "D", "H", "S"];
  }, [suitOrderMode]);

  const actualVoid = useMemo(() => {
    return computeActualVoid(trickHistory, trick);
  }, [trickHistory, trick]);

  const anyVoidObserved = useMemo(() => {
    return OPPONENTS.some((o) => SUITS.some((s) => actualVoid[o][s]));
  }, [actualVoid]);

  const legalBySeat = useMemo(() => computeLegalBySeat(game, trump), [game, trump]);
  const isViewingHistory = viewedTrickIndex != null && viewedTrickIndex < trickHistory.length;
  const display = isViewingHistory && viewedTrickIndex != null
    ? replayDeal(session, viewedTrickIndex, viewedTrickStep).game : game;
  const displayTrickWinner = display.trick.length === 4 ? determineTrickWinner(display.trick, trump) : null;
  const lead = debugPrompt === "void" ? { leadSeat: "Left" as const, leadSuit: "S" as const }
    : phase.type === "playing" && dismissedLead !== trick && !debugAutoPlay && !debugPrompt
      ? getVoidPromptLead({
          context: { trick, trickNo, hands, trump, actualVoid },
          settings: {
            enabled: voidTrackingEnabled, suits: voidTrackingSuits, skipLowImpact: voidPromptSkipLowImpact,
            onlyWhenLeading: voidPromptOnlyWhenLeading, promptScope: voidPromptScope,
          },
          anyVoidObserved,
        })
      : null;
  const leadPromptSuit = lead?.leadSuit ?? null;
  const leadPromptLeader = lead && lead.leadSeat !== "Me" ? lead.leadSeat : null;
  const leadPromptActive = !!lead;
  const suitCountPromptSuit = debugPrompt === "suit" ? "H" : phase.type === "count" ? phase.suit : null;
  const suitCountPromptActive = !!suitCountPromptSuit;
  const blocked = leadPromptActive || !!pendingIntentCard || !!debugPrompt;
  const gate = { phase: phase.type, blocked, isViewingHistory, trickLength: trick.length };
  const canPlay = canPlayCard(gate);
  const canAdvance = canAdvanceTrick(gate);
  useGameTimers({ session, dispatch, settings, debugAutoPlay, isViewingHistory, blocked, actualVoid, legalBySeat });

  const clearQuestions = useCallback(() => {
    setLeadSelections(createVoidSelections());
    setLeadMismatch(createVoidSelections());
    setLeadWarning(null);
    setSuitCountAnswer("0");
    setSuitCountMismatch(false);
    setPendingIntentCard(null);
    setIntentWarning(null);
    setIntentDetails([]);
    setPeekPrompt(null);
    setDebugPrompt(null);
  }, []);

  const dismissCount = useCallback(() => {
    clearQuestions();
    dispatch({ type: "dismissCount" });
  }, [clearQuestions]);

  useEffect(() => {
    if (phase.type === "count" && (debugAutoPlay || !suitCountPromptEnabled ||
        !suitCountPromptSuits.includes(phase.suit))) dismissCount();
  }, [phase, debugAutoPlay, suitCountPromptEnabled, suitCountPromptSuits, dismissCount]);

  useEffect(() => {
    if (!debugAutoPlay) return;
    if (handComplete) setDebugAutoPlay(false);
    else if (canAdvance) dispatch({ type: "advance" });
  }, [debugAutoPlay, handComplete, canAdvance]);

  useEffect(() => {
    if (!canAdvance) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.target instanceof Element && e.target.closest(
        'input, textarea, select, button, a, summary, [role="button"], [contenteditable="true"]'
      )) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        dispatch({ type: "advance" });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [canAdvance]);

  useEffect(() => {
    if (viewedTrickIndex != null && viewedTrickIndex >= trickHistory.length) {
      setViewedTrickIndex(null);
    }
  }, [viewedTrickIndex, trickHistory.length]);

  useEffect(() => {
    if (viewedTrickIndex == null) {
      setHistoryPlaying(false);
      setViewedTrickStep(0);
    }
  }, [viewedTrickIndex]);

  useEffect(() => {
    if (!isViewingHistory || !historyPlaying || viewedTrickIndex == null) return;
    const maxStep = trickHistory[viewedTrickIndex]?.length ?? 0;
    if (viewedTrickStep >= maxStep) {
      setHistoryPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setViewedTrickStep((s) => Math.min(s + 1, maxStep));
    }, 600);
    return () => clearTimeout(timer);
  }, [isViewingHistory, historyPlaying, viewedTrickIndex, viewedTrickStep, trickHistory]);

  const replaceDeal = useCallback((next: Session, fromImport: boolean) => {
    clearQuestions();
    setDismissedLead(null);
    setViewedTrickIndex(null);
    setViewedTrickStep(0);
    setHistoryPlaying(false);
    setBidOverride(null);
    setSeedInput(String(next.seed));
    setSeedError(null);
    setShareError(null);
    setReveal(hiddenHands);
    setDebugAutoPlay(false);
    setImported(fromImport);
    dispatch({ type: "replace", session: next });
  }, [clearQuestions]);

  useEffect(() => {
    function loadLink() {
      if (!window.location.hash.startsWith("#state=")) return;
      const payload = decodeSharePayload(window.location.hash.slice(7));
      if (payload) replaceDeal(restoreDeal(payload), true);
      else setShareError(invalidLink);
    }
    window.addEventListener("hashchange", loadLink);
    return () => window.removeEventListener("hashchange", loadLink);
  }, [replaceDeal]);

  function resetForDeal(seed: number) {
    const opening = pickFirstSeat(settings.firstSeat, settings.firstSeatRandom);
    replaceDeal(startDeal(seed, opening, settings.aiMode, settings.trump), false);
    setSettings((prev) => ({
      ...prev, dealSeed: seed, seedInput: String(seed),
      seedHistory: [seed, ...prev.seedHistory.filter((value) => value !== seed)].slice(0, 10),
    }));
    if (window.location.hash.startsWith("#state=")) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
  }

  function applySeedFromInput() {
    const seed = Number(seedInput);
    if (!/^\d+$/.test(seedInput.trim()) || !isValidSeed(seed)) {
      setSeedError("Enter a whole number from 0 to 4294967295");
      return;
    }
    resetForDeal(seed);
  }

  function configureOpening(changes: Partial<Pick<Settings, "firstSeat" | "firstSeatRandom" | "aiMode">>) {
    if (handInProgress) return;
    const opening = changes.aiMode ? firstSeat : pickFirstSeat(
      changes.firstSeat ?? settings.firstSeat, changes.firstSeatRandom ?? false
    );
    if (changes.firstSeatRandom != null) setImported(false);
    setSettings((prev) => ({ ...prev, ...changes }));
    setBidOverride(null);
    dispatch({ type: "replace", session: startDeal(dealSeed, opening, changes.aiMode ?? aiMode, trump) });
  }

  function configureTrump(change: TrumpConfig | ((prev: TrumpConfig) => TrumpConfig)) {
    const current = rulesLocked ? settings.trump : trump;
    const next = typeof change === "function" ? change(current) : change;
    update("trump")(next);
    if (!rulesLocked) {
      dispatch({ type: "replace", session: startDeal(dealSeed, firstSeat, aiMode, next) });
    }
  }

  async function copyShareLink() {
    setShareError(null);
    await writeShareLink({ v: 1, seed: dealSeed, aiMode, trump, game, bidState }, setShareError);
  }

  function resetVoidPrompt() {
    setDismissedLead(trick);
    clearQuestions();
  }

  function toggleLeadSelection(o: Opp) {
    setLeadSelections((s) => ({ ...s, [o]: !s[o] }));
    setLeadMismatch(createVoidSelections());
    setLeadWarning(null);
  }

  function resumeAfterLeadPrompt() {
    if (isViewingHistory) return;
    if (!leadPromptActive || !leadPromptSuit) return;
    const mismatch = createVoidSelections();
    let hasMismatch = false;
    for (const o of OPPONENTS) {
      if (leadPromptLeader && o === leadPromptLeader) continue;
      if (leadSelections[o] !== actualVoid[o][leadPromptSuit]) {
        mismatch[o] = true;
        hasMismatch = true;
      }
    }
    if (hasMismatch) {
      setLeadMismatch(checkErrorsEnabled ? mismatch : createVoidSelections());
      setLeadWarning("Selections do not match void status");
      return;
    }
    resetVoidPrompt();
  }

  function skipLeadPrompt() {
    if (isViewingHistory) return;
    if (!leadPromptActive) return;
    resetVoidPrompt();
  }

  function resumeAfterSuitCountPrompt() {
    if (isViewingHistory || !suitCountPromptSuit) return;
    const count = (cards: CardT[]) => cards.filter((card) => card.suit === suitCountPromptSuit).length;
    const expected = 13 - count(hands.Me) - count(trickHistory.flat().map((play) => play.card));
    if (Number(suitCountAnswer) !== expected) {
      setSuitCountMismatch(true);
      return;
    }
    dismissCount();
  }

  function confirmIntentPlay() {
    if (!pendingIntentCard || isViewingHistory) return;
    const card = pendingIntentCard;
    clearQuestions();
    playCard("Me", card, true);
  }

  function handleWinIntentDecision(intentToWin: boolean) {
    if (!pendingIntentCard || isViewingHistory) return;
    if (!intentToWin) return confirmIntentPlay();
    const assessment = evaluateWinIntent({
      card: pendingIntentCard,
      trickHistory,
      trick,
      hand: hands.Me,
      trump,
      winIntentWarnTrump,
      winIntentWarnHonorsOnly,
      actualVoid,
    });
    if (!assessment.warning) return confirmIntentPlay();
    const details = formatWinIntentDetails({
      higherRanks: assessment.higherRanks,
      warnHonorsOnly: winIntentWarnHonorsOnly,
      trumpSuit: trump.suit,
      trumpThreatLabels: assessment.trumpThreats.map((s) => seatLabels[s]),
    });
    setIntentWarning(assessment.warning);
    setIntentDetails(details);
  }
  function toggleRevealSeat(seat: Seat) {
    setReveal((r) => ({ ...r, [seat]: !r[seat] }));
  }


  function toggleSuitSelection(key: "voidTrackingSuits" | "suitCountPromptSuits", suit: Suit) {
    const selected = settings[key];
    update(key)(SUITS.filter((s) => s === suit ? !selected.includes(s) : selected.includes(s)));
  }

  function playCard(seat: Seat, card: CardT, confirmed = false) {
    if (isViewingHistory || phase.type !== "playing" || leadPromptActive || debugPrompt ||
        (!confirmed && pendingIntentCard) || !shownHands[seat] || !legalBySeat[seat].has(card.id)) return;
    if (!confirmed && shouldPromptWinIntent({
      context: { trick, trickNo, hands, trump, actualVoid }, card, seat, trickHistory,
      aiPlayMe: aiEnabled && aiPlayMe,
      settings: {
        enabled: winIntentPromptEnabled, minRank: winIntentMinRank,
        warnHonorsOnly: winIntentWarnHonorsOnly, warnTrump: winIntentWarnTrump,
      },
    })) {
      setPendingIntentCard(card);
      return;
    }
    clearQuestions();
    dispatch({ type: "play", expected: game, play: { seat, card } });
  }

  function resetTrickOnly() {
    if (isViewingHistory) return;
    clearQuestions();
    dispatch({ type: "resetTrick" });
  }

  function resumeFromHistory(index: number, step: number) {
    if (index < 0 || index >= trickHistory.length) return;
    const next = replayDeal(session, index, step);
    clearQuestions();
    setViewedTrickIndex(null);
    dispatch({ type: "replace", session: restoreDeal(next) });
  }

  useEffect(() => {
    if (typeof window === "undefined") return;
    const query = window.matchMedia("(any-hover: hover)");
    const update = () => setSupportsHover(query.matches);
    update();
    if (typeof query.addEventListener === "function") {
      query.addEventListener("change", update);
      return () => query.removeEventListener("change", update);
    }
    query.addListener(update);
    return () => query.removeListener(update);
  }, []);

  const togglePeekPrompt = (promptId: "bid" | "suit" | "void" | "intent") => {
    setPeekPrompt((current) => (current === promptId ? null : promptId));
  };

  const handlePeekToggle = (promptId: "bid" | "suit" | "void" | "intent") => {
    if (supportsHover) return;
    togglePeekPrompt(promptId);
  };

  const tableCard = (
    <TableCard
      seatLabels={seatLabels}
      displayHands={display.hands}
      displayTricksWon={display.tricksWon}
      displayTurn={display.turn}
      displayHandComplete={display.handComplete}
      displayTrick={display.trick}
      displayTrickWinner={displayTrickWinner}
      displayTrickNo={display.trickNo}
      trickNo={trickNo}
      bidDisplay={bidDisplay}
      bidResultDisplay={isViewingHistory ? null : bidResultDisplay}
      shownHands={shownHands}
      toggleRevealSeat={toggleRevealSeat}
      modeOpenHandVerify={modeOpenHandVerify}
      isViewingHistory={isViewingHistory}
      legalBySeat={legalBySeat}
      onPlayCard={playCard}
      suitOrder={suitOrder}
      sortAscending={sortAscending}
      canPlay={canPlay}
      suitStyleMode={suitStyleMode}
      awaitContinue={awaitContinue}
      handComplete={handComplete}
      canAdvance={canAdvance}
      onAdvanceTrick={() => dispatch({ type: "advance" })}
      trump={trump}
      trumpBroken={display.trumpBroken}
      onResetTrick={resetTrickOnly}
      promptOverlays={
        <PromptOverlays
          biddingActive={biddingActive}
          bidStateActive={!!bidState}
          biddingComplete={!!biddingComplete}
          currentBidder={activeBidder}
          bidInput={bidInput}
          setBidInput={setBidOverride}
          onSubmitBid={(bid) => bidState && dispatch({ type: "bid", seat: "Me", bid, expected: bidState })}
          suitCountPromptEnabled={suitCountPromptEnabled || debugPrompt === "suit"}
          suitCountPromptActive={suitCountPromptActive}
          suitCountPromptSuit={suitCountPromptSuit}
          suitCountAnswer={suitCountAnswer}
          setSuitCountAnswer={setSuitCountAnswer}
          suitCountMismatch={suitCountMismatch}
          setSuitCountMismatch={setSuitCountMismatch}
          onResumeSuitCount={resumeAfterSuitCountPrompt}
          onSkipSuitCount={dismissCount}
          trickHistory={trickHistory}
          suitStyleMode={suitStyleMode}
          supportsHover={supportsHover}
          peekPrompt={peekPrompt}
          onPeekToggle={handlePeekToggle}
          voidTrackingEnabled={voidTrackingEnabled || debugPrompt === "void"}
          leadPromptActive={leadPromptActive}
          leadPromptSuit={leadPromptSuit}
          leadPromptLeader={leadPromptLeader}
          leadSelections={leadSelections}
          leadMismatch={leadMismatch}
          leadWarning={leadWarning}
          onToggleLeadSelection={toggleLeadSelection}
          onResumeLeadPrompt={resumeAfterLeadPrompt}
          onSkipLeadPrompt={skipLeadPrompt}
          seatLabels={seatLabels}
          isResolving={isResolving}
          awaitContinue={awaitContinue}
          isViewingHistory={isViewingHistory}
          pendingIntentCard={pendingIntentCard}
          intentWarning={intentWarning}
          intentDetails={intentDetails}
          onIntentDecision={handleWinIntentDecision}
          onConfirmIntentPlay={confirmIntentPlay}
          onCancelIntentPrompt={clearQuestions}
        />
      }
    />
  );
  const settingsCard = (
    <SettingsCard
      modeOpenHandVerify={modeOpenHandVerify}
      setModeOpenHandVerify={update("modeOpenHandVerify")}
      voidTrackingEnabled={voidTrackingEnabled}
      setVoidTrackingEnabled={update("voidTrackingEnabled")}
      voidPromptOnlyWhenLeading={voidPromptOnlyWhenLeading}
      setVoidPromptOnlyWhenLeading={update("voidPromptOnlyWhenLeading")}
      voidTrackingSuits={voidTrackingSuits}
      toggleVoidTrackingSuit={(s) => toggleSuitSelection("voidTrackingSuits", s)}
      voidPromptSkipLowImpact={voidPromptSkipLowImpact}
      setVoidPromptSkipLowImpact={update("voidPromptSkipLowImpact")}
      voidPromptScope={voidPromptScope}
      setVoidPromptScope={update("voidPromptScope")}
      suitCountPromptEnabled={suitCountPromptEnabled}
      setSuitCountPromptEnabled={update("suitCountPromptEnabled")}
      suitCountPromptSuits={suitCountPromptSuits}
      toggleSuitCountPromptSuit={(s) => toggleSuitSelection("suitCountPromptSuits", s)}
      suitCountSkipSelfOffSuit={suitCountSkipSelfOffSuit}
      setSuitCountSkipSelfOffSuit={update("suitCountSkipSelfOffSuit")}
      winIntentPromptEnabled={winIntentPromptEnabled}
      setWinIntentPromptEnabled={(value) => { update("winIntentPromptEnabled")(value); if (!value && pendingIntentCard) clearQuestions(); }}
      winIntentMinRank={winIntentMinRank}
      setWinIntentMinRank={update("winIntentMinRank")}
      winIntentWarnHonorsOnly={winIntentWarnHonorsOnly}
      setWinIntentWarnHonorsOnly={update("winIntentWarnHonorsOnly")}
      winIntentWarnTrump={winIntentWarnTrump}
      setWinIntentWarnTrump={update("winIntentWarnTrump")}
      checkErrorsEnabled={checkErrorsEnabled}
      setCheckErrorsEnabled={update("checkErrorsEnabled")}
      aiEnabled={aiEnabled}
      setAiEnabled={update("aiEnabled")}
      aiMode={aiMode}
      setAiMode={(value) => configureOpening({ aiMode: value })}
      aiPlayMe={aiPlayMe}
      setAiPlayMe={update("aiPlayMe")}
      aiDelayInput={aiDelayInput}
      setAiDelayInput={setAiDelayInput}
      setAiDelayMs={update("aiDelayMs")}
      commitAiDelayInput={commitAiDelayInput}
      pauseBeforeNextTrick={pauseBeforeNextTrick}
      setPauseBeforeNextTrick={update("pauseBeforeNextTrick")}
      handInProgress={handInProgress}
      firstSeat={firstSeat}
      setFirstSeat={(value) => configureOpening({ firstSeat: value, firstSeatRandom: false })}
      firstSeatRandom={!imported && settings.firstSeatRandom}
      setFirstSeatRandom={(value) => configureOpening({ firstSeatRandom: value })}
      firstSeatLocked={firstSeatLocked}
      trump={rulesLocked ? settings.trump : trump}
      rulesLocked={rulesLocked}
      setTrump={configureTrump}
      suitOrderMode={suitOrderMode}
      setSuitOrderMode={update("suitOrderMode")}
      suitStyleMode={suitStyleMode}
      setSuitStyleMode={update("suitStyleMode")}
      sortAscending={sortAscending}
      setSortAscending={update("sortAscending")}
      seatLabelMode={seatLabelMode}
      setSeatLabelMode={update("seatLabelMode")}
      seatLabels={seatLabels}
      suits={SUITS}
    />
  );

  const trickHistoryCard = (
    <TrickHistoryCard
      trickHistory={trickHistory}
      viewedTrickIndex={viewedTrickIndex}
      viewedTrickStep={viewedTrickStep}
      setViewedTrickIndex={setViewedTrickIndex}
      setViewedTrickStep={setViewedTrickStep}
      historyPlaying={historyPlaying}
      setHistoryPlaying={setHistoryPlaying}
      resumeFromHistory={resumeFromHistory}
      seatLabels={seatLabels}
      isViewingHistory={isViewingHistory}
      trump={trump}
      suitStyleMode={suitStyleMode}
    />
  );

  const helpCard = <HelpCard />;
  const settingsPanel = (
    <SettingsPanel open={settingsOpen} onClose={() => update("settingsOpen")(false)}>
      {settingsCard}
    </SettingsPanel>
  );

  const openingHands = useMemo(() => dealNewHands(createRng(dealSeed)), [dealSeed]);
  const bidBreakdowns = useMemo(() => {
    return SEATS.reduce(
      (acc, seat) => {
        acc[seat] = buildBidBreakdown(openingHands[seat], trump);
        return acc;
      },
      {} as Record<Seat, ReturnType<typeof buildBidBreakdown>>
    );
  }, [openingHands, trump]);

  const snapshotTextPayload = () =>
    buildSnapshotText({
      aiMode,
      history: display.trickHistory,
      seed: dealSeed,
      trickNo: display.trickNo,
      leader: display.leader,
      turn: display.turn,
      trump,
      trumpBroken: display.trumpBroken,
      bids: bidState?.bids ?? { Left: null, Across: null, Right: null, Me: null },
      tricksWon: display.tricksWon,
      trick: display.trick,
      hands: display.hands,
      seatLabels,
      suitOrder,
      sortAscending,
    });

  const debugPanel = import.meta.env.DEV ? (
    <DebugPanel
      debugAutoPlay={debugAutoPlay}
      onToggleAutoPlay={() => {
        clearQuestions();
        setDebugAutoPlay((active) => !active);
      }}
      onShowVoidPrompt={() => { clearQuestions(); setDebugPrompt("void"); }}
      onShowSuitCountPrompt={() => { clearQuestions(); setDebugPrompt("suit"); }}
      onShowWinIntent={() => {
        setPendingIntentCard({ suit: "D", rank: 11, id: "D11" });
        setIntentWarning(null);
        setIntentDetails([]);
        setPeekPrompt(null);
      }}
      onShowWinIntentWarn={() => {
        setPendingIntentCard({ suit: "D", rank: 11, id: "D11" });
        setIntentWarning("This card can be beaten by a higher card");
        setIntentDetails(["Higher diamond(s): Q, K, A", "Trump possible: West, North"]);
        setPeekPrompt(null);
      }}
      onClearPrompts={() => {
        if (phase.type === "count") dismissCount();
        else resetVoidPrompt();
      }}
      buildSnapshotText={snapshotTextPayload}
      snapshotFileName={`trick-taking-trainer-${dealSeed}-trick-${display.trickNo}.txt`}
      onApplySnapshot={(deal) => replaceDeal(restoreDeal(deal), true)}
      seatLabels={seatLabels}
      mustBreak={trump.mustBreak}
      bidBreakdowns={bidBreakdowns}
      bidState={bidState}
      hands={openingHands}
      suitOrder={suitOrder}
      sortAscending={sortAscending}
      suitStyleMode={suitStyleMode}
      trump={trump}
    />
  ) : null;

  return (
    <div className="min-h-screen bg-background p-3 sm:p-6">
      <div className="mx-auto max-w-6xl space-y-4 sm:space-y-6">
        <HeaderBar
          darkMode={darkMode}
          onToggleDarkMode={() => update("darkMode")(!darkMode)}
          settingsOpen={settingsOpen}
          onToggleSettings={() => update("settingsOpen")(!settingsOpen)}
          onResetHand={() => replaceDeal(startDeal(dealSeed, firstSeat, aiMode, trump), imported)}
          onNewHand={() => resetForDeal(Math.floor(Math.random() * 1_000_000_000))}
          seedInput={seedInput}
          seedHistory={seedHistory}
          onSeedInputChange={setSeedInput}
          onApplySeed={applySeedFromInput}
          onClearSeedError={() => setSeedError(null)}
          seedError={seedError}
          shareError={shareError}
          onCopyShareLink={copyShareLink}
        />

        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-6 min-[750px]:grid-cols-[minmax(0,1fr)_auto] min-[750px]:gap-1">
            {tableCard}
            <div className="h-full w-full min-[750px]:w-[330px] min-[750px]:justify-self-end">
              {trickHistoryCard}
            </div>
          </div>
          <div className="w-full">{helpCard}</div>
        </div>
      </div>
      {debugPanel}
      {settingsPanel}
    </div>
  );
}
