# ADR 0006 — Engine/UI boundary via a tiny store

**Status:** accepted

**Decision.** The engine owns all game state and publishes a flat `GameUiState` through a ~40-line
observable store read with `useSyncExternalStore`. HUD values are pushed at ~10 Hz. UI actions call
public `Game` methods. Touch controls write directly into the input layer.

**Why.** Keeps React re-renders off the 60 fps path, avoids a state library, and keeps the engine
testable without React.
