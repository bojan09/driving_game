"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import gsap from "gsap";
import { useGame, useGameState } from "./GameContext";
import { Btn, Pill } from "./Panel";
import { IconCar, IconGear, IconMap, IconTrophy, IconUser } from "./icons";
import { levelFromXp } from "@/game/progression";
import type { Toast } from "@/game/core/store";

// ------------------------------------------------------------------ Loading

export function LoadingScreen() {
  const { loading } = useGameState();
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-b from-[#0b1220] via-[#10345a] to-[#1b6a8f]">
      <Logo />
      <div className="mt-10 h-2 w-64 overflow-hidden rounded-full bg-white/15">
        <div className="h-full rounded-full bg-gradient-to-r from-sky-400 to-amber-300 transition-[width] duration-300" style={{ width: `${Math.round(loading.progress * 100)}%` }} />
      </div>
      <div className="mt-3 text-sm font-semibold text-white/70">{loading.label}…</div>
    </div>
  );
}

function Logo({ small }: { small?: boolean }) {
  return (
    <div className="text-center text-shadow">
      <div className={`font-black tracking-tight ${small ? "text-4xl sm:text-5xl" : "text-5xl sm:text-6xl"}`}>
        <span className="bg-gradient-to-b from-amber-200 to-orange-400 bg-clip-text text-transparent">SOLENNE</span>{" "}
        <span className="bg-gradient-to-b from-sky-200 to-sky-500 bg-clip-text text-transparent">BAY</span>
      </div>
      <div className="mt-1 text-xs font-bold uppercase tracking-[0.35em] text-white/70">Open world driving</div>
    </div>
  );
}

// ------------------------------------------------------------------ Main menu

function MenuItem({ label, sub, onClick, primary, icon }: { label: string; sub?: string; onClick: () => void; primary?: boolean; icon?: React.ReactNode }) {
  return (
  <button
    onClick={onClick}
    className={`menu-item flex w-full items-center gap-3 rounded-2xl px-5 py-3 text-left transition active:scale-[0.98] ${primary ? "bg-gradient-to-r from-sky-500 to-cyan-400 shadow-lg shadow-sky-500/30" : "glass hover:bg-white/15"}`}
  >
    {icon && <span className="opacity-90">{icon}</span>}
    <span>
      <span className="block text-lg font-black">{label}</span>
      {sub && <span className="block text-xs font-semibold text-white/70">{sub}</span>}
    </span>
  </button>
  );
}

