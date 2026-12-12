"use client";

import { createContext, useContext, useSyncExternalStore } from "react";
import type { Game } from "@/game/core/Game";
import { initialUiState, type GameUiState } from "@/game/core/store";

export const GameContext = createContext<Game | null>(null);

export function useGame(): Game {
  const g = useContext(GameContext);
  if (!g) throw new Error("useGame outside GameContext");
  return g;
}

/** Subscribe to the whole UI state (components pick what they need; updates are throttled by the engine). */
export function useGameState(): GameUiState {
  const g = useContext(GameContext);
  return useSyncExternalStore(
    g ? g.store.subscribe : noopSubscribe,
    g ? g.store.get : getInitial,
    getInitial,
  );
}

const noopSubscribe = () => () => {};
const getInitial = () => initialUiState;
