# Contributing

Thanks for helping! Ground rules:

1. **Kid-friendly.** No weapons, violence, crime, gambling or loot boxes. Crashes are bouncy, the sea tows you back.
2. **No fake UI.** Every button must do something. If a feature is not ready, leave its button out.
3. **Original or properly licensed assets only.** Prefer procedural generation; if you add a file asset it must be CC0 or your own work, listed in CREDITS.md.
4. **Data over code.** New cars go in `src/game/vehicles/definitions.ts`, new activities in `src/game/activities/definitions.ts`. Adding content should not need new engine code.
5. **Test it.** `npm run check` must pass. Physics/tuning changes must keep `VehiclePhysics.test.ts` green. Run `npm run build && npm run smoke` for anything touching boot, rendering or UI.
6. **Record decisions.** Non-obvious architecture choices get a short ADR in `docs/adr/`.
7. **Save compatibility.** Changing `SaveData` means bumping `SAVE_VERSION` and adding a migration in `src/game/save/schema.ts` with a test.
