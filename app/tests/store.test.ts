import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { store, formatDate } from "../src/state/store.ts";

beforeEach(() => {
  store.cart = [];
  store.suggestions = [];
  store.panelStatus = {};
  store.history.splice(0, store.history.length);
});

describe("store", () => {
  it("loadVehicleData updates history, suggestions, and panels atomically with a single notify", () => {
    let notifications = 0;
    store.subscribe(() => {
      notifications++;
    });
    const before = notifications;

    store.loadVehicleData({
      history: [{ dateIso: "2026-04-01", km: 90_000, items: [{ region: "motor", title: "Yağ değişimi", price: 2000 }] }],
      suggestions: [{ id: 1, region: "fren", title: "Balata seti (ön)", price: 1800 }],
      panels: [{ panelId: "kaput", state: "boyali", note: "test" }],
    });

    assert.equal(notifications - before, 1);
    assert.equal(store.history.length, 1);
    assert.equal(store.suggestions.length, 1);
    assert.equal(store.panelStatus.kaput?.state, "boyali");
  });

  it("prevents duplicate cart items and respects regionMode precedence (done > suggest > off)", () => {
    assert.equal(store.regionMode("fren"), "off");
    store.setSuggestions([{ id: 2, region: "fren", title: "Balata seti", price: 1500 }]);
    assert.equal(store.regionMode("fren"), "suggest");

    assert.equal(store.addItem("fren", "Balata seti", 1500, "islem"), true);
    assert.equal(store.addItem("fren", "Balata seti", 1500, "islem"), false);
    assert.equal(store.regionMode("fren"), "done");
  });

  it("commitRecord drops only the saved items and the suggestions they resolve", () => {
    store.setSuggestions([
      { id: 1, region: "motor", title: "Yağ + 3 filtre", price: 2450 },
      { id: 2, region: "fren", title: "Balata seti", price: 1500 },
    ]);
    store.addItem("motor", "Yağ + 3 filtre", 2450, "islem");
    store.addItem("amortisor", "Arka amortisör", 3200, "oneri");
    const savedIds = store.cart.filter((i) => i.kind === "islem").map((i) => i.id);
    store.addItem("klima", "Kabin filtresi", 400, "islem"); // istek yoldayken eklendi

    store.commitRecord(
      { dateIso: "2026-06-01", km: 85_000, items: [{ region: "motor", title: "Yağ + 3 filtre", price: 2450 }] },
      savedIds,
    );
    assert.equal(store.history[0].km, 85_000);
    assert.deepEqual(store.cart.map((i) => i.title), ["Arka amortisör", "Kabin filtresi"]);
    assert.deepEqual(store.suggestions.map((s) => s.id), [2]);
  });

  it("pendingSuggestions merges both sources and hides items already being done", () => {
    store.setSuggestions([
      { id: 1, region: "fren", title: "Balata seti", price: 1500 },
      { id: 2, region: "motor", title: "Triger seti", price: 9000 },
    ]);
    store.addItem("fren", "Balata seti", 1500, "islem");
    store.addItem("motor", "Triger seti", 9000, "oneri");
    store.addItem("amortisor", "Arka amortisör", 3200, "oneri", "sızıntı");
    assert.deepEqual(store.pendingSuggestions().map((s) => [s.title, s.note]), [
      ["Triger seti", undefined],
      ["Arka amortisör", "sızıntı"],
    ]);
  });
});

describe("formatDate", () => {
  it("formats yyyy-MM-dd using local calendar day without UTC shift", () => {
    const out = formatDate("2026-03-12");
    assert.match(out, /12/);
    assert.match(out, /2026/);
  });
});
