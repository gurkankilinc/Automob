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

  it("save moves only islem items to history while keeping oneri items in cart", () => {
    store.addItem("motor", "Yağ + 3 filtre", 2450, "islem");
    store.addItem("amortisor", "Arka amortisör", 3200, "oneri");

    const rec = store.save(85_000);
    assert.ok(rec);
    assert.equal(rec.km, 85_000);
    assert.equal(rec.items.length, 1);
    assert.equal(rec.items[0].title, "Yağ + 3 filtre");
    assert.equal(store.cart.length, 1);
    assert.equal(store.cart[0].kind, "oneri");
  });
});

describe("formatDate", () => {
  it("formats yyyy-MM-dd using local calendar day without UTC shift", () => {
    const out = formatDate("2026-03-12");
    assert.match(out, /12/);
    assert.match(out, /2026/);
  });
});
