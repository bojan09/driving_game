# ADR 0005 — Browser-only saves

**Status:** accepted

**Decision.** One save slot in IndexedDB (`solenne-bay`), localStorage fallback, autosave every 20 s
and on pause/hide. Saves are a versioned plain-data schema with migration. Export/import to a JSON
file is the backup and device-transfer path. `navigator.storage.persist()` is requested.

**Why.** No database, no accounts, no personal data collected — important for a game aimed at kids.

**Consequences.** Clearing site data deletes progress (the Settings screen says so and offers export).
Save files are editable by players; that is acceptable for a single-player game.
