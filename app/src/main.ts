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

import { AutomobScene, type ViewName } from "./scene/AutomobScene";
import type { BodyType, RegionId, OpenablePart } from "./scene/carWireframe";
import { BODY_CONFIGS, ALL_REGION_IDS } from "./scene/carWireframe";
import { demoVehicle, VEHICLE_COLORS } from "./data/demoVehicle";
import { service } from "./data/service";
import { CATALOG, REGION_LABELS, type CatalogItem } from "./data/catalog";
import { store, formatDate } from "./state/store";
import { auth } from "./state/auth";
import type { RegionMode } from "./scene/regions";
import { computeReminders, type Reminder } from "./domain/reminders";
import { api, ApiHttpError, type ApiReminder } from "./api/client";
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
  await runSplash(() => start());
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

  document.getElementById("logout-btn")!.addEventListener("click", () => {
    auth.logout();
    location.reload();
  });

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

/** Bir aracın dosyasını (veri + geçmiş + öneriler + kaporta) backend'den çekip yerel duruma yazar. */
async function loadVehicleByPlate(plate: string): Promise<boolean> {
  if (!apiOnline) return false;
  try {
    const [veh, recs, sugs, panels] = await Promise.all([
      api.getVehicle(plate),
      api.getRecords(plate),
      api.getSuggestions(plate),
      api.getPanels(plate),
    ]);
    Object.assign(demoVehicle, veh, { color: veh.color ?? "#26466d" });
    vehicleGeneration++;
    store.loadVehicleData({
      suggestions: sugs.map((s) => ({
        id: s.id,
        region: s.region as RegionId,
        title: s.title,
        price: s.price,
        note: s.note ?? undefined,
      })),
      panels: panels.map((p) => ({
        panelId: p.panelId,
        state: p.state as PanelState,
        note: p.note ?? undefined,
      })),
      history: recs.map((r) => ({
        dateIso: r.dateIso,
        km: r.km,
        items: r.items.map((it) => ({
          region: it.region as RegionId | null,
          title: it.title,
          price: it.price,
          photos: it.photos ?? undefined,
        })),
      })),
    });
    return true;
  } catch (e) {
    console.warn("Araç verisi alınamadı:", e);
    return false;
  }
}

