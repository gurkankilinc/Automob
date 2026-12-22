// Tema, ilk boyamadan önce uygulanmalı (flaş önlemek için en üstte)
import { theme } from "./state/theme";

// Yazı tipleri — yalnızca Türkçe dahil latin + latin-ext alt kümeleri (4G/mobil boyut optimizasyonu)
import "@fontsource/chakra-petch/latin-500.css";
import "@fontsource/chakra-petch/latin-ext-500.css";
import "@fontsource/chakra-petch/latin-600.css";
import "@fontsource/chakra-petch/latin-ext-600.css";
import "@fontsource/chakra-petch/latin-700.css";
import "@fontsource/chakra-petch/latin-ext-700.css";
import "@fontsource/exo-2/latin-400.css";
import "@fontsource/exo-2/latin-ext-400.css";
import "@fontsource/exo-2/latin-600.css";
import "@fontsource/exo-2/latin-ext-600.css";
import "@fontsource/jetbrains-mono/latin-500.css";
import "@fontsource/jetbrains-mono/latin-ext-500.css";
import "./style.css";
import "./styles/header.css";
import "./styles/service-panel.css";
import "./styles/customer-view.css";
import "./styles/auth.css";
import "./styles/scene.css";
import "./styles/catalog-drawer.css";
import "./styles/panels.css";
import "./styles/report.css";
import "./styles/customers.css";
import "./styles/settings.css";

import { applyPrefsToDocument, prefs, reducedMotion } from "./state/prefs";
import { diagnostics, initDiagnostics } from "./state/diagnostics";
import { initSettingsView } from "./ui/settingsView";
import { AutomobScene, type SceneSettings, type ViewName } from "./scene/AutomobScene";
import type { BodyType, RegionId, OpenablePart } from "./scene/carWireframe";
import { BODY_CONFIGS, ALL_REGION_IDS } from "./scene/carWireframe";
import { demoVehicle, VEHICLE_COLORS } from "./data/demoVehicle";
import { service } from "./data/service";
import { CATALOG, REGION_LABELS, type CatalogItem } from "./data/catalog";
import { store, formatDate, type PanelStatus, type ServiceRecord, type SuggestionItem } from "./state/store";
import { auth } from "./state/auth";
import type { RegionMode } from "./scene/regions";
import { computeReminders, type Reminder } from "./domain/reminders";
import { initBackdropPicker } from "./ui/backdropPicker";
import { clearRecordKey, recordKey } from "./state/recordKey";
import { createFieldWriter, type FieldWriter } from "./domain/fieldWriter";
import { api, ApiHttpError, type ApiRecord, type ApiReminder, type ApiSuggestion } from "./api/client";
import { initServicePanel } from "./ui/servicePanel";
import { initCustomerView } from "./ui/customerView";
import { initCustomerSearch } from "./ui/customerSearch";
import { initPanelDiagram, cyclePanelState } from "./ui/panelDiagram";
import { BODY_PANELS, PANEL_STATE_ORDER, PANEL_STATE_LABEL } from "./data/bodyPanels";
import type { PanelId, PanelState } from "./data/bodyPanels";
import { openCatalog, closeCatalog, isCatalogOpen } from "./ui/catalogModal";
import { openReport, type ReportData } from "./ui/report";
import { showToast } from "./ui/toast";
import { initLoginStage, setAuthBusy, playLaunch, stopLoginStage } from "./ui/loginStage";
import { runSplash } from "./ui/splash";
import { initChrome, syncTabIndicator } from "./ui/chrome";

let apiOnline = false;
let started = false;
/**
 * Yüklenen araç her değiştiğinde artar. Yanıtı beklenen bir yazma, dönüşte
 * bu değer değişmişse (arada başka müşteriye geçildiyse) sonucu uygulamaz.
 */
let vehicleGeneration = 0;
/** Alan bazında yazma sıraları (km, renk, kasa, panel) — araç değişince sıfırlanır. */
const fieldWriters = new Map<string, FieldWriter<unknown>>();

/** `confirmed`: sunucuda olduğu bilinen değer (iyimser değişiklikten önceki). */
function fieldWriter<T>(field: string, confirmed: T): FieldWriter<T> {
  let w = fieldWriters.get(field);
  if (!w) {
    w = createFieldWriter<unknown>(confirmed);
    fieldWriters.set(field, w);
  }
  return w as FieldWriter<T>;
}

const ROLE_LABEL: Record<string, string> = { isletme: "İşletme", musteri: "Müşteri" };

// ---------- Giriş ekranı ----------

function showLogin(): void {
  document.getElementById("login-screen")!.classList.remove("hidden");
  document.getElementById("app-root")!.classList.add("hidden");
}

function showApp(): void {
  document.getElementById("login-screen")!.classList.add("hidden");
  const root = document.getElementById("app-root")!;
  root.classList.remove("hidden");
  root.classList.add("entering");
  showUser();
}

function showUser(): void {
  const user = auth.user!;
  document.getElementById("user-name")!.textContent = user.name;
  document.getElementById("user-role")!.textContent = ROLE_LABEL[user.role] ?? user.role;
}

/**
 * Panele geçiş. Ağır kurulum (3B sahne + ilk veri çekimi) açılış ekranının
 * arkasında koşar, böylece yarım kurulmuş panel görünmez.
 */
async function enterApp(): Promise<void> {
  stopLoginStage();
  showApp();
  initChrome();
  if (started) return;
  started = true;
  try {
    await runSplash(() => start());
  } catch (e) {
    // Sessiz, yarım bir panel yerine nedeni ve çıkış yolunu göster
    console.error("Panel başlatılamadı:", e);
    diagnostics.report("cokme", "Panel başlatılamadı", e instanceof Error ? e.stack : String(e));
    showFatal();
  }
}

