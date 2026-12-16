import type { Opp } from "@/engine/types";

export type VoidSelections = Record<Opp, boolean>;

export const createVoidSelections = (): VoidSelections => ({
  Left: false,
  Across: false,
  Right: false,
});