/** Açılışta backend'den statik yapılandırmayı (servis, katalog) ve ilk aracı yükler. */
async function bootstrap(): Promise<void> {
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
        Object.assign(demoVehicle, {
          plate: "—",
          customerId: "—",
          model: "Kayıtlı araç bulunamadı",
          year: new Date().getFullYear(),
          vin: "—",
          km: 0,
          owner: auth.user.name,
          phone: "—",
        });
        store.setSuggestions([]);
        store.replacePanelStatus([]);
        store.history.splice(0, store.history.length);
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
async function refreshReminders(): Promise<void> {
  if (apiOnline) {
    try {
      const list = await api.getReminders(demoVehicle.plate);
      store.setReminders(list.map(mapApiReminder));
      return;
    } catch (e) {
      console.warn("Hatırlatmalar API'den alınamadı, yerel hesaba dönüldü:", e);
    }
  }
  store.setReminders(computeReminders(store.history, demoVehicle.km));
}

// ---------- Uygulama ----------

async function start(): Promise<void> {
  await bootstrap();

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
  const scene = new AutomobScene(viewport, gl, overlay, demoVehicle.bodyType, { canEdit: !isMusteri });
  scene.setVehicleColor(demoVehicle.color);
  scene.setPlateText(demoVehicle.plate);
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
    const suggest = new Set([
      ...store.suggestions.map((s) => `${s.region}::${s.title}`),
      ...store.cart.filter((i) => i.kind === "oneri").map((i) => `${i.region}::${i.title}`),
    ]).size;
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
    for (const b of bodySeg) b.classList.toggle("active", b.dataset.body === body);
  }
  setActiveBody(demoVehicle.bodyType);
  for (const b of bodySeg) {
    b.addEventListener("click", () => {
      const body = b.dataset.body as BodyType;
      const previous = demoVehicle.bodyType;
      if (body === previous) return;
      demoVehicle.bodyType = body;
      scene.setBodyType(body);
      syncScene();
      syncPartButtons();
      renderMeta(body);
      setActiveBody(body);
      // Kasa tipi araç dosyasının parçası — seçim kalıcı olmalı, yoksa yenilemede
      // eski modele döner. Yazma yalnızca işletme rolünde anlamlı.
      if (apiOnline && auth.user?.role !== "musteri") {
        const gen = vehicleGeneration;
        api.updateVehicle(demoVehicle.plate, { bodyType: body }).catch(() => {
          if (gen !== vehicleGeneration) return; // arada başka araca geçildi
          demoVehicle.bodyType = previous;
          scene.setBodyType(previous);
          syncScene();
          syncPartButtons();
          renderMeta(previous);
          setActiveBody(previous);
          showToast("Kasa tipi kaydedilemedi.");
        });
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
          api.updateVehicle(demoVehicle.plate, { color: opt.hex }).catch(() => {
            if (gen !== vehicleGeneration) return;
            demoVehicle.color = previous;
            scene.setVehicleColor(previous);
            setActiveColor(previous);
            showToast("Araç rengi kaydedilemedi.");
          });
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
    for (const b of camButtons) b.classList.toggle("active", b.dataset.view === name);
  }
  for (const b of camButtons) {
    b.addEventListener("click", () => {
      scene.setView(b.dataset.view as ViewName);
      setActiveCam(b.dataset.view!);
      syncPartButtons(); // "Motor Bölmesi" görünümü kaputu otomatik açar
    });
  }
  scene.onViewInterrupted = () => setActiveCam("orbit");

  // ---------- Görünümler (sekme + hash) ----------
  type Tab = "servis" | "musteriler" | "musteri" | "kaporta";
  const tabButtons = [...document.querySelectorAll<HTMLButtonElement>(".tab")];
  if (isMusteri) {
    document.querySelector('.tab[data-tab="servis"]')!.classList.add("hidden");
    document.querySelector('.tab[data-tab="musteriler"]')!.classList.add("hidden");
  }

  function parseTab(hash: string): Tab {
    if (hash === "#kaporta") return "kaporta";
    if (hash === "#musteri") return "musteri";
    if (hash === "#musteriler") return "musteriler";
    return "servis";
  }

  function switchTab(tab: Tab): void {
    const effective: Tab = isMusteri && (tab === "servis" || tab === "musteriler") ? "musteri" : tab;
    closeCatalog();
    setPartsPopoverOpen(false);
    for (const b of tabButtons) b.classList.toggle("active", b.dataset.tab === effective);
    syncTabIndicator();
    document.getElementById("view-servis")!.classList.toggle("hidden", effective !== "servis");
    document.getElementById("view-musteriler")!.classList.toggle("hidden", effective !== "musteriler");
    document.getElementById("view-musteri")!.classList.toggle("hidden", effective !== "musteri");
    document.getElementById("view-kaporta")!.classList.toggle("hidden", effective !== "kaporta");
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
      ? latestRec.items.map((i) => ({ title: i.title, price: i.price ?? 0, photos: i.photos }))
      : doneCart.map((i) => ({ title: i.title, price: i.price, photos: i.photos }));

    const mergedSuggestions: { region: RegionId; title: string; price: number; photos?: string[] }[] =
      store.suggestions.map((s) => ({ region: s.region, title: s.title, price: s.price }));
    for (const c of store.cart.filter((i) => i.kind === "oneri")) {
      if (!mergedSuggestions.some((s) => s.region === c.region && s.title === c.title)) {
        mergedSuggestions.push({ region: c.region, title: c.title, price: c.price, photos: c.photos });
      }
    }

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
      date: latestRec
        ? formatDate(latestRec.dateIso)
        : new Date().toLocaleDateString("tr-TR", { day: "2-digit", month: "short", year: "numeric" }),
      km: latestRec ? latestRec.km : demoVehicle.km,
      plate: demoVehicle.plate,
      model: demoVehicle.model,
      bodyLabel: BODY_CONFIGS[demoVehicle.bodyType].label,
      snapshot: scene.captureReport(modes),
      operations,
      suggestions: mergedSuggestions.map((s) => ({ title: s.title, price: s.price, photos: s.photos })),
      total,
    };
  }

  async function saveAndReport(): Promise<void> {
    if (saving) return;
    const done = store.cart.filter((i) => i.kind === "islem");
    const cartSuggests = store.cart.filter((i) => i.kind === "oneri");
    if (done.length === 0) return;

    const saveBtn = document.getElementById("save-btn") as HTMLButtonElement;
    saving = true;
    saveBtn.disabled = true;

    try {
      const data = buildReportData(); // kayıttan önce (fotoğraflı işlemler sepette)
      const record = store.save(demoVehicle.km);
      if (!record) return;
      lastReport = data;
      openReport(data);

      if (apiOnline) {
        const plate = demoVehicle.plate;
        const cleanPhotos = (photos?: string[]) => {
          const kept = photos?.filter((u) => !u.startsWith("blob:") && !u.startsWith("data:"));
          return kept?.length ? kept : null;
        };
        try {
          await api.createRecord(plate, {
            km: demoVehicle.km,
            items: done.map((i) => ({
              region: i.region,
              title: i.title,
              price: i.price,
              photos: cleanPhotos(i.photos),
            })),
          });
          for (const s of cartSuggests) {
            const exists = store.suggestions.some((ex) => ex.region === s.region && ex.title === s.title);
            if (!exists) {
              await api.createSuggestion(plate, {
                region: s.region,
                title: s.title,
                price: s.price,
                note: s.note ?? null,
              });
            }
          }
          const freshSugs = await api.getSuggestions(plate);
          store.setSuggestions(freshSugs.map((s) => ({
            id: s.id,
            region: s.region as RegionId,
            title: s.title,
            price: s.price,
            note: s.note ?? undefined,
          })));
          customerSearch?.refresh();
          showToast("Servis kaydı backend'e işlendi.");
        } catch {
          showToast("Backend'e yazılamadı — yerel kayıt tutuldu.");
        }
      }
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
  async function changeKm(km: number): Promise<void> {
    const previous = demoVehicle.km;
    demoVehicle.km = km;
    renderMeta(demoVehicle.bodyType);
    store.notify();

    if (apiOnline) {
      const gen = vehicleGeneration;
      try {
        const updated = await api.updateVehicle(demoVehicle.plate, { km });
        if (gen !== vehicleGeneration) return; // arada başka araca geçildi
        if (updated.km !== km) {
          demoVehicle.km = updated.km;
          renderMeta(demoVehicle.bodyType);
          store.notify();
          showToast(`Km geriye alınamaz — ${updated.km.toLocaleString("tr-TR")} km olarak kaldı.`);
        }
        customerSearch?.refresh();
      } catch (e) {
        if (gen !== vehicleGeneration) return;
        demoVehicle.km = previous;
        renderMeta(demoVehicle.bodyType);
        store.notify();
        showToast(e instanceof ApiHttpError ? e.message : "Km kaydedilemedi — sunucuya yazılamadı.");
        return;
      }
    }
    await refreshReminders();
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
    onKmChange: (km) => void changeKm(km),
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
    let plate: string;
    try {
      plate = (await api.getCustomerVehicle(customerId)).plate;
    } catch {
      showToast("Müşteri bilgisi alınamadı.");
      return;
    }
    lastReport = null;
    closeCatalog();
    scene.focusRegion(null, { resetCamera: false });
    scene.setAllParts(false);
    if (!(await loadVehicleByPlate(plate))) {
      showToast("Araç verisi yüklenemedi.");
      return;
    }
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
    // İyimser güncelleme: arayüz anında değişir, yazma arka planda gider.
    // Hata olursa sunucudaki gerçek durumu geri yükleyip kullanıcıyı uyarırız.
    onChange: (panelId, state, note) => {
      if (!apiOnline) {
        showToast("Çevrimdışı — kaporta durumu yalnızca bu oturumda saklandı.");
        return;
      }
      const plate = demoVehicle.plate;
      const gen = vehicleGeneration;
      void api.setPanel(plate, panelId, { state, note })
        .catch(async (err) => {
          if (gen !== vehicleGeneration) return;
          console.warn("Kaporta durumu kaydedilemedi:", err);
          showToast("Kaporta durumu kaydedilemedi — sunucudaki hâline dönüldü.");
          try {
            const fresh = await api.getPanels(plate);
            if (gen !== vehicleGeneration) return;
            store.replacePanelStatus(fresh.map((p) => ({
              panelId: p.panelId, state: p.state as PanelState, note: p.note ?? undefined,
            })));
          } catch { /* sunucuya hiç ulaşılamıyor — yerel durum kalsın */ }
        });
    },
  });

  store.subscribe(() => {
    scene.setPanelStateColors(store.panelStatus);
  });
  scene.setPanelStateColors(store.panelStatus);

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
  }
}

void boot();
