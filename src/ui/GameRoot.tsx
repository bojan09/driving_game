"use client";

import { useEffect, useRef, useState } from "react";
import { Game } from "@/game/core/Game";
import { GameContext, useGame, useGameState } from "./GameContext";
import Hud from "./Hud";
import Controls from "./Controls";
import { ActivitiesPanel, CharacterPanel, GaragePanel, MapPanel, SettingsPanel } from "./panels";
import { LoadingScreen, MainMenu, PauseMenu, ResultOverlay, RotateHint, Toasts } from "./overlays";

declare global {
  interface Window {
    __game?: Game;
  }
}

export default function GameRoot() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [game, setGame] = useState<Game | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);

  useEffect(() => {
    // One engine per effect run, so React StrictMode's mount/unmount/mount
    // in development disposes the first instance cleanly instead of reusing it.
    const g = new Game();
    let disposed = false;
    window.__game = g;
    void Promise.resolve().then(() => !disposed && setGame(g));
    g.boot(canvasRef.current!).catch((e: unknown) => {
      console.error(e);
      if (!disposed) setFatal(e instanceof Error ? e.message : String(e));
    });
    return () => {
      disposed = true;
      g.dispose();
      if (window.__game === g) delete window.__game;
    };
  }, []);

  return (
    <div className="fixed inset-0 overflow-hidden bg-[#0b1220] text-white">
      <canvas ref={canvasRef} className="absolute inset-0 block h-full w-full touch-none" />
      {fatal ? (
        <FatalError message={fatal} />
      ) : (
        game && (
          <GameContext.Provider value={game}>
            <Layers />
          </GameContext.Provider>
        )
      )}
    </div>
  );
}

function Layers() {
  const { phase, panel, error } = useGameState();
  const game = useGame();
  if (error) return <FatalError message={error} />;
  if (phase === "boot" || phase === "loading") return <LoadingScreen />;
  return (
    <>
      {phase === "menu" && panel === "none" && <MainMenu />}
      {(phase === "playing" || phase === "paused") && (
        <>
          <Hud />
          {phase === "playing" && panel === "none" && <Controls />}
          {phase === "paused" && panel === "none" && <PauseMenu />}
          <ResultOverlay />
        </>
      )}
      {panel === "garage" && <GaragePanel />}
      {panel === "character" && <CharacterPanel />}
      {panel === "activities" && <ActivitiesPanel />}
      {panel === "settings" && <SettingsPanel />}
      {panel === "map" && <MapPanel />}
      <Toasts />
      <RotateHint />
      <span className="sr-only" aria-live="polite">{game ? phase : ""}</span>
    </>
  );
}

function FatalError({ message }: { message: string }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-[#0b1220]/95 p-6">
      <div className="max-w-md text-center">
        <h1 className="mb-2 text-2xl font-black">Something went wrong</h1>
        <p className="mb-4 text-white/70">Solenne Bay needs WebGL and WebAssembly. Try an up-to-date Chrome, Edge, Firefox or Safari.</p>
        <pre className="mb-4 max-h-40 overflow-auto rounded-xl bg-white/5 p-3 text-left text-xs text-rose-200">{message}</pre>
        <button onClick={() => window.location.reload()} className="rounded-xl bg-sky-500 px-5 py-2.5 font-bold">
          Reload
        </button>
      </div>
    </div>
  );
}