/** Panel kurulamadığında (çoğunlukla WebGL kapalı) görünen tam ekran uyarı. */
function showFatal(): void {
  const box = document.createElement("div");
  box.className = "fatal";
  box.setAttribute("role", "alert");
  box.innerHTML =
    `<h2>Panel başlatılamadı</h2>` +
    `<p>3B sahne açılamadı. Tarayıcıda donanım hızlandırmanın (WebGL) açık olduğunu denetleyip yeniden deneyin.</p>` +
    `<button class="cta" type="button">YENİDEN DENE</button>`;
  box.querySelector("button")!.addEventListener("click", () => location.reload());
  document.body.appendChild(box);
}

const NOTICE_KEY = "automob_notice";

/** Token'ın süresi dolunca: oturumu kapat, giriş ekranını nedeni ile birlikte aç. */
function handleSessionExpired(): void {
  if (!auth.user) return;
  auth.logout();
  sessionStorage.setItem(NOTICE_KEY, "Oturum süresi doldu. Yeniden giriş yapın.");
  location.reload();
}

function setLoginError(msg: string | null): void {
  const el = document.getElementById("login-error")!;
  el.hidden = !msg;
  el.textContent = msg ?? "";
  if (!msg) return;
  el.classList.remove("shake");
  void el.offsetWidth; // reflow — aynı hata tekrarlansa da animasyon yeniden oynasın
  el.classList.add("shake");
}

async function attemptLogin(email: string, password: string): Promise<void> {
  const btn = document.getElementById("login-submit") as HTMLButtonElement;
  btn.disabled = true;
  setAuthBusy(true);
  setLoginError(null);

  try {
    await auth.login(email, password);
  } catch (e) {
    // Yalnızca kimlik doğrulama hataları buraya düşsün; panel kurulumundaki bir
    // hata "şifre yanlış" diye raporlanmasın.
    setLoginError(
      e instanceof ApiHttpError
        ? e.status === 401
          ? "E-posta veya şifre hatalı."
          : e.message || "Sunucu hatası oluştu."
        : "Sunucuya ulaşılamıyor. Backend'in çalıştığından emin olun.",
    );
    btn.disabled = false;
    setAuthBusy(false);
    return;
  }

  await playLaunch();
  await enterApp();
  setAuthBusy(false);
  btn.disabled = false;
}

function logout(): void {
  auth.logout();
  location.reload();
}

function initLoginScreen(): void {
  initLoginStage();

  document.getElementById("login-form")!.addEventListener("submit", (e) => {
    e.preventDefault();
    const email = (document.getElementById("login-email") as HTMLInputElement).value.trim();
    const password = (document.getElementById("login-password") as HTMLInputElement).value;
    void attemptLogin(email, password);
  });

  const demoCreds: Record<string, [string, string]> = {
    isletme: ["servis@ustamotors.com", "servis123"],
    musteri: ["musteri@example.com", "musteri123"],
  };
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-demo]")) {
    btn.addEventListener("click", () => {
      const [email, password] = demoCreds[btn.dataset.demo!];
      (document.getElementById("login-email") as HTMLInputElement).value = email;
      (document.getElementById("login-password") as HTMLInputElement).value = password;
      void attemptLogin(email, password);
    });
  }

  document.getElementById("logout-btn")!.addEventListener("click", logout);

  // Delegated theme toggle listener (tüm tema düğmeleri için — SVG/path dahil güvenli tıklama)
  document.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>(".theme-toggle");
    if (btn) {
      e.preventDefault();
      theme.toggle();
    }
  });
}

// ---------- Backend veri yükleme ----------

function toSuggestion(s: ApiSuggestion): SuggestionItem {
  return { id: s.id, region: s.region as RegionId, title: s.title, price: s.price, note: s.note ?? undefined };
}

function toRecord(r: ApiRecord): ServiceRecord {
  return {
    dateIso: r.dateIso,
    km: r.km,
    items: r.items.map((it) => ({
      region: it.region as RegionId | null,
      title: it.title,
      price: it.price,
      note: it.note ?? undefined,
      photos: it.photos ?? undefined,
    })),
  };
}

/**
 * Bir aracın dosyasını (veri + geçmiş + öneriler + kaporta) backend'den çekip yerel duruma yazar.
 * `isCurrent` false dönerse (bu arada başka araç seçildiyse) yanıt uygulanmaz.
 */
async function loadVehicleByPlate(plate: string, isCurrent: () => boolean = () => true): Promise<boolean> {
  if (!apiOnline) return false;
  try {
    const [veh, recs, sugs, panels] = await Promise.all([
      api.getVehicle(plate),
      api.getRecords(plate),
      api.getSuggestions(plate),
      api.getPanels(plate),
    ]);
    if (!isCurrent()) return false;
    Object.assign(demoVehicle, veh, { color: veh.color ?? "#26466d" });
    vehicleGeneration++;
    fieldWriters.clear();
    store.loadVehicleData({
      suggestions: sugs.map(toSuggestion),
      panels: panels.map((p) => ({
        panelId: p.panelId,
        state: p.state as PanelState,
        note: p.note ?? undefined,
      })),
      history: recs.map(toRecord),
    });
    return true;
  } catch (e) {
    console.warn("Araç verisi alınamadı:", e);
    return false;
  }
}

/** Müşteriye gösterilecek araç yokken tanıtım aracının verisi yerine boş bir dosya kurar. */
function showEmptyVehicle(message: string): void {
  Object.assign(demoVehicle, {
    plate: "—",
    customerId: "—",
    model: message,
    year: new Date().getFullYear(),
    vin: "—",
    km: 0,
    owner: auth.user?.name ?? "—",
    phone: "—",
  });
  store.loadVehicleData({ history: [], suggestions: [], panels: [] });
}

