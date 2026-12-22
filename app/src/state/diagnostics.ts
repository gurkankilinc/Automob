/**
 * Tarayıcı tarafındaki sorun kayıtları: çökme, donma, kasma ve yakalanmamış hatalar.
 *
 * Kayıtlar önce bu cihazda tutulur (sayfa kapansa da kaybolmaz), oturum açıkken sunucuya
 * gönderilir. Plaka, ad gibi kişisel bilgiler yazılmaz; adreslerden de ayıklanır.
 */
import { prefs } from "./prefs.ts";

export type IncidentKind = "cokme" | "donma" | "kasma" | "hata";

export interface LocalIncident {
  kind: IncidentKind;
  message: string;
  detail?: string;
  page?: string;
  count: number;
  /** ISO zaman */
  firstAt: string;
  lastAt: string;
  /** Sunucuya henüz gönderilmemiş tekrar sayısı */
  unsent: number;
}

const LOG_KEY = "automob_log";
const LIVE_PREFIX = "automob_live_";
const MAX_LOCAL = 50;
const BATCH = 20;

/** Bu süreyi aşan tek parça işlem arayüzü takılmış gösterir / dondurur. */
const JANK_MS = 1000;
const FREEZE_MS = 5000;
/** Bundan önceki takılmalar açılışa sayılır, kullanım sırasındakilerle karışmaz. */
const STARTUP_MS = 10_000;

/** Adreslerden sorgu metnini, plakayı ve müşteri numarasını çıkarır. */
export function scrub(text: string): string {
  return text
    .replace(/\?[^\s:)]*/g, "")
    .replace(/\/vehicles\/[^/\s]+/g, "/vehicles/{plaka}")
    .replace(/\/customers\/[^/\s]+/g, "/customers/{no}");
}

/** Aynı olay listede varsa sayacını artırır, yoksa başa ekler. */
export function mergeIncident(
  list: readonly LocalIncident[],
  kind: IncidentKind, message: string, detail: string | undefined, page: string | undefined, now: string,
): LocalIncident[] {
  const same = list.find((i) => i.kind === kind && i.message === message);
  const next: LocalIncident = same
    ? { ...same, detail: detail ?? same.detail, page: page ?? same.page, count: same.count + 1, unsent: same.unsent + 1, lastAt: now }
    : { kind, message, detail, page, count: 1, unsent: 1, firstAt: now, lastAt: now };
  return [next, ...list.filter((i) => i !== same)].slice(0, MAX_LOCAL);
}

function load(): LocalIncident[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(LOG_KEY) ?? "[]");
    return Array.isArray(v) ? (v as LocalIncident[]).filter((i) => typeof i?.message === "string") : [];
  } catch {
    return [];
  }
}

function save(list: LocalIncident[]): void {
  try {
    localStorage.setItem(LOG_KEY, JSON.stringify(list));
  } catch {
    // depolama kapalı/dolu — kayıt tutulamaz, uygulama etkilenmez
  }
}

type Sender = (batch: { kind: IncidentKind; message: string; detail?: string; page?: string; count: number }[]) => Promise<void>;
let sender: Sender | null = null;
let flushTimer: number | undefined;
let flushing = false;

function scheduleFlush(ms: number): void {
  if (!sender || flushTimer !== undefined) return;
  flushTimer = window.setTimeout(() => {
    flushTimer = undefined;
    void flush();
  }, ms);
}

async function flush(): Promise<void> {
  if (!sender || flushing) return;
  const batch = load().filter((i) => i.unsent > 0).slice(0, BATCH);
  if (batch.length === 0) return;
  flushing = true;
  let ok = true;
  try {
    await sender(batch.map((i) => ({ kind: i.kind, message: i.message, detail: i.detail, page: i.page, count: i.unsent })));
    // Gönderim sürerken eklenen tekrarlar korunur
    const sent = new Map(batch.map((i) => [i.kind + i.message, i.unsent]));
    save(load().map((i) => ({ ...i, unsent: Math.max(0, i.unsent - (sent.get(i.kind + i.message) ?? 0)) })));
  } catch {
    ok = false; // sunucu yok ya da meşgul — kayıt cihazda bekler
  } finally {
    flushing = false;
  }
  if (!ok || load().some((i) => i.unsent > 0)) scheduleFlush(ok ? 1000 : 60_000);
}

