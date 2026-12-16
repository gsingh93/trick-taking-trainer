// @vitest-environment jsdom
import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encodeSharePayload } from "@/debug/share";
import { startDeal } from "@/engine/session";
import { SETTINGS_KEY, loadSettings, type Settings } from "@/state/settings";
import App from "../App";

beforeEach(() => {
  vi.useFakeTimers();
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    clear: () => storage.clear(),
  });
  vi.stubGlobal("matchMedia", () => ({
    matches: false, addEventListener() {}, removeEventListener() {},
  }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function mount(options: Partial<Settings> = {}) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify({
    dealSeed: 1, settingsOpen: true, aiDelayMs: 100, voidTrackingEnabled: false, ...options,
  }));
  render(<StrictMode><App /></StrictMode>);
}

const click = (label: string) => fireEvent.click(screen.getByText(label));
const tick = (n = 1) => {
  for (let i = 0; i < n; i++) act(() => { vi.advanceTimersByTime(100); });
};
const advance = () => fireEvent.click(screen.getByLabelText("Continue to next trick"));
const toggle = (label: string) => fireEvent.click(screen.getByLabelText(label));

function playToCount() {
  mount({ dealSeed: 591545365, suitCountPromptEnabled: true });
  click("Bid");
  tick(3);
  for (const card of ["2♣", "3♥", "5♥"]) {
    click(card);
    tick(4);
    advance();
    tick(3);
  }
  click("10♥");
}

describe("live table", () => {
  it.each(["Suit count prompt", "Suit count suits ♥", "Skip"])("continues once after %s", (label) => {
    playToCount();
    tick();
    expect(screen.getByLabelText("Remaining cards")).toBeTruthy();
    click("Trick 1");
    expect(screen.queryByLabelText("Remaining cards")).toBeNull();
    click("Return to live");
    expect(screen.getByLabelText("Remaining cards")).toBeTruthy();
    if (label === "Skip") click(label);
    else toggle(label);
    expect(screen.getByText("Trick 5")).toBeTruthy();
    click("K♥");
    expect(screen.getByText("1/4")).toBeTruthy();
    expect(screen.queryByText("5/4")).toBeNull();
  });

  it("honors changes made before resolution and keeps form keys out of the table shortcut", () => {
    playToCount();
    toggle("Suit count prompt");
    tick();
    expect(screen.queryByLabelText("Remaining cards")).toBeNull();
    fireEvent.keyDown(screen.getByLabelText("AI delay (ms)"), { key: "Enter" });
    expect(screen.getByLabelText("Continue to next trick")).toBeTruthy();
    fireEvent.keyDown(document.body, { key: " " });
    expect(screen.getByText("Trick 5")).toBeTruthy();
  });

  it("cancels stale timers and preserves the active trump rules until New hand", () => {
    mount();
    click("Bid");
    tick(3);
    click("Q♠");
    tick(3);
    expect(screen.getByText("4/4")).toBeTruthy();
    toggle("Trump enabled");
    expect(screen.getByText("No trump")).toBeTruthy();
    click("Reset trick");
    tick(5);
    expect(screen.getByText("0/4")).toBeTruthy();
    expect(screen.getByText("No completed tricks yet")).toBeTruthy();
    click("Reset hand");
    expect(screen.getByText("No trump")).toBeTruthy();
    click("New hand");
    expect(screen.getByText("Trump ♠ (unbroken)")).toBeTruthy();
  });

  it("completes a hand with no pauses, missing points or fourteenth trick", () => {
    mount({ aiPlayMe: true, pauseBeforeNextTrick: false });
    click("Bid");
    tick(70);
    expect(screen.getAllByText(/^Winner: /)).toHaveLength(13);
    expect(screen.getAllByText(/^(Made|Missed)$/)).toHaveLength(4);
    expect(screen.queryByText("Trick 14")).toBeNull();
    expect(screen.queryByLabelText("Continue to next trick")).toBeNull();
  });

  it("loads an opening from a link without overwriting preferences", () => {
    const shared = startDeal(59, "Across", "random", { enabled: true, suit: "D", mustBreak: false });
    window.history.replaceState(null, "", "/#state=" + encodeSharePayload({ ...shared, v: 1 }));
    mount({ aiEnabled: false, aiMode: "bidding", firstSeat: "Me", modeOpenHandVerify: true });
    expect(screen.queryByText("Enter your bid")).toBeNull();
    expect(screen.getByLabelText("First leader").textContent).toBe("North");
    expect(screen.getByLabelText("AI mode").textContent).toBe("Random");
    expect(screen.getByText("Trump ♦")).toBeTruthy();
    expect(screen.getByDisplayValue("59")).toBeTruthy();
    expect(loadSettings(SETTINGS_KEY)).toMatchObject({ firstSeat: "Me", aiMode: "bidding", dealSeed: 1 });
    click("New hand");
    expect(screen.getByText("Enter your bid")).toBeTruthy();
    expect(window.location.hash).toBe("");
  });

  it("recovers from invalid links and invalid seed input", () => {
    window.history.replaceState(null, "", "/#state=invalid");
    mount();
    expect(screen.getByRole("alert").textContent).toMatch(/invalid/);
    const seed = screen.getByLabelText("Seed");
    fireEvent.change(seed, { target: { value: "1.5" } });
    click("Apply");
    expect(screen.getByText(/Enter a whole number/)).toBeTruthy();
    fireEvent.change(seed, { target: { value: "22" } });
    click("Apply");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(loadSettings(SETTINGS_KEY).dealSeed).toBe(22);
  });
});

