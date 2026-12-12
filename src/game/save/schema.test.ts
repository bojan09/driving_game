import { describe, expect, it } from "vitest";
import { migrateSave, newSave, SAVE_VERSION } from "./schema";

describe("save schema", () => {
  it("round-trips a new save through JSON", () => {
    const s = newSave(123);
    expect(migrateSave(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });
  it("rejects garbage and future versions", () => {
    expect(migrateSave(null)).toBeNull();
    expect(migrateSave("hello")).toBeNull();
    expect(migrateSave([1, 2])).toBeNull();
    expect(migrateSave({ version: SAVE_VERSION + 1 })).toBeNull();
    expect(migrateSave({})).toBeNull();
  });
  it("fills missing fields and repairs invalid references", () => {
    const s = migrateSave({ version: SAVE_VERSION, credits: "lots", activeVehicle: "nope", settings: { quality: "low" } });
    expect(s).not.toBeNull();
    expect(s!.credits).toBe(newSave().credits);
    expect(s!.activeVehicle).toBe(s!.garage[0].uid);
    expect(s!.settings.quality).toBe("low");
    expect(s!.settings.steering).toBe("buttons");
  });
});
