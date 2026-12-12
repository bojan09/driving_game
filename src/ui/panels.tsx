"use client";

import { useEffect, useRef, useState } from "react";
import { useGame, useGameState } from "./GameContext";
import Panel, { Btn, Pill } from "./Panel";
import { drawOverlay, drawPlayerArrow, mapToWorld, renderBaseMap, worldToMap } from "./Minimap";
import { ACTIVITIES } from "@/game/activities/definitions";
import { activityIcon, fmt } from "@/game/activities/ActivityManager";
import { ICON_COLORS } from "@/game/activities/markers";
import { PAINT_COLORS, REPAINT_PRICE, RIM_COLORS, RIM_PRICE, VEHICLES, getVehicleDef, type VehicleDefinition } from "@/game/vehicles/definitions";
import { levelFromXp, levelProgress, xpForLevel } from "@/game/progression";
import { COLLECTIBLES } from "@/game/world/pois";
import { REGION_NAMES } from "@/game/world/mapData";
import { exportSaveFile, importSaveFile, deleteSave } from "@/game/save/storage";
import type { Appearance, Settings } from "@/game/save/schema";

// ------------------------------------------------------------------ Garage

function StatBar({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="w-20 text-white/60">{label}</span>
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
        <div className="h-full rounded-full bg-gradient-to-r from-sky-400 to-cyan-300" style={{ width: `${Math.round(Math.min(1, value) * 100)}%` }} />
      </div>
    </div>
  );
}

function stats(def: VehicleDefinition) {
  return {
    speed: def.maxSpeedKmh / 320,
    accel: def.engineForce / def.mass / 12,
    handling: (def.wheel.frictionSlip * def.wheel.sideStiffness) / 6,
    offroad: def.offroadGrip,
  };
}

function CarSwatch({ paint }: { paint: string }) {
  return (
    <svg viewBox="0 0 64 28" className="h-10 w-20 shrink-0">
      <path d="M4 20 L8 12 Q12 7 22 7 L40 7 Q48 7 54 12 L60 16 Q62 20 60 21 L4 21 Z" fill={paint} stroke="rgba(255,255,255,0.5)" strokeWidth="1" />
      <path d="M20 9 L38 9 L46 14 L16 14 Z" fill="#1d2a38" />
      <circle cx="16" cy="21" r="4.5" fill="#111" stroke="#bbb" strokeWidth="1.5" />
      <circle cx="49" cy="21" r="4.5" fill="#111" stroke="#bbb" strokeWidth="1.5" />
    </svg>
  );
}