export const diagnostics = {
  report(kind: IncidentKind, message: string, detail?: string): void {
    if (!prefs.get().logging) return;
    const page = location.hash.slice(0, 40) || "#giris";
    save(mergeIncident(
      load(), kind, scrub(message).slice(0, 300), detail && scrub(detail).slice(0, 2000), page, new Date().toISOString(),
    ));
    scheduleFlush(2000);
  },

  list: load,

  clear(): void {
    save([]);
  },

  /** Oturum açılınca verilir; bekleyen kayıtlar gönderilmeye başlar. */
  setSender(fn: Sender): void {
    sender = fn;
    scheduleFlush(3000);
  },
};

function describe(e: unknown): { message: string; detail?: string } {
  if (e instanceof Error) return { message: `${e.name}: ${e.message}`, detail: e.stack };
  return { message: String(e) };
}

function reportBlock(ms: number, at: number): void {
  if (ms < JANK_MS) return;
  const when = at < STARTUP_MS ? "Açılışta arayüz" : "Arayüz";
  diagnostics.report(
    ms >= FREEZE_MS ? "donma" : "kasma",
    `${when} ${ms >= FREEZE_MS ? "dondu" : "takıldı"}`,
    `${Math.round(ms)} ms boyunca yanıt vermedi`,
  );
}

/** Ana iş parçacığını tıkayan işler. Tarayıcı desteklemiyorsa zamanlayıcı gecikmesinden bulunur. */
function watchBlocking(): void {
  if (typeof PerformanceObserver !== "undefined" && PerformanceObserver.supportedEntryTypes?.includes("longtask")) {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) reportBlock(e.duration, e.startTime);
    }).observe({ type: "longtask", buffered: true });
    return;
  }
  let last = performance.now();
  // Gizli sekmede zamanlayıcılar kısılır; bu, donma değildir
  document.addEventListener("visibilitychange", () => { last = Infinity; });
  window.setInterval(() => {
    const t = performance.now();
    const late = t - last - 500;
    last = document.hidden ? Infinity : t;
    if (late < 60_000) reportBlock(late, t); // daha uzunu bilgisayarın uykuya geçmesidir
  }, 500);
}

/**
 * Açık ve görünür her sekme "yaşıyorum" damgası basar, düzgün kapanınca siler. Açılışta sahipsiz
 * bir damga bulunursa o sekme çökmüş ya da donup kapatılmıştır.
 */
function watchCrashes(): void {
  try {
    const mine = LIVE_PREFIX + Math.random().toString(36).slice(2);
    const others = Object.keys(localStorage)
      .filter((k) => k.startsWith(LIVE_PREFIX))
      .map((k) => [k, localStorage.getItem(k)] as const);
    window.setTimeout(() => {
      for (const [key, seen] of others) {
        if (localStorage.getItem(key) !== seen) continue; // başka pencerede hâlâ açık
        localStorage.removeItem(key);
        diagnostics.report("cokme", "Sayfa beklenmedik şekilde kapandı", `Son görülme: ${seen}`);
      }
    }, 9000);

    const beat = () => {
      try {
        // Arka plandaki sekmeyi tarayıcı kendisi kapatabilir; çökme sayılmaz
        if (document.hidden) localStorage.removeItem(mine);
        else localStorage.setItem(mine, new Date().toISOString());
      } catch { /* depolama dolu */ }
    };
    beat();
    window.setInterval(beat, 3000);
    document.addEventListener("visibilitychange", beat);
    window.addEventListener("pageshow", beat);
    window.addEventListener("pagehide", () => localStorage.removeItem(mine));
  } catch {
    // depolama kapalı — çökme izi tutulamaz
  }
}

/** Uygulama kodundan önce çağrılır ki açılıştaki hatalar da kaydedilsin. */
export function initDiagnostics(): void {
  window.addEventListener("error", (e) => {
    if (e.message?.startsWith("ResizeObserver loop")) return; // tarayıcının zararsız uyarısı
    const d = describe(e.error ?? e.message);
    diagnostics.report("hata", d.message, d.detail ?? `${e.filename}:${e.lineno}`);
  });
  window.addEventListener("unhandledrejection", (e) => {
    const d = describe(e.reason);
    diagnostics.report("hata", d.message, d.detail);
  });
  watchBlocking();
  watchCrashes();
}