it("keeps a manually selected zero bid when the AI suggests three", () => {
  mount({ aiPlayMe: true, settingsOpen: false });
  const input = screen.getByLabelText("Your bid");
  expect(input.textContent).toBe("3");
  fireEvent.keyDown(input, { key: "0" });
  expect(input.textContent).toBe("0");
  click("Bid");
  tick(3);
  expect(screen.getByText("South").textContent).toContain("(0/0)");
});

it("copies and reopens an unresolved trick with its point and correct leader", async () => {
  const writeText = vi.fn<(url: string) => Promise<void>>().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  try {
    mount();
    click("Bid");
    tick(3);
    click("Q♠");
    tick(3);
    await act(async () => { toggle("Copy share link"); });
    const [url] = writeText.mock.calls[0];
    cleanup();
    window.history.replaceState(null, "", url);
    mount({ aiEnabled: false });
    expect(screen.getByText("Winner: West")).toBeTruthy();
    advance();
    expect(screen.getByText("Trick 2")).toBeTruthy();
    expect(screen.getAllByText("Winner: West")).toHaveLength(1);
    expect(screen.getByText("Reset trick").closest("button")?.disabled).toBe(true);
  } finally {
    Reflect.deleteProperty(navigator, "clipboard");
  }
});

it("keeps a live intent decision while reviewing a previous trick", () => {
  mount({ winIntentPromptEnabled: true, settingsOpen: false });
  click("Bid");
  tick(3);
  click("A♦");
  tick(4);
  advance();
  click("J♥");
  const question = "Do you intend to win this trick?";
  expect(screen.getByText(question)).toBeTruthy();
  click("Trick 1");
  expect(screen.queryByText(question)).toBeNull();
  click("Return to live");
  click("Yes");
  expect(screen.getByText("This card can be beaten by a higher card")).toBeTruthy();
  click("Play");
  expect(screen.getByText("1/4")).toBeTruthy();
});

it("continues manual play after a fourth-card delay with the settings panel closed", () => {
  mount({ settingsOpen: false, aiMode: "random", aiEnabled: false, modeOpenHandVerify: true });
  for (const card of ["Q♠", "8♠", "9♠", "K♠"]) click(card);
  expect(screen.queryByLabelText("Continue to next trick")).toBeNull();
  tick();
  advance();
  expect(screen.getByText("Trick 2")).toBeTruthy();
  expect(screen.getByText("Winner: East")).toBeTruthy();
  expect(screen.getByText("Reset trick").closest("button")?.disabled).toBe(true);
});
