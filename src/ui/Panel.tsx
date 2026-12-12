"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import gsap from "gsap";
import { IconClose } from "./icons";

/** Animated full-height side sheet used by every menu screen. */
export default function Panel({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const ctx = gsap.context(() => {
      gsap.fromTo(backdrop.current, { opacity: 0 }, { opacity: 1, duration: 0.25 });
      gsap.fromTo(ref.current, { x: 40, opacity: 0 }, { x: 0, opacity: 1, duration: 0.35, ease: "power3.out" });
    });
    return () => ctx.revert();
  }, []);
  return (
    <div className="pointer-events-auto absolute inset-0 z-30 flex justify-end">
      <div ref={backdrop} className="absolute inset-0 bg-black/45" onClick={onClose} />
      <div
        ref={ref}
        role="dialog"
        aria-label={title}
        className={`glass-strong relative flex h-full w-full flex-col ${wide ? "max-w-[min(100%,980px)]" : "max-w-[min(100%,560px)]"} safe-pad`}
      >
        <header className="flex items-center justify-between pb-3">
          <h2 className="text-xl font-black tracking-tight">{title}</h2>
          <button aria-label="Close" onClick={onClose} className="rounded-full bg-white/10 p-2 hover:bg-white/20 active:scale-95">
            <IconClose size={20} />
          </button>
        </header>
        <div className="scroll-y -mx-1 flex-1 px-1 pb-4">{children}</div>
      </div>
    </div>
  );
}

export function Pill({ children, tone = "default" }: { children: ReactNode; tone?: "default" | "gold" | "silver" | "bronze" | "lock" | "go" }) {
  const tones = {
    default: "bg-white/10 text-white/80",
    gold: "bg-amber-400/20 text-amber-300",
    silver: "bg-slate-300/20 text-slate-200",
    bronze: "bg-orange-700/30 text-orange-300",
    lock: "bg-white/5 text-white/45",
    go: "bg-emerald-400/20 text-emerald-300",
  };
  return <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${tones[tone]}`}>{children}</span>;
}

export function Btn({ children, onClick, tone = "primary", disabled, className = "" }: { children: ReactNode; onClick?: () => void; tone?: "primary" | "ghost" | "danger"; disabled?: boolean; className?: string }) {
  const tones = {
    primary: "bg-sky-500 hover:bg-sky-400 text-white shadow-[0_4px_14px_rgba(56,189,248,0.35)]",
    ghost: "bg-white/10 hover:bg-white/15 text-white",
    danger: "bg-rose-500/80 hover:bg-rose-500 text-white",
  };
  return (
    <button disabled={disabled} onClick={onClick} className={`rounded-xl px-4 py-2.5 text-sm font-bold transition active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40 ${tones[tone]} ${className}`}>
      {children}
    </button>
  );
}
