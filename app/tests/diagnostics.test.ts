import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { FrameMeter } from "../src/domain/frameMeter.ts";
import { mergeIncident, scrub } from "../src/state/diagnostics.ts";
import { DEFAULT_PREFS, parsePrefs } from "../src/state/prefs.ts";
import { service } from "../src/data/service.ts";
import { computeReminders } from "../src/domain/reminders.ts";

describe("preferences", () => {
  it("falls back to defaults for corrupt or unknown values", () => {
    assert.deepEqual(parsePrefs(null), DEFAULT_PREFS);
    assert.deepEqual(parsePrefs("{bozuk"), DEFAULT_PREFS);
    assert.deepEqual(parsePrefs("[]"), DEFAULT_PREFS);
    const p = parsePrefs('{"quality":"dusuk","toastMs":1,"shadows":"evet","pins":false,"x":1}');
    assert.deepEqual(p, { ...DEFAULT_PREFS, quality: "dusuk", pins: false });
  });
});

describe("incident log", () => {
  it("removes plates, customer numbers and query strings", () => {
    assert.equal(scrub("GET /vehicles/34ABC123/records"), "GET /vehicles/{plaka}/records");
    assert.equal(scrub("GET /customers?q=Ayşe"), "GET /customers");
    assert.equal(scrub("at f (http://x/main.ts?t=1:10:5)"), "at f (http://x/main.ts:10:5)");
  });
  it("counts repeats instead of adding rows and stays bounded", () => {
    let list = mergeIncident([], "kasma", "a", "1", undefined, "t1");
    list = mergeIncident(list, "hata", "b", undefined, undefined, "t2");
    list = mergeIncident(list, "kasma", "a", undefined, "#servis", "t3");
    assert.equal(list.length, 2);
    assert.deepEqual(
      { ...list[0] },
      { kind: "kasma", message: "a", detail: "1", page: "#servis", count: 2, unsent: 2, firstAt: "t1", lastAt: "t3" },
    );
    for (let i = 0; i < 80; i++) list = mergeIncident(list, "hata", `m${i}`, undefined, undefined, "t");
    assert.equal(list.length, 50);
  });
});

describe("FrameMeter", () => {
  it("measures speed and ignores pauses", () => {
    const m = new FrameMeter(1000, 500);
    let fps: number | null = null;
    for (let t = 1; t <= 1101; t += 100) fps = m.tick(t) ?? fps;
    assert.equal(fps, 10);
    assert.equal(m.tick(60_000), null); // sekme gizliydi
    for (let t = 60_100; t < 61_000; t += 100) assert.equal(m.tick(t), null);
    assert.equal(m.tick(61_000), 10);
  });
});

describe("workshop maintenance settings", () => {
  it("drive the offline reminder calculation", () => {
    const history = [{ dateIso: "2026-01-10", km: 50_000, items: [{ title: "Motor yağı" }] }];
    const oil = () => computeReminders(history, 52_000, "2026-02-01").find((r) => r.id === "yag-filtre")!;
    assert.equal(oil().status, "guncel");
    const before = { ...service };
    service.intervals = { "yag-filtre": { km: 5_000, months: null } };
    service.reminderKm = 3_000;
    assert.equal(oil().dueKm, 55_000);
    assert.equal(oil().dueDate, null);
    assert.equal(oil().status, "yaklasiyor");
    Object.assign(service, before);
  });
});
