"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useGame, useGameState } from "./GameContext";
import { Dock } from "./Hud";
import { IconBolt, IconCamera, IconCar, IconDrift, IconJump, IconLeft, IconReset, IconRight, IconRun } from "./icons";

type TouchKey = "left" | "right" | "throttle" | "brake" | "handbrake" | "boost" | "jump" | "sprint";

/** Press-and-hold button that writes straight into the input layer (no React state on the hot path). */
function HoldButton({ k, className, children, label }: { k: TouchKey; className: string; children: ReactNode; label: string }) {
  const game = useGame();
  const ref = useRef<HTMLButtonElement>(null);
  const set = (v: boolean) => {
    game.input.setTouch(k, v);
    ref.current?.setAttribute("data-active", v ? "1" : "0");
  };
  useEffect(() => () => game.input.setTouch(k, false), [game, k]);
  return (
    <button
      ref={ref}
      aria-label={label}
      className={`touch-none select-none transition-transform data-[active=1]:scale-95 data-[active=1]:brightness-125 ${className}`}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        game.audio.unlock();
        set(true);
      }}
      onPointerUp={() => set(false)}
      onPointerCancel={() => set(false)}
      onLostPointerCapture={() => set(false)}
      onContextMenu={(e) => e.preventDefault()}
    >
      {children}
    </button>
  );
}

function Joystick() {
  const game = useGame();
  const knob = useRef<HTMLDivElement>(null);
  const base = useRef<HTMLDivElement>(null);
  const active = useRef<number | null>(null);
  const update = (cx: number, cy: number) => {
    const r = base.current!.getBoundingClientRect();
    const R = r.width / 2;
    let dx = cx - (r.left + R);
    let dy = cy - (r.top + R);
    const len = Math.hypot(dx, dy);
    if (len > R) {
      dx = (dx / len) * R;
      dy = (dy / len) * R;
    }
    knob.current!.style.transform = `translate(${dx}px, ${dy}px)`;
    game.input.setMove(dx / R, -dy / R);
  };
  const reset = () => {
    active.current = null;
    if (knob.current) knob.current.style.transform = "translate(0,0)";
    game.input.setMove(0, 0);
  };
  useEffect(() => reset, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div
      ref={base}
      className="relative h-[clamp(110px,26vh,170px)] w-[clamp(110px,26vh,170px)] touch-none rounded-full border-2 border-white/30 bg-black/25 backdrop-blur-sm"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        active.current = e.pointerId;
        update(e.clientX, e.clientY);
      }}
      onPointerMove={(e) => e.pointerId === active.current && update(e.clientX, e.clientY)}
      onPointerUp={reset}
      onPointerCancel={reset}
    >
      <div ref={knob} className="absolute left-1/2 top-1/2 -ml-[22%] -mt-[22%] h-[44%] w-[44%] rounded-full border-2 border-white/70 bg-white/35 shadow-lg" />
    </div>
  );
}

function Speedometer({ speed, gear, boost }: { speed: number; gear: number; boost: number }) {
  const max = 260;
  const frac = Math.min(1, speed / max);
  const R = 52;
  const start = Math.PI * 0.8;
  const sweep = Math.PI * 1.4;
  const arc = (f: number) => {
    const a0 = start;
    const a1 = start + sweep * f;
    const x0 = 60 + Math.cos(a0) * R;
    const y0 = 60 + Math.sin(a0) * R;
    const x1 = 60 + Math.cos(a1) * R;
    const y1 = 60 + Math.sin(a1) * R;
    return `M ${x0} ${y0} A ${R} ${R} 0 ${sweep * f > Math.PI ? 1 : 0} 1 ${x1} ${y1}`;
  };
  return (
    <div className="relative h-[clamp(96px,22vh,140px)] w-[clamp(96px,22vh,140px)]">
      <svg viewBox="0 0 120 120" className="h-full w-full drop-shadow-[0_3px_8px_rgba(0,0,0,0.5)]">
        <circle cx="60" cy="60" r="58" fill="rgba(10,15,26,0.6)" />
        <path d={arc(1)} stroke="rgba(255,255,255,0.18)" strokeWidth="7" fill="none" strokeLinecap="round" />
        <path d={arc(frac)} stroke="url(#spd)" strokeWidth="7" fill="none" strokeLinecap="round" />
        <circle cx="60" cy="60" r="44" fill="none" stroke="rgba(76,195,255,0.25)" strokeWidth="3" strokeDasharray={`${boost * 276} 276`} transform="rotate(-90 60 60)" />
        <defs>
          <linearGradient id="spd" x1="0" x2="1">
            <stop offset="0" stopColor="#4cc3ff" />
            <stop offset="0.7" stopColor="#ffd23f" />
            <stop offset="1" stopColor="#ff4b3a" />
          </linearGradient>
        </defs>
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center leading-none">
        <span className="text-[clamp(22px,5.5vh,36px)] font-black tabular-nums">{speed}</span>
        <span className="mt-0.5 text-[10px] font-bold text-white/70">KM/H</span>
        <span className="mt-1 rounded bg-white/15 px-1.5 text-xs font-bold">{gear === -1 ? "R" : gear === 0 ? "N" : gear}</span>
      </div>
    </div>
  );
}