/** Açılışta backend'den statik yapılandırmayı (servis, katalog) ve ilk aracı yükler. */
async function bootstrap(): Promise<void> {
  // Yükleme nerede kesilirse kesilsin müşteri başka bir aracın (tanıtım) verisini kendi aracı sanmasın
  if (auth.user?.role === "musteri") showEmptyVehicle("Araç bilgisi alınamadı");
  apiOnline = await api.ping();
  setBadge(apiOnline);
  if (!apiOnline) return;
  try {
    const [svc, cat] = await Promise.all([api.getService(), api.getCatalog()]);
    Object.assign(service, svc);
    for (const [region, items] of Object.entries(cat.regions)) {
      (CATALOG as Record<string, CatalogItem[]>)[region] = items.map((i) => ({
        title: i.title,
        price: i.price,
        group: i.group as CatalogItem["group"],
      }));
    }
    Object.assign(REGION_LABELS, cat.regionLabels);
  } catch (e) {
    apiOnline = false;
    setBadge(false);
    console.warn("Backend verisi alınamadı, yerel tohuma dönüldü:", e);
    return;
  }

  let loaded = false;
  if (auth.user?.role === "musteri") {
    try {
      const myVehicles = await api.getMyVehicles();
      if (myVehicles.length > 0) {
        loaded = await loadVehicleByPlate(myVehicles[0].plate);
      } else {
        showEmptyVehicle("Kayıtlı araç bulunamadı");
        showToast("Hesabınıza tanımlı araç bulunamadı.");
        return;
      }
    } catch (e) {
      console.warn("Müşteri araç listesi alınamadı:", e);
    }
  } else {
    loaded = await loadVehicleByPlate(demoVehicle.plate);
    if (!loaded) {
      try {
        const vehicles = await api.getMyVehicles();
        if (vehicles.length > 0) loaded = await loadVehicleByPlate(vehicles[0].plate);
      } catch { /* fallback da başarısız */ }
    }
  }

  if (!loaded) {
    apiOnline = false;
    setBadge(false);
  }
}

function setBadge(online: boolean): void {
  const b = document.getElementById("api-badge")!;
  b.classList.toggle("online", online);
  b.classList.toggle("offline", !online);
  b.querySelector(".api-text")!.textContent = online ? "API bağlı" : "çevrimdışı";
}

function mapApiReminder(r: ApiReminder): Reminder {
  return {
    id: r.id, title: r.title, region: r.region as RegionId | null, status: r.status,
    intervalKm: r.intervalKm, intervalMonths: r.intervalMonths,
    lastKm: r.lastKm, lastDate: r.lastDate, dueKm: r.dueKm, dueDate: r.dueDate,
    remainingKm: r.remainingKm, remainingDays: r.remainingDays,
  };
}

/**
 * Bakım hatırlatmalarını tazeler: backend açıksa oradan (tek doğruluk kaynağı),
 * kapalıysa store.history + demoVehicle.km üzerinden yerel olarak hesaplar
 * (aynı kural seti — bkz. data/maintenanceRules.ts).
 */
let reminderRequest = 0;
async function refreshReminders(): Promise<void> {
  const request = ++reminderRequest;
  const gen = vehicleGeneration;
  const stale = () => request !== reminderRequest || gen !== vehicleGeneration;
  if (apiOnline) {
    try {
      const list = await api.getReminders(demoVehicle.plate);
      if (!stale()) store.setReminders(list.map(mapApiReminder));
      return;
    } catch (e) {
      if (stale()) return;
      console.warn("Hatırlatmalar API'den alınamadı, yerel hesaba dönüldü:", e);
    }
  }
  store.setReminders(computeReminders(store.history, demoVehicle.km));
}

// ---------- Uygulama ----------

