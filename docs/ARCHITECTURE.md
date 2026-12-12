# Architecture

## Overview

```
Next.js (static export, client-only page)
└── src/ui/GameRoot.tsx           React: canvas + HUD/menus (Tailwind, GSAP)
      │  useSyncExternalStore
      ▼
    src/game/core/store.ts        tiny observable UI store (engine writes ~10 Hz)
      ▲
    src/game/core/Game.ts         orchestrator: boot, fixed-step loop, rules, save
      ├── world/        map data (road graph = single source of truth), procedural meshes, sky/water/weather
      ├── vehicles/     data-driven definitions → Rapier raycast vehicle → procedural car model
      ├── player/       kinematic character controller + procedural humanoid
      ├── traffic/      lane paths, traffic signals, AI cars, pedestrians
      ├── activities/   race / trial / delivery / taxi / parking / photo state machines
      ├── camera/       chase / far / cockpit / on-foot orbit, collision-aware
      ├── input/        keyboard, gamepad, touch, tilt → one "intents" struct
      ├── audio/        Web Audio synthesis (engine, effects, generative music)
      └── save/         versioned schema + IndexedDB/localStorage + file export/import
```

## Key rules

- **React never touches the render loop.** The engine is plain TypeScript; React renders only HUD and
  menus from the store. Hot-path input (touch buttons) writes straight into `Input` without React state.
- **Fixed 60 Hz physics, interpolated rendering.** At most 4 physics steps per frame; slower devices
  run the simulation slower rather than spiralling.
- **Road graph is the single source of truth.** Road meshes, intersections, traffic lanes, signals,
  minimap, full map and GPS routing (Dijkstra) are all derived from `mapData.ts`.
- **Data-driven content.** Vehicles and activities are plain objects; handling differences are data.
- **Rendering.** Photographic HDRI sky cross-faded by time of day, image-based lighting from a
  PMREM of the blended HDRIs, PBR materials patched with `onBeforeCompile` (`world/materials.ts`:
  world-space ground, splat terrain, procedural facades, roofs), alpha-card vegetation
  (`world/vegetation.ts`), and a post stack in `render/PostFX.ts` (N8AO, bloom, ACES, SMAA).
  Street-lamp light is baked into a top-down light-pool map instead of real lights.
  See [ADR 0007](adr/0007-cc0-photographic-assets.md).
- **Draw-call budget.** Static geometry is merged per material (`GeoBuilder`), props use `InstancedMesh`,
  CC0 textures are loaded once and shared. Quality presets (`core/quality.ts`) scale shadows, pixel
  ratio, densities, traffic and pedestrians; adaptive resolution keeps frame time stable.
- **Saves are data, not objects.** `SaveData` is versioned and migrated; corrupted saves fall back to
  defaults instead of crashing.

## Coordinates

`+x` east, `+z` south, `+y` up. Heading 0 faces `+z`. The sea is east of `x = 345`.

## Testing

| Layer | How |
|---|---|
| Vehicle physics | Headless Rapier per vehicle: settles, 0–5 s acceleration, top speed vs spec, braking distance, turning, reverse |
| Tuning, map, routing, progression, save migration | Vitest unit tests |
| Whole game | `scripts/smoke.mjs`: static build in headless Chromium → boot → new game → enter car → drive → map → night; fails on any console error |