function ContextButton() {
  const game = useGame();
  const { prompt } = useGameState();
  if (!prompt) return null;
  return (
    <button
      onClick={() => game.interact()}
      className="pointer-events-auto flex items-center gap-2 rounded-full border-2 border-white/80 bg-[rgba(14,20,32,0.7)] py-2 pl-2 pr-4 font-bold shadow-xl backdrop-blur active:scale-95"
    >
      <span className="grid h-10 w-10 place-items-center rounded-full bg-white text-[#0b1220]">
        <IconCar size={22} />
      </span>
      <span className="text-sm text-shadow">{prompt.label}</span>
      <kbd className="ml-1 hidden rounded bg-white/15 px-1.5 text-[11px] font-semibold text-white/70 [@media(pointer:fine)]:inline">E</kbd>
    </button>
  );
}

export default function Controls() {
  const game = useGame();
  const s = useGameState();
  const [touch, setTouch] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(pointer: coarse)");
    const upd = () => setTouch(mq.matches || game.input.lastDevice === "touch");
    upd();
    mq.addEventListener("change", upd);
    const onTouch = () => setTouch(true);
    window.addEventListener("touchstart", onTouch, { once: true });
    return () => {
      mq.removeEventListener("change", upd);
      window.removeEventListener("touchstart", onTouch);
    };
  }, [game]);
  const driving = s.mode === "drive";
  const tilt = s.save?.settings.steering === "tilt";

  return (
    <div className="pointer-events-none absolute inset-0 safe-pad">
      {/* Context action: right side, above the driving cluster (thumb reach, never over the car) */}
      <div className={`absolute right-[max(16px,env(safe-area-inset-right))] ${driving ? (touch ? "bottom-[calc(clamp(96px,26vh,150px)+6.5rem)]" : "bottom-[15.5rem]") : touch ? "bottom-[8.5rem]" : "bottom-24"}`}>
        <ContextButton />
      </div>
      <div className="absolute bottom-[max(10px,env(safe-area-inset-bottom))] left-1/2 hidden -translate-x-1/2 sm:block">
        <Dock />
      </div>

      {touch && !driving && (
        <>
          <div className="pointer-events-auto absolute bottom-[max(14px,env(safe-area-inset-bottom))] left-[max(16px,env(safe-area-inset-left))]">
            <Joystick />
          </div>
          <div className="pointer-events-auto absolute bottom-[max(18px,env(safe-area-inset-bottom))] right-[max(18px,env(safe-area-inset-right))] flex items-end gap-3">
            <HoldButton k="sprint" label="Sprint" className="grid h-16 w-16 place-items-center rounded-full border-2 border-white/50 bg-black/35 backdrop-blur">
              <IconRun size={28} />
            </HoldButton>
            <HoldButton k="jump" label="Jump" className="grid h-20 w-20 place-items-center rounded-full border-2 border-white/60 bg-black/35 backdrop-blur">
              <IconJump size={32} />
            </HoldButton>
          </div>
        </>
      )}

      {driving && (
        <>
          {touch && !tilt && (
            <div className="pointer-events-auto absolute bottom-[max(14px,env(safe-area-inset-bottom))] left-[max(14px,env(safe-area-inset-left))] flex gap-3">
              <HoldButton k="left" label="Steer left" className="grid h-[clamp(72px,19vh,108px)] w-[clamp(72px,19vh,108px)] place-items-center rounded-full border-2 border-white/45 bg-black/35 backdrop-blur">
                <IconLeft size={40} />
              </HoldButton>
              <HoldButton k="right" label="Steer right" className="grid h-[clamp(72px,19vh,108px)] w-[clamp(72px,19vh,108px)] place-items-center rounded-full border-2 border-white/45 bg-black/35 backdrop-blur">
                <IconRight size={40} />
              </HoldButton>
            </div>
          )}
          {touch && tilt && (
            <div className="absolute bottom-6 left-6 rounded-full bg-black/40 px-3 py-1 text-xs font-semibold">Tilt to steer</div>
          )}
          <div className="absolute bottom-[max(10px,env(safe-area-inset-bottom))] right-[max(12px,env(safe-area-inset-right))] flex items-end gap-2">
            {touch && (
              <div className="pointer-events-auto flex flex-col items-center gap-2">
                <HoldButton k="boost" label="Boost" className="grid h-16 w-16 place-items-center rounded-full border-[3px] border-sky-300 bg-sky-500/40 text-white shadow-[0_0_18px_rgba(76,195,255,0.6)] backdrop-blur">
                  <IconBolt size={30} />
                </HoldButton>
                <div className="flex items-end gap-2">
                  <HoldButton k="handbrake" label="Handbrake" className="grid h-12 w-12 place-items-center rounded-full border-2 border-white/40 bg-black/35 backdrop-blur">
                    <IconDrift size={20} />
                  </HoldButton>
                  <HoldButton k="brake" label="Brake / reverse" className="grid h-[clamp(64px,16vh,92px)] w-[clamp(76px,19vh,108px)] place-items-center rounded-2xl border-2 border-white/50 bg-gradient-to-b from-zinc-300/80 to-zinc-500/80 text-zinc-800 shadow-lg">
                    <span className="grid grid-cols-3 gap-1.5">{Array.from({ length: 6 }, (_, i) => <i key={i} className="h-2.5 w-2.5 rounded-full bg-zinc-700/70" />)}</span>
                  </HoldButton>
                  <HoldButton k="throttle" label="Accelerate" className="grid h-[clamp(96px,26vh,150px)] w-[clamp(64px,15vh,86px)] place-items-center rounded-2xl border-2 border-white/50 bg-gradient-to-b from-zinc-200/85 to-zinc-500/85 shadow-lg">
                    <span className="flex flex-col gap-2">{Array.from({ length: 5 }, (_, i) => <i key={i} className="h-1.5 w-9 -skew-y-12 rounded bg-zinc-700/60" />)}</span>
                  </HoldButton>
                </div>
              </div>
            )}
            <div className="pointer-events-auto flex flex-col items-center gap-2">
              <button aria-label="Change camera" onClick={() => game.input.push("camera")} className="glass grid h-11 w-11 place-items-center rounded-full">
                <IconCamera size={20} />
              </button>
              <button aria-label="Reset vehicle" onClick={() => game.input.push("reset")} className="glass grid h-11 w-11 place-items-center rounded-full">
                <IconReset size={20} />
              </button>
              <Speedometer speed={s.speedKmh} gear={s.gear} boost={s.boost} />
            </div>
          </div>
        </>
      )}

      {!touch && (
        <div className="absolute bottom-[max(14px,env(safe-area-inset-bottom))] left-[max(14px,env(safe-area-inset-left))] hidden max-w-[16rem] rounded-xl bg-black/35 px-3 py-2 text-[11px] leading-relaxed text-white/75 xl:block">
          {driving ? (
            <>W/S drive · A/D steer · Space handbrake · Shift boost · C camera · R reset · E get out</>
          ) : (
            <>WASD move · Shift run · Space jump · drag to look · E interact · M map · Esc pause</>
          )}
        </div>
      )}
    </div>
  );
}