export function MainMenu() {
  const game = useGame();
  const { hasSave, save } = useGameState();
  const [confirmNew, setConfirmNew] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const ctx = gsap.context(() => {
      gsap.from(".menu-item", { x: -30, opacity: 0, stagger: 0.05, duration: 0.45, ease: "power2.out" });
    }, ref);
    return () => ctx.revert();
  }, []);
  const level = save ? levelFromXp(save.xp) : 1;
  return (
    <div ref={ref} className="safe-pad absolute inset-0 flex items-center bg-gradient-to-r from-[#0b1220]/85 via-[#0b1220]/40 to-transparent">
      <div className="flex w-full max-w-sm flex-col gap-2.5 px-6">
        <div className="menu-item mb-4">
          <Logo small />
        </div>
        {hasSave && save && <MenuItem primary label="Continue" sub={`${save.playerName} · Level ${level} · ${save.credits.toLocaleString()} cr`} onClick={() => game.play(false)} />}
        {!confirmNew ? (
          <MenuItem primary={!hasSave} label={hasSave ? "New game" : "Explore the world"} sub={hasSave ? "Start over from the beginning" : "Free roam Solenne Bay"} onClick={() => (hasSave ? setConfirmNew(true) : game.play(true))} />
        ) : (
          <div className="menu-item glass flex flex-col gap-2 rounded-2xl p-4">
            <div className="text-sm font-bold">Start over? Your current progress will be replaced.</div>
            <div className="flex gap-2">
              <Btn tone="danger" onClick={() => game.play(true)}>Yes, new game</Btn>
              <Btn tone="ghost" onClick={() => setConfirmNew(false)}>Cancel</Btn>
            </div>
          </div>
        )}
        <div className="grid grid-cols-2 gap-2.5">
          <MenuItem icon={<IconCar size={22} />} label="Garage" onClick={() => game.openPanel("garage")} />
          <MenuItem icon={<IconUser size={22} />} label="Character" onClick={() => game.openPanel("character")} />
          <MenuItem icon={<IconTrophy size={22} />} label="Activities" onClick={() => game.openPanel("activities")} />
          <MenuItem icon={<IconGear size={22} />} label="Settings" onClick={() => game.openPanel("settings")} />
        </div>
        <p className="menu-item mt-3 text-xs text-white/50">
          Free & open source. Progress saves in this browser.{" "}
          <span className="hidden sm:inline">Keyboard: WASD / arrows, Shift boost, Space handbrake, E interact.</span>
        </p>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Pause

export function PauseMenu() {
  const game = useGame();
  const { save, region, clock } = useGameState();
  return (
    <div className="safe-pad absolute inset-0 z-30 flex items-center justify-center bg-[#0b1220]/60 backdrop-blur-sm">
      <div className="glass-strong flex w-full max-w-xs flex-col gap-2.5 rounded-3xl p-5">
        <div className="mb-1 text-center">
          <div className="text-2xl font-black">Paused</div>
          <div className="text-xs text-white/60">{region} · {clock}</div>
        </div>
        <Btn onClick={() => game.resume()}>Resume</Btn>
        <div className="grid grid-cols-2 gap-2">
          <Btn tone="ghost" onClick={() => game.openPanel("map")}><span className="flex items-center justify-center gap-1.5"><IconMap size={16} />Map</span></Btn>
          <Btn tone="ghost" onClick={() => game.openPanel("garage")}><span className="flex items-center justify-center gap-1.5"><IconCar size={16} />Garage</span></Btn>
          <Btn tone="ghost" onClick={() => game.openPanel("activities")}><span className="flex items-center justify-center gap-1.5"><IconTrophy size={16} />Activities</span></Btn>
          <Btn tone="ghost" onClick={() => game.openPanel("character")}><span className="flex items-center justify-center gap-1.5"><IconUser size={16} />Character</span></Btn>
        </div>
        <Btn tone="ghost" onClick={() => game.openPanel("settings")}>Settings</Btn>
        <Btn tone="ghost" onClick={() => game.quitToMenu()}>Save & quit to title</Btn>
        {save && <div className="text-center text-xs text-white/50">Saved automatically · {save.credits.toLocaleString()} cr</div>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Result

export function ResultOverlay() {
  const game = useGame();
  const { result } = useGameState();
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!result || !ref.current) return;
    const t = gsap.fromTo(ref.current, { scale: 0.85, opacity: 0, y: 20 }, { scale: 1, opacity: 1, y: 0, duration: 0.45, ease: "back.out(1.6)" });
    return () => {
      t.kill();
    };
  }, [result]);
  if (!result) return null;
  return (
    <div className="safe-pad absolute inset-0 z-30 flex items-center justify-center bg-[#0b1220]/50">
      <div ref={ref} className="glass-strong w-full max-w-sm rounded-3xl p-6 text-center">
        {result.medal && (
          <div className="mb-2">
            <Pill tone={result.medal}>{result.medal} medal</Pill>
          </div>
        )}
        <div className="mb-3 text-2xl font-black">{result.title}</div>
        <div className="mb-4 flex flex-col gap-1 text-sm text-white/80">
          {result.lines.map((l, i) => (
            <div key={i}>{l}</div>
          ))}
        </div>
        {(result.credits > 0 || result.xp > 0) && (
          <div className="mb-5 flex justify-center gap-4 text-lg font-black">
            <span className="text-emerald-300">+{result.credits.toLocaleString()} cr</span>
            <span className="text-sky-300">+{result.xp} XP</span>
          </div>
        )}
        <Btn onClick={() => game.dismissResult()}>Continue</Btn>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Toasts

const TOAST_TONE: Record<Toast["kind"], string> = {
  info: "border-white/20",
  reward: "border-emerald-400/70",
  level: "border-amber-300/80",
  discover: "border-sky-400/70",
};

function ToastItem({ t }: { t: Toast }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const tw = gsap.from(ref.current, { y: -16, opacity: 0, duration: 0.35, ease: "power2.out" });
    return () => {
      tw.kill();
    };
  }, []);
  return (
    <div ref={ref} className={`glass-strong rounded-2xl border-l-4 px-4 py-2.5 text-center shadow-lg ${TOAST_TONE[t.kind]}`}>
      <div className="text-sm font-black">{t.title}</div>
      {t.body && <div className="text-xs text-white/75">{t.body}</div>}
    </div>
  );
}

export function Toasts() {
  const { toasts } = useGameState();
  return (
    <div className="pointer-events-none absolute left-1/2 top-16 z-40 flex w-[min(92vw,26rem)] -translate-x-1/2 flex-col gap-2 sm:top-20">
      {toasts.map((t) => (
        <ToastItem key={t.id} t={t} />
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ Rotate hint

export function RotateHint() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(orientation: portrait) and (pointer: coarse)");
    const update = () => setShow(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  if (!show) return null;
  return (
    <div className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-[#0b1220]/95 p-8 text-center">
      <svg viewBox="0 0 64 64" className="h-20 w-20 animate-pulse text-sky-300" fill="none" stroke="currentColor" strokeWidth="3">
        <rect x="20" y="8" width="24" height="44" rx="4" />
        <path d="M10 44 A24 24 0 0 0 30 58" strokeLinecap="round" />
        <path d="M26 54 L30 58 L26 62" strokeLinecap="round" />
      </svg>
      <div className="text-xl font-black">Rotate your device</div>
      <div className="text-sm text-white/70">Solenne Bay plays best in landscape.</div>
    </div>
  );
}
