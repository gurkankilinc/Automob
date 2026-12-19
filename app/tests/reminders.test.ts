import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { computeReminders, sortBySeverity } from "../src/domain/reminders.ts";

describe("computeReminders", () => {
  it("returns bilinmiyor when history has no matching items", () => {
    const list = computeReminders([], 80_000, "2026-06-01");
    assert.ok(list.length > 0);
    assert.ok(list.every((r) => r.status === "bilinmiyor"));
  });

  it("clamps month-end dates properly (2026-01-31 + 12 months -> 2027-01-31, leap edge)", () => {
    const list = computeReminders(
      [{ dateIso: "2026-01-31", km: 50_000, items: [{ title: "Motor yağı + 3 filtre" }] }],
      55_000,
      "2026-06-15",
    );
    const oil = list.find((r) => r.id === "yag-filtre")!;
    assert.equal(oil.dueDate, "2027-01-31");
    assert.equal(oil.dueKm, 60_000);
    assert.equal(oil.remainingKm, 5_000);
    assert.equal(oil.status, "guncel");
  });

  it("matches Turkish locale characters accurately (İ/ı, ş, ü)", () => {
    const list = computeReminders(
      [{ dateIso: "2026-01-10", km: 80_000, items: [{ title: "AKÜ DEĞİŞİMİ" }] }],
      80_500,
      "2026-06-01",
    );
    const aku = list.find((r) => r.id === "aku-kontrol")!;
    assert.equal(aku.status, "guncel");
    assert.equal(aku.lastDate, "2026-01-10");
  });

  it("flags gecikti when km or date threshold is exceeded and sorts by severity", () => {
    const list = computeReminders(
      [
        { dateIso: "2026-06-01", km: 70_000, items: [{ title: "Motor yağı + filtre" }] },
        { dateIso: "2026-05-20", km: 79_500, items: [{ title: "Balata seti (ön)" }] },
        { dateIso: "2026-05-20", km: 70_500, items: [{ title: "Lastik rotasyonu" }] },
      ],
      80_000,
      "2026-06-05",
    );
    const oil = list.find((r) => r.id === "yag-filtre")!;
    const rot = list.find((r) => r.id === "lastik-rotasyon")!;
    const brake = list.find((r) => r.id === "balata")!;
    assert.equal(oil.status, "gecikti");
    assert.equal(rot.status, "yaklasiyor");
    assert.equal(brake.status, "guncel");

    const sorted = sortBySeverity(list);
    assert.equal(sorted[0].status, "gecikti");
    assert.equal(sorted[sorted.length - 1].status, "bilinmiyor");
  });
});
