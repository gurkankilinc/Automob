import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { remainingText } from "../src/ui/reminderFormat.ts";
import { computeReminders } from "../src/domain/reminders.ts";

function oilReminder(km: number, today: string) {
  const history = [{ dateIso: "2026-01-10", km: 50_000, items: [{ title: "Motor yağı + filtre" }] }];
  return computeReminders(history, km, today).find((r) => r.id === "yag-filtre")!;
}

describe("remainingText", () => {
  it("shows the limit that triggered the warning", () => {
    assert.equal(remainingText(oilReminder(52_000, "2026-12-31")), "10 gün kaldı");
    assert.equal(remainingText(oilReminder(59_500, "2026-06-01")), "500 km kaldı");
  });
});

describe("maintenance rule keywords", () => {
  it("does not treat mounts or gearbox oil as the tracked service", () => {
    const history = [{
      dateIso: "2026-06-01", km: 50_000,
      items: [{ title: "Amortisör takozu" }, { title: "Egzoz askı takozu" }, { title: "ŞANZIMAN YAĞI" }],
    }];
    const list = computeReminders(history, 50_500, "2026-06-02");
    for (const id of ["amortisor", "egzoz-kontrol", "yag-filtre"]) {
      assert.equal(list.find((r) => r.id === id)!.status, "bilinmiyor", id);
    }
  });
});