async function start(): Promise<void> {
  await bootstrap();
  if (apiOnline) diagnostics.setSender(api.sendIncidents);

  // Derin bağlantı: ?body=sedan|hatchback|suv (API'yi elle geçersiz kılar, test için)
  const bodyParam = new URLSearchParams(location.search).get("body");
  if (bodyParam && bodyParam in BODY_CONFIGS) demoVehicle.bodyType = bodyParam as BodyType;

  const isMusteri = auth.user?.role === "musteri";

  // Yarım kalan servis sepetini geri yükle (araç belli olduktan sonra). Taslaklar
  // işletmenin kaydedilmemiş işidir; müşteri aynı tarayıcıda girse de görmemeli.
  store.loadCartFor(demoVehicle.plate, { useDraft: !isMusteri, online: apiOnline });

  await refreshReminders();

  // ---------- Sahne ----------
  const viewport = document.getElementById("viewport")!;
  const gl = document.getElementById("gl") as HTMLCanvasElement;
  const overlay = document.getElementById("overlay") as HTMLCanvasElement;
  const sceneSettings = (): SceneSettings => {
    const { quality, shadows, autoRotate, pins } = prefs.get();
    return { quality, shadows, autoRotate, pins, reduced: reducedMotion() };
  };
  const scene = new AutomobScene(viewport, gl, overlay, demoVehicle.bodyType, {
    canEdit: !isMusteri, driveIn: prefs.get().driveIn, settings: sceneSettings(),
  });
  prefs.watch(() => scene.applySettings(sceneSettings()));
  scene.onSlow = (fps, ratio, lowered) => diagnostics.report(
    "kasma", "3B sahne yavaş çiziliyor",
    `${Math.round(fps)} kare/sn, ${ratio}x çözünürlük${lowered ? "; kalite bir kademe düşürüldü" : ""}\n${scene.stats().gpu}`,
  );
  scene.onContextLost = () => {
    diagnostics.report("cokme", "Ekran kartı bağlantısı koptu", "3B görüntü tarayıcı ya da sürücü tarafından durduruldu");
    showToast("3B görüntü kesildi, yeniden kuruluyor. Düzelmezse sayfayı yenileyin; sepetiniz korunur.");
  };
  scene.onContextRestored = () => showToast("3B görüntü geri geldi.");
  scene.setVehicleColor(demoVehicle.color);
  scene.setPlateText(demoVehicle.plate);
  await scene.ready;
  // Geliştirme derlemesinde sahneyi konsoldan incelenebilir yap (hata ayıklama).
  if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__scene = scene;

  const focusBanner = document.getElementById("focus-banner");
  const focusBannerText = document.getElementById("focus-banner-text");
  const focusResetBtn = document.getElementById("focus-reset-btn");

  function syncScene(): void {
    for (const id of ALL_REGION_IDS) {
      const mode = store.regionMode(id);
      scene.setRegionMode(id, mode);
      const firstCart = store.cart.find((i) => i.region === id);
      const firstSug = store.suggestions.find((s) => s.region === id);
      scene.setLabelText(
        id,
        firstCart
          ? firstCart.kind === "oneri"
            ? `${firstCart.title} — önerildi`
            : `${firstCart.title} · ${demoVehicle.km.toLocaleString("tr-TR")} km`
          : firstSug
            ? `${firstSug.title} — önerildi`
            : REGION_LABELS[id],
      );
    }
    const done = store.cart.filter((i) => i.kind === "islem").length;
    const suggest = store.pendingSuggestions().length;
    document.getElementById("op-summary")!.textContent = `${done} işlem · ${suggest} öneri`;
  }

  // Otomatik vurgulama: bir bölgeye kalem eklenince o bölgeye odaklan
  store.onAdd((region) => {
    scene.focusRegion(region);
    syncPartButtons();
  });

  // ---------- Üst bar: kimlik + kasa tipi ----------
  const metaEl = document.getElementById("car-meta")!;
  function renderMeta(body: BodyType): void {
    metaEl.textContent =
      `${demoVehicle.model} · ${BODY_CONFIGS[body].label} · ${demoVehicle.km.toLocaleString("tr-TR")} km`;
  }
  document.getElementById("plate")!.textContent = demoVehicle.plate;
  renderMeta(demoVehicle.bodyType);

  const bodySeg = [...document.querySelectorAll<HTMLButtonElement>("#body-seg button")];
  function setActiveBody(body: BodyType): void {
    for (const b of bodySeg) {
      b.classList.toggle("active", b.dataset.body === body);
      b.setAttribute("aria-pressed", String(b.dataset.body === body));
    }
  }
  setActiveBody(demoVehicle.bodyType);
  function applyBody(body: BodyType): void {
    demoVehicle.bodyType = body;
    scene.setBodyType(body);
    syncScene();
    syncPartButtons();
    renderMeta(body);
    setActiveBody(body);
  }
  for (const b of bodySeg) {
    b.addEventListener("click", () => {
      const body = b.dataset.body as BodyType;
      const previous = demoVehicle.bodyType;
      if (body === previous) return;
      applyBody(body);
      // Kasa tipi araç dosyasının parçası — seçim kalıcı olmalı, yoksa yenilemede
      // eski modele döner. Yazma yalnızca işletme rolünde anlamlı.
      if (apiOnline && auth.user?.role !== "musteri") {
        const gen = vehicleGeneration;
        const plate = demoVehicle.plate;
        void fieldWriter<BodyType>("bodyType", previous).write(
          async () => (await api.updateVehicle(plate, { bodyType: body })).bodyType,
          {
            fail: (confirmed) => {
              if (gen !== vehicleGeneration) return; // arada başka araca geçildi
              if (confirmed !== demoVehicle.bodyType) applyBody(confirmed);
              showToast("Kasa tipi kaydedilemedi.");
            },
          },
        );
      }
    });
  }

  // ---------- Araç rengi seçici ----------
  const colorRow = document.getElementById("color-row");
  const colorNameEl = document.getElementById("color-name");
  const colorBtns = new Map<string, HTMLButtonElement>();
  function setActiveColor(hex: string): void {
    const norm = hex.toLowerCase();
    const matched = VEHICLE_COLORS.find((c) => c.hex.toLowerCase() === norm);
    if (colorNameEl) colorNameEl.textContent = matched?.label ?? norm.toUpperCase();
    for (const [k, btn] of colorBtns) {
      const active = k === norm;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    }
  }
  if (colorRow) {
    for (const opt of VEHICLE_COLORS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "color-swatch";
      btn.style.backgroundColor = opt.hex;
      btn.title = opt.label;
      btn.setAttribute("aria-label", `Araç rengi: ${opt.label}`);
      btn.addEventListener("click", () => {
        const previous = demoVehicle.color;
        if (opt.hex.toLowerCase() === previous.toLowerCase()) return;
        demoVehicle.color = opt.hex;
        scene.setVehicleColor(opt.hex);
        setActiveColor(opt.hex);
        if (apiOnline && auth.user?.role !== "musteri") {
          const gen = vehicleGeneration;
          const plate = demoVehicle.plate;
          void fieldWriter("color", previous).write(
            async () => {
              await api.updateVehicle(plate, { color: opt.hex });
              return opt.hex;
            },
            {
              fail: (confirmed) => {
                if (gen !== vehicleGeneration) return;
                demoVehicle.color = confirmed;
                scene.setVehicleColor(confirmed);
                setActiveColor(confirmed);
                showToast("Araç rengi kaydedilemedi.");
              },
            },
          );
        }
      });
      colorRow.appendChild(btn);
      colorBtns.set(opt.hex.toLowerCase(), btn);
    }
    setActiveColor(demoVehicle.color);
  }

  // ---------- Açılır parçalar (kompakt Kapaklar açılır menüsü) ----------
  const PART_SHORT: Record<OpenablePart, string> = {
    hood: "Kaput", doorFL: "Sol Ön", doorFR: "Sağ Ön",
    doorRL: "Sol Arka", doorRR: "Sağ Arka", trunk: "Bagaj",
  };
  const PART_ORDER: OpenablePart[] = ["hood", "doorFL", "doorFR", "doorRL", "doorRR", "trunk"];
  const partsBox = document.getElementById("parts-box");
  const partsTrigger = document.getElementById("parts-trigger") as HTMLButtonElement | null;
  const partsBadge = document.getElementById("parts-badge");
  const partsPopover = document.getElementById("parts-popover");
  const partsBtnWrap = document.getElementById("parts-btns")!;
  const partsAllBtn = document.getElementById("parts-all") as HTMLButtonElement;
  const partBtns = new Map<OpenablePart, HTMLButtonElement>();
  for (const id of PART_ORDER) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = PART_SHORT[id];
    b.addEventListener("click", () => {
      scene.togglePart(id);
      syncPartButtons();
    });
    partsBtnWrap.appendChild(b);
    partBtns.set(id, b);
  }
  function setPartsPopoverOpen(open: boolean): void {
    if (!partsPopover || !partsTrigger) return;
    partsPopover.hidden = !open;
    partsTrigger.setAttribute("aria-expanded", open ? "true" : "false");
  }
  partsTrigger?.addEventListener("click", (e) => {
    e.stopPropagation();
    setPartsPopoverOpen(partsPopover?.hidden ?? true);
  });
  document.addEventListener("click", (e) => {
    if (partsPopover && !partsPopover.hidden && partsBox && !partsBox.contains(e.target as Node)) {
      setPartsPopoverOpen(false);
    }
  });
  function syncPartButtons(): void {
    let openCount = 0;
    let visibleCount = 0;
    for (const [id, b] of partBtns) {
      const exists = scene.hasPart(id);
      b.hidden = !exists;
      if (!exists) continue;
      visibleCount++;
      const open = scene.isPartOpen(id);
      if (open) openCount++;
      b.classList.toggle("open", open);
      b.setAttribute("aria-pressed", open ? "true" : "false");
      b.title = `${PART_SHORT[id]} — ${open ? "açık (kapatmak için tıkla)" : "kapalı (açmak için tıkla)"}`;
    }
    const hideBox = scene.getSceneMode() !== "mechanical" || visibleCount === 0;
    if (partsBox) partsBox.hidden = hideBox;
    if (hideBox) setPartsPopoverOpen(false);
    if (partsBadge) {
      partsBadge.hidden = openCount === 0;
      partsBadge.textContent = String(openCount);
    }
    partsAllBtn.hidden = visibleCount === 0;
    partsAllBtn.textContent = openCount > 0 ? "Tümünü kapat" : "Tümünü aç";
    scene.syncOverlayLayout();
  }
  partsAllBtn.addEventListener("click", () => {
    const anyOpen = PART_ORDER.some((id) => scene.isPartOpen(id));
    scene.setAllParts(!anyOpen);
    syncPartButtons();
  });
  scene.onPartToggled = () => syncPartButtons();
  syncPartButtons();

  const backdrop = initBackdropPicker(scene, showToast);

  // ---------- Odak çipi & Klavye (Esc) ----------
  focusResetBtn?.addEventListener("click", () => {
    scene.focusRegion(null);
    closeCatalog();
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !isCatalogOpen() && scene.activeRegion) {
      scene.focusRegion(null);
    }
  });

  // ---------- Kamera ön ayarları ----------
  const camButtons = [...document.querySelectorAll<HTMLButtonElement>(".cam")];
  function setActiveCam(name: string | null): void {
    for (const b of camButtons) {
      b.classList.toggle("active", b.dataset.view === name);
      b.setAttribute("aria-pressed", String(b.dataset.view === name));
    }
  }
  const { startView } = prefs.get();
  if (startView !== "orbit") scene.setView(startView);
  setActiveCam(startView);
  for (const b of camButtons) {
    b.addEventListener("click", () => {
      scene.setView(b.dataset.view as ViewName);
      setActiveCam(b.dataset.view!);
      syncPartButtons(); // "Motor Bölmesi" görünümü kaputu otomatik açar
    });
  }
  scene.onViewInterrupted = () => setActiveCam("orbit");

  // ---------- Görünümler (sekme + hash) ----------
  type Tab = "servis" | "musteriler" | "musteri" | "kaporta" | "ayarlar";
  const settingsBtn = document.getElementById("settings-btn")!;
  const tabButtons = [...document.querySelectorAll<HTMLButtonElement>(".tab")];
  if (isMusteri) {
    document.querySelector('.tab[data-tab="servis"]')!.classList.add("hidden");
    document.querySelector('.tab[data-tab="musteriler"]')!.classList.add("hidden");
  }

  function parseTab(hash: string): Tab {
    if (hash === "#kaporta") return "kaporta";
    if (hash === "#musteri") return "musteri";
    if (hash === "#musteriler") return "musteriler";
    if (hash.startsWith("#ayarlar")) return "ayarlar";
    return hash === "#servis" ? "servis" : prefs.get().startTab;
  }

  function switchTab(tab: Tab): void {
    const effective: Tab = isMusteri && (tab === "servis" || tab === "musteriler") ? "musteri" : tab;
    closeCatalog();
    setPartsPopoverOpen(false);
    for (const b of tabButtons) {
      b.classList.toggle("active", b.dataset.tab === effective);
      if (b.dataset.tab === effective) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    }
    if (effective === "ayarlar") settingsBtn.setAttribute("aria-current", "page");
    else settingsBtn.removeAttribute("aria-current");
    syncTabIndicator();
    document.getElementById("view-servis")!.classList.toggle("hidden", effective !== "servis");
    document.getElementById("view-musteriler")!.classList.toggle("hidden", effective !== "musteriler");
    document.getElementById("view-musteri")!.classList.toggle("hidden", effective !== "musteri");
    document.getElementById("view-kaporta")!.classList.toggle("hidden", effective !== "kaporta");
    document.getElementById("view-ayarlar")!.classList.toggle("hidden", effective !== "ayarlar");
    if (effective === "ayarlar") {
      settings.open(location.hash.split("/")[1]);
      return; // adresi bölüm adıyla birlikte ayarlar ekranı yazar
    }
    if (effective === "servis" || effective === "musteri" || effective === "kaporta") {
      const slotId = effective === "servis" ? "slot-servis" : effective === "musteri" ? "slot-musteri" : "slot-kaporta";
      const slot = document.getElementById(slotId)!;
      slot.appendChild(viewport); // tek sahne örneği görünümler arasında taşınır
      viewport.classList.remove("viewport-detached");
      scene.setSceneMode(effective === "kaporta" ? "body" : "mechanical");
      syncPartButtons();
    }
    if (location.hash !== `#${effective}`) history.replaceState(null, "", `#${effective}`);
  }

  for (const b of tabButtons) {
    b.addEventListener("click", () => switchTab(b.dataset.tab as Tab));
  }
  settingsBtn.addEventListener("click", () => switchTab("ayarlar"));
  window.addEventListener("hashchange", () => switchTab(parseTab(location.hash)));

  // ---------- Rapor ----------
  let lastReport: ReportData | null = null;
  let saving = false;
  let customerSearch: { refresh: () => void } | null = null;

  function buildReportData(): ReportData {
    const doneCart = store.cart.filter((i) => i.kind === "islem");
    const useLatestHistory = isMusteri && doneCart.length === 0 && store.history.length > 0;
    const latestRec = useLatestHistory ? store.history[0] : null;
    const operations = latestRec
      ? latestRec.items.map((i) => ({ title: i.title, price: i.price ?? 0, note: i.note, photos: i.photos }))
      : doneCart.map((i) => ({ title: i.title, price: i.price, note: i.note, photos: i.photos }));
    const mergedSuggestions = store.pendingSuggestions();

    const modes = new Map<RegionId, RegionMode>();
    for (const s of mergedSuggestions) modes.set(s.region, "suggest");
    if (latestRec) {
      for (const it of latestRec.items) if (it.region) modes.set(it.region, "done");
    } else {
      for (const i of doneCart) modes.set(i.region, "done"); // işlem, öneriyi ezer
    }

    const total = operations.reduce((sum, op) => sum + op.price, 0);
    return {
      serviceName: service.name,
      serviceContact: [service.tagline, service.phone].filter(Boolean).join(" · "),
      date: latestRec
        ? formatDate(latestRec.dateIso)
        : new Date().toLocaleDateString("tr-TR", { day: "2-digit", month: "short", year: "numeric" }),
      km: latestRec ? latestRec.km : demoVehicle.km,
      plate: demoVehicle.plate,
      model: demoVehicle.model,
      bodyLabel: BODY_CONFIGS[demoVehicle.bodyType].label,
      snapshot: scene.captureReport(modes),
      operations,
      suggestions: mergedSuggestions.map((s) => ({ title: s.title, price: s.price, note: s.note, photos: s.photos })),
      total,
    };
  }

  /** Süren km yazması; kayıt, sunucudaki km kesinleşmeden gönderilmez. */
  let kmWrite: Promise<boolean> = Promise.resolve(true);
  /** Son müşteri seçimi — artınca bekleyen eski seçimlerin yanıtı düşer. */
  let switchRequest = 0;

  /**
   * Önce sunucuya yazar, sepeti ancak kayıt onaylanınca boşaltır. Hata olursa sepet ve
   * taslağı olduğu gibi kalır; usta aynı düğmeyle yeniden dener.
   */
  async function saveAndReport(): Promise<void> {
    if (saving) return;
    const done = store.cart.filter((i) => i.kind === "islem");
    const cartSuggests = store.cart.filter((i) => i.kind === "oneri");
    if (done.length === 0) return;
    if (!apiOnline) {
      showToast("Çevrimdışı — kayıt yapılamadı. Sepetiniz bu cihazda duruyor; bağlantı gelince sayfayı yenileyip kaydedin.");
      return;
    }

    const saveBtn = document.getElementById("save-btn") as HTMLButtonElement;
    saving = true;
    switchRequest++; // yarıdaki müşteri geçişi kayıt sırasında aracı değiştirmesin
    saveBtn.disabled = true;

    try {
      if (!(await kmWrite)) return; // km yazılamadı — uyarısı gösterildi
      const plate = demoVehicle.plate;
      const cleanPhotos = (photos?: string[]) => {
        const kept = photos?.filter((u) => !u.startsWith("blob:") && !u.startsWith("data:"));
        return kept?.length ? kept : null;
      };
      const data = buildReportData(); // kayıttan önce (fotoğraflı işlemler sepette)
      let saved: ApiRecord;
      try {
        const body = {
          km: demoVehicle.km,
          items: done.map((i) => ({
            region: i.region,
            title: i.title,
            price: i.price,
            photos: cleanPhotos(i.photos),
            note: i.note ?? null,
          })),
        };
        saved = await api.createRecord(plate, { ...body, requestId: recordKey(plate, JSON.stringify(body)) });
        clearRecordKey(plate);
      } catch (e) {
        showToast(
          e instanceof ApiHttpError
            ? `Kayıt yapılamadı: ${e.message} Sepetiniz duruyor.`
            : "Sunucudan yanıt alınamadı, sepetiniz duruyor. Yeniden kaydedin; aynı kayıt iki kez açılmaz.",
        );
        return;
      }

      demoVehicle.km = Math.max(demoVehicle.km, saved.km);
      renderMeta(demoVehicle.bodyType);
      store.commitRecord(toRecord(saved), done.map((i) => i.id));
      lastReport = { ...data, km: saved.km, date: formatDate(saved.dateIso) };
      openReport(lastReport);

      // Buradan sonrası kaydı etkilemez: öneri hataları ayrı bildirilir
      let failed = 0;
      for (const s of cartSuggests) {
        if (store.suggestions.some((ex) => ex.region === s.region && ex.title === s.title)) continue;
        try {
          await api.createSuggestion(plate, { region: s.region, title: s.title, price: s.price, note: s.note ?? null });
        } catch {
          failed++;
        }
      }
      try {
        store.setSuggestions((await api.getSuggestions(plate)).map(toSuggestion));
      } catch (e) {
        console.warn("Öneriler tazelenemedi:", e);
      }
      customerSearch?.refresh();
      showToast(
        failed > 0
          ? `Servis kaydı işlendi; ${failed} öneri müşteriye iletilemedi, sepette bekliyor.`
          : "Servis kaydı işlendi.",
      );
      await refreshReminders();
    } finally {
      saving = false;
      saveBtn.disabled = !store.cart.some((i) => i.kind === "islem");
    }
  }

  document.getElementById("report-btn")!.addEventListener("click", () => {
    openReport(lastReport ?? buildReportData());
  });

  // ---------- Paneller ----------
  /**
   * Servis girişinde okunan km. Bakım hatırlatmaları sunucuda aracın km'sinden
   * hesaplandığı için değer önce backend'e yazılır, sonra hatırlatmalar tazelenir.
   * Sunucu km'yi geriye almaz — dönen kayıttaki değer esas alınır.
   */
  async function changeKm(km: number): Promise<boolean> {
    const previous = demoVehicle.km;
    const show = (value: number): void => {
      demoVehicle.km = value;
      renderMeta(demoVehicle.bodyType);
      store.notify();
    };
    if (!apiOnline && km < previous) {
      store.notify(); // giriş alanı eski değere dönsün
      showToast(`Km geriye alınamaz — ${previous.toLocaleString("tr-TR")} km olarak kaldı.`);
      return false;
    }
    show(km);

    if (apiOnline) {
      const gen = vehicleGeneration;
      const plate = demoVehicle.plate;
      const ok = await fieldWriter("km", previous).write(
        async () => (await api.updateVehicle(plate, { km })).km,
        {
          ok: (actual) => {
            if (gen !== vehicleGeneration) return; // arada başka araca geçildi
            if (actual !== km) {
              show(actual);
              showToast(`Km geriye alınamaz — ${actual.toLocaleString("tr-TR")} km olarak kaldı.`);
            }
            customerSearch?.refresh();
          },
          fail: (confirmed, e) => {
            if (gen !== vehicleGeneration) return;
            show(confirmed);
            showToast(e instanceof ApiHttpError ? e.message : "Km kaydedilemedi — sunucuya yazılamadı.");
          },
        },
      );
      if (gen !== vehicleGeneration) return true;
      if (!ok) return false;
    }
    void refreshReminders();
    return true;
  }

  initServicePanel({
    onRegionRowClick: (id) => {
      scene.focusRegion(id);
      if (!isMusteri) openCatalog(id);
    },
    onKaportaClick: () => switchTab("kaporta"),
    focusedRegion: () => scene.activeRegion,
    onCartChanged: syncScene,
    onSaveAndReport: saveAndReport,
    onKmChange: (km) => {
      kmWrite = changeKm(km);
    },
  });
  const customerView = initCustomerView({
    onTimelineRegionClick: (id) => {
      syncScene();
      scene.focusRegion(id);
      customerView.highlightRegion(id);
      syncPartButtons();
    },
  });

  scene.onRegionSelected = (id) => {
    const activeTab = parseTab(location.hash);
    if (activeTab === "servis" && !isMusteri) {
      openCatalog(id);
    } else if (activeTab === "musteri") {
      customerView.highlightRegion(id);
    }
  };
  scene.onFocusChanged = (id) => {
    if (focusBanner && focusBannerText) {
      focusBanner.hidden = id === null;
      focusBannerText.textContent = id ? `${REGION_LABELS[id]} · X-Ray Odak` : "";
    }
    if (id === null) {
      customerView.highlightRegion(null);
    }
    store.notify();
  };
  scene.onBodyPanelClicked = (panelId) => cyclePanelState(panelId as PanelId);
  scene.getPanelTooltip = (panelId) => {
    const def = BODY_PANELS.find((p) => p.id === panelId);
    const st = store.panelStatus[panelId as PanelId]?.state ?? "orijinal";
    return `${def?.label ?? panelId} · ${PANEL_STATE_LABEL[st]}`;
  };

  // ---------- Müşteriler (arama) — yalnızca işletme rolü ----------
  // Bir müşteri seçilince tüm panolar (3D şema, servis geçmişi, kaporta durumu,
  // hatırlatmalar) o müşterinin aracına geçer. Sepet araç başına saklandığından
  // önceki müşterinin yarım kalan işlemi kendi aracında kalır, karışmaz.
  async function switchToCustomer(customerId: string): Promise<void> {
    if (!apiOnline) {
      showToast("Müşteri seçimi için backend bağlantısı gerekli.");
      return;
    }
    if (saving) {
      showToast("Servis kaydı işleniyor — bitince müşteri değiştirebilirsiniz.");
      return;
    }
    const request = ++switchRequest;
    const isCurrent = () => request === switchRequest;
    let plate: string;
    try {
      plate = (await api.getCustomerVehicle(customerId)).plate;
    } catch {
      if (isCurrent()) showToast("Müşteri bilgisi alınamadı.");
      return;
    }
    const loaded = await loadVehicleByPlate(plate, isCurrent);
    if (!isCurrent()) return;
    if (!loaded) {
      showToast("Araç verisi yüklenemedi.");
      return;
    }
    lastReport = null;
    kmWrite = Promise.resolve(true);
    closeCatalog();
    scene.focusRegion(null, { resetCamera: false });
    scene.setAllParts(false);
    // Sepet araca bağlıdır: yeni müşterinin kendi taslağı (varsa) yüklenir,
    // öncekinin yarım kalan işlemi kendi aracında saklı kalır.
    store.loadCartFor(demoVehicle.plate, { useDraft: !isMusteri, online: apiOnline });
    scene.setBodyType(demoVehicle.bodyType);
    scene.setVehicleColor(demoVehicle.color);
    scene.setPlateText(demoVehicle.plate);
    setActiveColor(demoVehicle.color);
    syncPartButtons();
    setActiveBody(demoVehicle.bodyType);
    renderMeta(demoVehicle.bodyType);
    document.getElementById("plate")!.textContent = demoVehicle.plate;
    await refreshReminders();
    if (!isCurrent()) return;
    syncScene();
    switchTab("servis");
    showToast(`${demoVehicle.owner} yüklendi — ${demoVehicle.plate}`);
  }

  if (!isMusteri) {
    customerSearch = initCustomerSearch({
      isOnline: () => apiOnline,
      onSelect: (customerId) => void switchToCustomer(customerId),
    });
  }

  const legendEl = document.getElementById("panel-legend")!;
  legendEl.innerHTML = PANEL_STATE_ORDER.map((s: PanelState) => {
    const color = { "orijinal": "var(--panel-orijinal)", "lokal-boyali": "var(--panel-lokal)", "boyali": "var(--panel-boyali)", "degisen": "var(--panel-degisen)" }[s];
    return `<span class="panel-legend-item"><span class="sw" style="background:${color}"></span>${PANEL_STATE_LABEL[s]}</span>`;
  }).join("");
  document.getElementById("panel-hint")!.textContent = isMusteri ? "görüntüleme" : "tıkla / durum seç";
  initPanelDiagram({
    svgContainer: document.getElementById("panel-svg-wrap")!,
    listContainer: document.getElementById("panel-list")!,
    canEdit: !isMusteri,
    // İyimser güncelleme: arayüz anında değişir, yazma arka planda sırayla gider.
    // Hata olursa yalnızca o panel, sunucunun son onayladığı duruma döner.
    onChange: (panelId, next, previous) => {
      if (!apiOnline) {
        showToast("Çevrimdışı — kaporta durumu yalnızca bu oturumda saklandı.");
        return;
      }
      const plate = demoVehicle.plate;
      const gen = vehicleGeneration;
      void fieldWriter<PanelStatus>(`panel:${panelId}`, previous).write(
        async () => {
          await api.setPanel(plate, panelId, next);
          return next;
        },
        {
          fail: (confirmed, err) => {
            if (gen !== vehicleGeneration) return;
            console.warn("Kaporta durumu kaydedilemedi:", err);
            store.setPanelState(panelId, confirmed.state, confirmed.note);
            showToast("Kaporta durumu kaydedilemedi — önceki hâline dönüldü.");
          },
        },
      );
    },
  });

  store.subscribe(() => {
    scene.setPanelStateColors(store.panelStatus);
  });
  scene.setPanelStateColors(store.panelStatus);

  const settings = initSettingsView(document.getElementById("view-ayarlar")!, {
    isMusteri,
    isOnline: () => apiOnline,
    scene,
    backdrop,
    onServiceSaved: () => void refreshReminders(),
    onRenamed: showUser,
    onLogout: logout,
  });

  switchTab(parseTab(location.hash));
  syncScene();

  // Derin bağlantı: ?catalog=motor|fren|... ile kalem ekleme penceresini aç (yalnızca işletme)
  const catParam = new URLSearchParams(location.search).get("catalog");
  if (!isMusteri && catParam && ALL_REGION_IDS.includes(catParam as RegionId)) {
    openCatalog(catParam as RegionId);
  }
  // Derin bağlantı: ?report ile mevcut durumdan raporu aç
  if (new URLSearchParams(location.search).has("report")) {
    openReport(buildReportData());
  }

  // Geliştirme kolaylığı: ?open=hood,doorFL ve ?view=motorBay ile sahneyi hazırla
  // (yalnızca dev derlemesinde — görsel doğrulama/demo için).
  if (import.meta.env.DEV) {
    const q = new URLSearchParams(location.search);
    const open = q.get("open");
    if (open) {
      for (const id of open.split(",")) {
        if (PART_ORDER.includes(id as OpenablePart)) scene.setPartOpen(id as OpenablePart, true);
      }
      syncPartButtons();
    }
    const view = q.get("view");
    if (view) {
      scene.setView(view as ViewName);
      setActiveCam(view);
      syncPartButtons();
    }
  }
}

