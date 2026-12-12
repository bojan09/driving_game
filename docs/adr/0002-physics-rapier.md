# ADR 0002 — Physics: Rapier (WASM) raycast vehicles

**Status:** accepted

**Decision.** `@dimforge/rapier3d-compat` (WASM inlined, no extra file to host). Cars use Rapier's
`DynamicRayCastVehicleController`; the player uses its kinematic character controller; traffic cars
are kinematic bodies driven along lane curves.

**Why.** Deterministic fixed-step simulation, good performance on mobile, Apache-2.0, and a vehicle
controller that is tunable purely from data. Custom arcade helpers (traction assist, yaw clamp,
auto-upright, downforce) live in `VehiclePhysics.ts` on top.

**Gotcha.** Rapier user forces persist between steps — `resetForces()` is called at the start of
every vehicle step (found by the physics tests).
