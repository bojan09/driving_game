"use client";

import { useEffect, useRef } from "react";
import gsap from "gsap";
import { useGame, useGameState } from "./GameContext";
import Minimap from "./Minimap";
import { IconCar, IconClose, IconCoin, IconMap, IconPause, IconStar, IconTrophy, IconUser } from "./icons";
import { levelFromXp, levelProgress } from "@/game/progression";
import { fmt } from "@/game/activities/ActivityManager";

export default function Hud() {
  const game = useGame();
  const s = useGameState();
  const save = s.save;
  const level = save ? levelFromXp(save.xp) : 1;
  const progress = save ? levelProgress(save.xp) : 0;
  const creditsRef = useRef<HTMLSpanElement>(null);
  const prevCredits = useRef(save?.credits ?? 0);

  // Animate the credits counter when it changes.
  useEffect(() => {
    if (!save || !creditsRef.current) return;
    const from = { v: prevCredits.current };
    prevCredits.current = save.credits;
    const tween = gsap.to(from, {
      v: save.credits,
      duration: 0.8,
      ease: "power2.out",
      onUpdate: () => {
        if (creditsRef.current) creditsRef.current.textContent = Math.round(from.v).toLocaleString();
      },
    });
    gsap.fromTo(creditsRef.current, { scale: 1.25 }, { scale: 1, duration: 0.5, ease: "back.out(3)" });
    return () => {
      tween.kill();
    };
  }, [save?.credits, save]);

  return (
    <div className="pointer-events-none absolute inset-0 safe-pad flex flex-col">
      {/* Top row */}
      <div className="flex items-start justify-between gap-3">
        <div className="pointer-events-auto flex flex-col items-start gap-2">
          <Minimap game={game} onOpen={() => game.openPanel("map")} />
          <div className="glass rounded-full px-3 py-1 text-xs font-semibold text-white/90 text-shadow">
            {s.region} · {s.clock}
          </div>
        </div>

        <div className="flex flex-1 flex-col items-center gap-2">
          {s.activity ? (
            <div className="glass pointer-events-auto flex items-center gap-3 rounded-2xl px-4 py-2 text-shadow">
              <IconTrophy size={22} className="text-[var(--color-gold)]" />
              <div className="leading-tight">
                <div className="text-sm font-bold sm:text-base">{s.activity.title}</div>
                <div className="text-xs text-white/75">
                  {s.activity.detail}
                  {s.activity.progress ? ` · ${s.activity.progress}` : ""}
                </div>
              </div>
              {s.activity.timer !== undefined && <div className="min-w-[4.5rem] text-right font-mono text-lg font-bold tabular-nums">{fmt(s.activity.timer)}</div>}
              <button aria-label="Quit activity" className="ml-1 rounded-full bg-white/10 p-1.5 hover:bg-white/20" onClick={() => game.abortActivity()}>
                <IconClose size={16} />
              </button>
            </div>
          ) : s.hint ? (
            <button className="glass pointer-events-auto flex items-center gap-2 rounded-2xl px-4 py-2 text-shadow" onClick={() => game.openPanel("activities")}>
              <IconTrophy size={20} className="text-[var(--color-gold)]" />
              <div className="text-left leading-tight">
                <div className="text-sm font-bold">{s.hint.title}</div>
                <div className="text-xs text-white/75">{(s.hint.distance / 1000).toFixed(1)} km</div>
              </div>
            </button>
          ) : null}
        </div>

        <div className="pointer-events-auto flex items-center gap-2">
          <div className="glass flex items-center gap-1.5 rounded-full px-3 py-1.5 font-bold text-shadow">
            <IconCoin size={20} className="text-[var(--color-go)]" />
            <span ref={creditsRef} className="inline-block tabular-nums">
              {save?.credits.toLocaleString()}
            </span>
          </div>
          <button onClick={() => game.openPanel("character")} aria-label={`Level ${level}, ${Math.round(progress * 100)}% to next level`} className="glass relative flex items-center gap-1.5 overflow-hidden rounded-full px-3 py-1.5 font-bold text-shadow">
            <IconStar size={18} className="text-[var(--color-gold)]" />
            Lv. {level}
            <span className="absolute inset-x-2 bottom-0.5 h-[3px] overflow-hidden rounded-full bg-black/40">
              <span className="block h-full rounded-full bg-gradient-to-r from-sky-400 to-cyan-300 transition-[width] duration-700" style={{ width: `${Math.round(progress * 100)}%` }} />
            </span>
          </button>
          <button aria-label="Pause" onClick={() => game.pause()} className="glass rounded-full p-2.5 hover:bg-white/15">
            <IconPause size={20} />
          </button>
        </div>
      </div>

      {s.activity?.countdown !== undefined && (
        <div key={s.activity.countdown} className="pointer-events-none absolute inset-0 grid place-items-center">
          <Countdown value={s.activity.countdown} />
        </div>
      )}

      {s.fps > 0 && save?.settings.showFps && (
        <div className="absolute right-3 top-[4.2rem] rounded bg-black/50 px-2 py-0.5 font-mono text-xs">
          {s.fps} fps · {Math.round(s.renderScale * 100)}%
        </div>
      )}
    </div>
  );
}

function Countdown({ value }: { value: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current) gsap.fromTo(ref.current, { scale: 2.2, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.45, ease: "back.out(2)" });
  }, [value]);
  return (
    <div ref={ref} className="text-[22vh] font-black leading-none text-white drop-shadow-[0_6px_20px_rgba(0,0,0,0.6)]">
      {value}
    </div>
  );
}

/** Bottom dock with quick menu buttons (as in the HUD mock-up). */
export function Dock() {
  const game = useGame();
  const items = [
    { label: "Garage", icon: <IconCar size={22} />, on: () => game.openPanel("garage") },
    { label: "Map", icon: <IconMap size={22} />, on: () => game.openPanel("map") },
    { label: "Activities", icon: <IconTrophy size={22} />, on: () => game.openPanel("activities") },
    { label: "Character", icon: <IconUser size={22} />, on: () => game.openPanel("character") },
  ];
  return (
    <nav className="glass pointer-events-auto flex rounded-2xl px-1">
      {items.map((it) => (
        <button key={it.label} onClick={it.on} className="flex min-w-[4.2rem] flex-col items-center gap-0.5 rounded-xl px-2 py-1.5 text-[11px] font-semibold text-white/90 hover:bg-white/10 active:scale-95">
          {it.icon}
          {it.label}
        </button>
      ))}
    </nav>
  );
}