// ---------- Giriş ----------

async function boot(): Promise<void> {
  initDiagnostics();
  applyPrefsToDocument();
  api.setTroubleHandler((kind, request, ms) => {
    const [incident, text] = {
      "yavas": ["kasma", "Sunucu yavaş yanıt verdi"],
      "zaman-asimi": ["donma", "Sunucu yanıt vermedi"],
      "baglanti": ["hata", "Sunucuya ulaşılamadı"],
    }[kind] as ["kasma" | "donma" | "hata", string];
    diagnostics.report(incident, `${text}: ${request}`, `${Math.round(ms)} ms`);
  });
  api.setUnauthorizedHandler(handleSessionExpired);
  initLoginScreen();
  let authed = await auth.restore();

  // Geliştirme kolaylığı: ?demo=isletme|musteri ile demo hesabına otomatik giriş.
  // Yalnızca dev derlemesinde çalışır — üretim paketine dahil edilmez.
  if (!authed && import.meta.env.DEV) {
    const demo = new URLSearchParams(location.search).get("demo");
    const creds: Record<string, [string, string]> = {
      isletme: ["servis@ustamotors.com", "servis123"],
      musteri: ["musteri@example.com", "musteri123"],
    };
    if (demo && creds[demo]) {
      try {
        await auth.login(creds[demo][0], creds[demo][1]);
        authed = true;
      } catch { /* backend kapalı olabilir — normal giriş ekranına düş */ }
    }
  }

  if (authed) {
    await enterApp();
  } else {
    showLogin();
    const notice = sessionStorage.getItem(NOTICE_KEY);
    if (notice) setLoginError(notice);
  }
  sessionStorage.removeItem(NOTICE_KEY);
}

void boot();
