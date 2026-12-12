"use client";

import dynamic from "next/dynamic";

// The game is client-only: WebGL, WebAssembly physics and browser storage.
const GameRoot = dynamic(() => import("@/ui/GameRoot"), {
  ssr: false,
  loading: () => (
    <div className="fixed inset-0 grid place-items-center bg-[#0b1220] text-white/70">Loading Solenne Bay…</div>
  ),
});

export default function Page() {
  return <GameRoot />;
}