export function GaragePanel() {
  const game = useGame();
  const { save } = useGameState();
  const [tab, setTab] = useState<"mine" | "shop">("mine");
  const [msg, setMsg] = useState<string | null>(null);
  if (!save) return null;
  const level = levelFromXp(save.xp);
  const active = save.garage.find((g) => g.uid === save.activeVehicle)!;
  const activeDef = getVehicleDef(active.defId);
  const flash = (m: string | null) => {
    setMsg(m);
    if (m) setTimeout(() => setMsg(null), 2500);
  };
  return (
    <Panel title="Garage & Dealership" onClose={() => game.closePanel()} wide>
      <div className="mb-3 flex gap-2">
        <Btn tone={tab === "mine" ? "primary" : "ghost"} onClick={() => setTab("mine")}>My cars ({save.garage.length})</Btn>
        <Btn tone={tab === "shop" ? "primary" : "ghost"} onClick={() => setTab("shop")}>Horizon Motors</Btn>
        <div className="ml-auto self-center text-sm font-bold text-emerald-300">{save.credits.toLocaleString()} cr</div>
      </div>
      {msg && <div className="mb-3 rounded-xl bg-rose-500/20 px-3 py-2 text-sm font-semibold text-rose-200">{msg}</div>}
      {tab === "mine" ? (
        <div className="grid gap-4 lg:grid-cols-[1fr_1.1fr]">
          <div className="flex flex-col gap-2">
            {save.garage.map((g) => {
              const d = getVehicleDef(g.defId);
              const isActive = g.uid === save.activeVehicle;
              return (
                <button key={g.uid} onClick={() => !isActive && game.switchVehicle(g.uid)} className={`flex items-center gap-3 rounded-2xl p-3 text-left transition ${isActive ? "bg-sky-500/25 ring-2 ring-sky-400" : "bg-white/5 hover:bg-white/10"}`}>
                  <CarSwatch paint={g.paint} />
                  <div className="flex-1">
                    <div className="font-bold">{d.brand} {d.model}</div>
                    <div className="text-xs capitalize text-white/60">{d.vclass} · {d.drive.toUpperCase()} · {d.maxSpeedKmh} km/h</div>
                  </div>
                  {isActive ? <Pill tone="go">Driving</Pill> : <Pill>Deliver here</Pill>}
                </button>
              );
            })}
          </div>
          <div className="rounded-2xl bg-white/5 p-4">
            <div className="text-xs uppercase tracking-wider text-white/50">Customise</div>
            <div className="mb-3 text-lg font-black">{activeDef.brand} {activeDef.model}</div>
            <div className="mb-1 text-sm font-semibold">Paint <span className="text-white/50">({REPAINT_PRICE} cr)</span></div>
            <div className="mb-4 flex flex-wrap gap-2">
              {PAINT_COLORS.map((p) => (
                <button key={p.hex} title={p.name} aria-label={p.name} onClick={() => flash(game.paintVehicle(active.uid, p.hex))} className={`h-9 w-9 rounded-full border-2 transition active:scale-90 ${active.paint === p.hex ? "border-white ring-2 ring-sky-400" : "border-white/30"}`} style={{ background: p.hex }} />
              ))}
            </div>
            <div className="mb-1 text-sm font-semibold">Wheels <span className="text-white/50">({RIM_PRICE} cr)</span></div>
            <div className="mb-4 flex flex-wrap gap-2">
              {RIM_COLORS.map((p) => (
                <button key={p.hex} title={p.name} aria-label={`${p.name} rims`} onClick={() => flash(game.rimVehicle(active.uid, p.hex))} className={`h-9 w-9 rounded-full border-4 transition active:scale-90 ${active.rims === p.hex ? "border-sky-400" : "border-white/20"}`} style={{ background: `radial-gradient(circle, #222 30%, ${p.hex} 32%)` }} />
              ))}
            </div>
            <div className="flex flex-col gap-1.5">
              {Object.entries(stats(activeDef)).map(([k, v]) => <StatBar key={k} label={k[0].toUpperCase() + k.slice(1)} value={v} />)}
            </div>
            <p className="mt-3 text-xs text-white/60">{activeDef.blurb}</p>
          </div>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {VEHICLES.map((d) => {
            const owned = save.garage.some((g) => g.defId === d.id);
            const locked = level < d.unlockLevel;
            return (
              <div key={d.id} className="flex flex-col gap-2 rounded-2xl bg-white/5 p-3">
                <div className="flex items-center gap-3">
                  <CarSwatch paint={d.paint} />
                  <div>
                    <div className="text-xs text-white/50">{d.brand}</div>
                    <div className="font-black">{d.model}</div>
                    <div className="text-xs capitalize text-white/60">{d.vclass} · {d.drive.toUpperCase()}</div>
                  </div>
                </div>
                <p className="text-xs text-white/65">{d.blurb}</p>
                {Object.entries(stats(d)).map(([k, v]) => <StatBar key={k} label={k[0].toUpperCase() + k.slice(1)} value={v} />)}
                <div className="mt-1 flex items-center justify-between">
                  <span className="font-bold text-emerald-300">{d.price ? `${d.price.toLocaleString()} cr` : "Starter"}</span>
                  {owned ? (
                    <Pill tone="go">Owned</Pill>
                  ) : locked ? (
                    <Pill tone="lock">Level {d.unlockLevel}</Pill>
                  ) : (
                    <Btn disabled={save.credits < d.price} onClick={() => flash(game.buyVehicle(d.id))}>Buy</Btn>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Panel>
  );
}

// ------------------------------------------------------------------ Character

const SKIN = ["#f1c7a5", "#e0ac86", "#c98e66", "#a86f4c", "#7d4f33", "#5a3825"];
const SHIRT = ["#3a7bd5", "#e8483f", "#33b28a", "#f2b632", "#8b5cf6", "#f4f4f4", "#1f2937", "#ef7aa6"];
const PANTS = ["#2d3340", "#3b4a63", "#6b5a48", "#c9b79c", "#1f2228", "#4a6b3a"];
const HAIR = ["#2a1d14", "#5b3a22", "#a8743a", "#e3c27a", "#111111", "#9a3b2a", "#cfcfcf"];

function Swatches({ label, colors, value, onPick }: { label: string; colors: string[]; value: string; onPick: (c: string) => void }) {
  return (
    <div className="mb-3">
      <div className="mb-1 text-sm font-semibold">{label}</div>
      <div className="flex flex-wrap gap-2">
        {colors.map((c) => (
          <button key={c} aria-label={`${label} ${c}`} onClick={() => onPick(c)} className={`h-9 w-9 rounded-full border-2 active:scale-90 ${value === c ? "border-white ring-2 ring-sky-400" : "border-white/25"}`} style={{ background: c }} />
        ))}
      </div>
    </div>
  );
}

export function CharacterPanel() {
  const game = useGame();
  const { save } = useGameState();
  const [a, setA] = useState<Appearance | null>(save ? { ...save.appearance } : null);
  const [name, setName] = useState(save?.playerName ?? "Driver");
  if (!save || !a) return null;
  const update = (patch: Partial<Appearance>) => {
    const next = { ...a, ...patch };
    setA(next);
    game.setAppearance(next, name);
  };
  const level = levelFromXp(save.xp);
  return (
    <Panel title="Character" onClose={() => game.closePanel()}>
      <label className="mb-3 block">
        <span className="mb-1 block text-sm font-semibold">Name</span>
        <input
          value={name}
          maxLength={20}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => game.setAppearance(a, name)}
          className="w-full rounded-xl bg-white/10 px-3 py-2 font-semibold outline-none ring-sky-400 focus:ring-2"
        />
      </label>
      <Swatches label="Skin tone" colors={SKIN} value={a.skin} onPick={(c) => update({ skin: c })} />
      <Swatches label="Hair" colors={HAIR} value={a.hair} onPick={(c) => update({ hair: c })} />
      <Swatches label="Shirt" colors={SHIRT} value={a.shirt} onPick={(c) => update({ shirt: c })} />
      <Swatches label="Trousers" colors={PANTS} value={a.pants} onPick={(c) => update({ pants: c })} />
      <label className="mb-5 flex items-center gap-3 text-sm font-semibold">
        <input type="checkbox" checked={a.hat} onChange={(e) => update({ hat: e.target.checked })} className="h-5 w-5" />
        Wear a cap
      </label>
      <div className="rounded-2xl bg-white/5 p-4 text-sm">
        <div className="mb-2 font-bold">Progress</div>
        <div className="grid grid-cols-2 gap-y-1 text-white/75">
          <span>Level</span><span className="text-right font-semibold text-white">{level} ({Math.round(levelProgress(save.xp) * 100)}%)</span>
          <span>XP</span><span className="text-right">{save.xp.toLocaleString()} / {xpForLevel(level + 1).toLocaleString()}</span>
          <span>Distance driven</span><span className="text-right">{save.stats.distanceKm.toFixed(1)} km</span>
          <span>Deliveries & fares</span><span className="text-right">{save.stats.deliveries}</span>
          <span>Rivals beaten</span><span className="text-right">{save.stats.racesWon}</span>
          <span>Sun Tokens</span><span className="text-right">{save.collected.length} / {COLLECTIBLES.length}</span>
          <span>Regions found</span><span className="text-right">{save.discoveredRegions.length} / {Object.keys(REGION_NAMES).length}</span>
          <span>Play time</span><span className="text-right">{Math.round(save.stats.playSeconds / 60)} min</span>
        </div>
      </div>
    </Panel>
  );
}

// ------------------------------------------------------------------ Activities

export function ActivitiesPanel() {
  const game = useGame();
  const { save } = useGameState();
  if (!save) return null;
  const level = levelFromXp(save.xp);
  return (
    <Panel title="Activities" onClose={() => game.closePanel()} wide>
      <p className="mb-3 text-sm text-white/65">Drive to a glowing beacon to start. Tap “Set GPS” to get directions on your minimap.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {ACTIVITIES.map((a) => {
          const medal = save.activityMedals[a.id];
          const best = save.activityBest[a.id];
          const locked = a.unlockLevel > level;
          const icon = activityIcon(a);
          return (
            <div key={a.id} className={`flex flex-col gap-2 rounded-2xl bg-white/5 p-3 ${locked ? "opacity-60" : ""}`}>
              <div className="flex items-center gap-2">
                <span className="h-3 w-3 rounded-full" style={{ background: ICON_COLORS[icon] }} />
                <span className="font-black">{a.name}</span>
                <span className="ml-auto">{medal ? <Pill tone={medal}>{a.kind === "photo" ? "Done" : medal}</Pill> : locked ? <Pill tone="lock">Lv {a.unlockLevel}</Pill> : <Pill>New</Pill>}</span>
              </div>
              <p className="text-xs text-white/65">{a.description}</p>
              <div className="flex items-center justify-between text-xs text-white/60">
                <span>
                  Up to {a.reward.credits.toLocaleString()} cr · {a.reward.xp} XP
                  {best !== undefined && a.kind !== "photo" ? ` · Best ${fmt(best)}` : ""}
                </span>
                <Btn
                  tone="ghost"
                  className="!px-3 !py-1.5"
                  onClick={() => {
                    game.setWaypoint({ x: a.start.x, z: a.start.z });
                    game.closePanel();
                  }}
                >
                  Set GPS
                </Btn>
              </div>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}

// ------------------------------------------------------------------ Map

export function MapPanel() {
  const game = useGame();
  const ref = useRef<HTMLCanvasElement>(null);
  const [selected, setSelected] = useState<{ name: string; x: number; z: number } | null>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d")!;
    const BASE = 2048;
    const base = renderBaseMap(game.graph, BASE);
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = canvas.clientWidth * dpr;
      const h = canvas.clientHeight * dpr;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const st = game.mapState();
      const scale = Math.min(w, h) / BASE;
      ctx.fillStyle = "#0f1a28";
      ctx.fillRect(0, 0, w, h);
      ctx.save();
      const ox = (w - BASE * scale) / 2;
      const oy = (h - BASE * scale) / 2;
      ctx.translate(ox, oy);
      ctx.scale(scale, scale);
      ctx.drawImage(base, 0, 0);
      drawOverlay(ctx, st, BASE, scale);
      const p = worldToMap(st.x, st.z, BASE);
      drawPlayerArrow(ctx, p.x, p.y, st.heading, 14 / scale);
      ctx.restore();
    };
    draw();
    const click = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = canvas.clientWidth * dpr;
      const h = canvas.clientHeight * dpr;
      const scale = Math.min(w, h) / BASE;
      const mx = ((e.clientX - r.left) * dpr - (w - BASE * scale) / 2) / scale;
      const my = ((e.clientY - r.top) * dpr - (h - BASE * scale) / 2) / scale;
      const wp = mapToWorld(mx, my, BASE);
      const st = game.mapState();
      let best: { name: string; x: number; z: number } | null = null;
      let bestD = 40;
      for (const m of st.markers) {
        const d = Math.hypot(m.x - wp.x, m.z - wp.z);
        if (d < bestD) {
          bestD = d;
          best = { name: m.name, x: m.x, z: m.z };
        }
      }
      const target = best ?? { name: "Custom waypoint", x: wp.x, z: wp.z };
      setSelected(target);
      game.setWaypoint({ x: target.x, z: target.z });
    };
    canvas.addEventListener("pointerup", click);
    return () => {
      cancelAnimationFrame(raf);
      canvas.removeEventListener("pointerup", click);
    };
  }, [game]);
  return (
    <Panel title="Map of Solenne Bay" onClose={() => game.closePanel()} wide>
      <div className="relative h-full min-h-[50vh]">
        <canvas ref={ref} className="h-full w-full cursor-crosshair rounded-2xl" />
        <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2">
          <div className="glass rounded-xl px-3 py-2 text-sm font-semibold">{selected ? `GPS: ${selected.name}` : "Tap a marker or anywhere to set GPS"}</div>
          {selected && (
            <Btn
              tone="ghost"
              onClick={() => {
                setSelected(null);
                game.setWaypoint(null);
              }}
            >
              Clear
            </Btn>
          )}
        </div>
      </div>
    </Panel>
  );
}

// ------------------------------------------------------------------ Settings

function Row({ label, children, note }: { label: string; children: React.ReactNode; note?: string }) {
  return (
  <div className="flex items-center justify-between gap-3 border-b border-white/5 py-3">
    <div>
      <div className="text-sm font-semibold">{label}</div>
      {note && <div className="text-xs text-white/50">{note}</div>}
    </div>
    <div className="flex shrink-0 gap-1.5">{children}</div>
  </div>
  );
}
function Choice<T extends string>({ value, options, onPick }: { value: T; options: [T, string][]; onPick: (v: T) => void }) {
  return (
  <>
    {options.map(([v, label]) => (
      <button key={v} onClick={() => onPick(v)} className={`rounded-lg px-3 py-1.5 text-xs font-bold ${value === v ? "bg-sky-500 text-white" : "bg-white/10 text-white/75"}`}>
        {label}
      </button>
    ))}
  </>
  );
}

export function SettingsPanel() {
  const game = useGame();
  const { save } = useGameState();
  const [msg, setMsg] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  if (!save) return null;
  const s = save.settings;
  const set = (patch: Partial<Settings>) => game.applySettings({ ...s, ...patch });
  return (
    <Panel title="Settings" onClose={() => game.closePanel()}>
      <Row label="Graphics quality" note="Traffic, crowds and scenery density apply after reload.">
        <Choice value={s.quality} options={[["low", "Low"], ["medium", "Medium"], ["high", "High"]]} onPick={(v) => set({ quality: v })} />
      </Row>
      <Row label="Adaptive resolution" note="Lowers resolution to keep the game smooth.">
        <Choice value={s.adaptiveResolution ? "on" : "off"} options={[["on", "On"], ["off", "Off"]]} onPick={(v) => set({ adaptiveResolution: v === "on" })} />
      </Row>
      <Row label="Steering (touch)">
        <Choice
          value={s.steering}
          options={[["buttons", "Buttons"], ["tilt", "Tilt"]]}
          onPick={async (v) => {
            if (v === "tilt" && !(await game.enableTilt())) {
              setMsg("Tilt steering needs motion-sensor permission.");
              return;
            }
            set({ steering: v });
          }}
        />
      </Row>
      <Row label="Driving camera">
        <Choice value={s.camera} options={[["chase", "Chase"], ["far", "Far"], ["first", "Cockpit"]]} onPick={(v) => set({ camera: v })} />
      </Row>
      <Row label="Invert camera Y">
        <Choice value={s.invertCameraY ? "on" : "off"} options={[["off", "Off"], ["on", "On"]]} onPick={(v) => set({ invertCameraY: v === "on" })} />
      </Row>
      <Row label="Master volume">
        <input type="range" min={0} max={1} step={0.05} value={s.masterVolume} onChange={(e) => set({ masterVolume: +e.target.value })} className="w-36" aria-label="Master volume" />
      </Row>
      <Row label="Radio volume">
        <input type="range" min={0} max={1} step={0.05} value={s.musicVolume} onChange={(e) => set({ musicVolume: +e.target.value })} className="w-36" aria-label="Radio volume" />
      </Row>
      <Row label="Show FPS">
        <Choice value={s.showFps ? "on" : "off"} options={[["off", "Off"], ["on", "On"]]} onPick={(v) => set({ showFps: v === "on" })} />
      </Row>
      <div className="mt-5 rounded-2xl bg-white/5 p-4">
        <div className="mb-1 text-sm font-bold">Your save</div>
        <p className="mb-3 text-xs text-white/60">Progress is saved in this browser only. Export a backup file to keep it safe or move it to another device.</p>
        <div className="flex flex-wrap gap-2">
          <Btn tone="ghost" onClick={() => exportSaveFile(game.saveSnapshot)}>Export save</Btn>
          <Btn tone="ghost" onClick={() => fileRef.current?.click()}>Import save</Btn>
          {!confirmReset ? (
            <Btn tone="danger" onClick={() => setConfirmReset(true)}>Reset progress…</Btn>
          ) : (
            <Btn
              tone="danger"
              onClick={async () => {
                await deleteSave();
                window.location.reload();
              }}
            >
              Tap again to erase everything
            </Btn>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              const data = await importSaveFile(f);
              if (!data) setMsg("That file isn't a valid Solenne Bay save.");
              else {
                await game.loadSaveData(data);
                setMsg("Save imported!");
              }
              e.target.value = "";
            }}
          />
        </div>
        {msg && <div className="mt-3 text-sm font-semibold text-sky-300">{msg}</div>}
      </div>
      <p className="mt-5 text-center text-xs text-white/40">Solenne Bay · free & open source (MIT)</p>
    </Panel>
  );
}
