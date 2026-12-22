import type { RegionId } from "../scene/carWireframe";
import { CATALOG, GROUP_LABELS, REGION_LABELS, type CatalogItem } from "../data/catalog";
import { store, formatTL, type ItemKind } from "../state/store";
import { api, ApiHttpError } from "../api/client";
import { showToast } from "./toast";
import { openLightbox } from "./lightbox";
import { escapeHtml } from "./escapeHtml";

/**
 * Yerleşik (inline) katalog çekmecesi: sağdaki İşlem Sepeti sütununda açılır,
 * böylece ortadaki 3B X-Ray sahnesi hiçbir zaman karartılmaz.
 */

interface PhotoEntry {
  previewUrl: string;
  serverUrl: string | null;
  settled: boolean;
  uploading: Promise<void>;
}

let drawerEl: HTMLElement | null = null;
let cartCardEl: HTMLElement | null = null;
let titleEl: HTMLElement;
let bodyEl: HTMLElement;
let noteInput: HTMLInputElement;
let addBtn: HTMLButtonElement;
let photoBtn: HTMLButtonElement;
let fileInput: HTMLInputElement;
let stripEl: HTMLElement;

let current: RegionId | null = null;
const selected = new Set<string>();
let kind: ItemKind = "islem";
let entries: PhotoEntry[] = [];
let sessionId = 0;
const closeListeners = new Set<() => void>();

const GROUP_ORDER: CatalogItem["group"][] = ["paket", "parca", "iscilik"];

function build(): void {
  drawerEl = document.getElementById("catalog-drawer");
  cartCardEl = document.getElementById("cart-card");
  if (!drawerEl) {
    throw new Error("#catalog-drawer elementi bulunamadı.");
  }

  drawerEl.innerHTML = `
    <header class="drawer-head">
      <div class="drawer-title-wrap">
        <button class="drawer-back" id="cat-back" type="button">← Sepete dön</button>
        <h2 class="drawer-title" id="cat-title"></h2>
      </div>
      <button class="modal-close" id="cat-close" type="button" aria-label="Kapat">×</button>
    </header>
    <div class="drawer-body" id="cat-body"></div>
    <footer class="drawer-foot">
      <div class="foot-row">
        <div class="durum-toggle" role="group" aria-label="Kalem durumu">
          <button data-kind="islem" class="active" type="button" aria-pressed="true">İşlem yapıldı</button>
          <button data-kind="oneri" type="button" aria-pressed="false">Öneri</button>
        </div>
        <button id="cat-photo" class="chip-btn" type="button">Fotoğraf ekle</button>
        <input id="cat-file" type="file" accept="image/jpeg,image/png,image/webp" multiple hidden />
      </div>
      <div class="photo-strip" id="cat-photos" hidden></div>
      <input id="cat-note" class="note-input" maxlength="200" aria-label="Not (opsiyonel)" placeholder="Not (opsiyonel) — örn. aşınma %80" />
      <button id="cat-add" class="cta block" type="button">Sepete ekle</button>
    </footer>`;

  titleEl = drawerEl.querySelector("#cat-title")!;
  bodyEl = drawerEl.querySelector("#cat-body")!;
  noteInput = drawerEl.querySelector("#cat-note") as HTMLInputElement;
  addBtn = drawerEl.querySelector("#cat-add") as HTMLButtonElement;
  photoBtn = drawerEl.querySelector("#cat-photo") as HTMLButtonElement;
  fileInput = drawerEl.querySelector("#cat-file") as HTMLInputElement;
  stripEl = drawerEl.querySelector("#cat-photos")!;

  drawerEl.querySelector("#cat-close")!.addEventListener("click", () => close(false));
  drawerEl.querySelector("#cat-back")!.addEventListener("click", () => close(false));
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !isCatalogOpen()) return;
    e.stopPropagation(); // aynı Escape sahnedeki odağı da bozmasın
    close(false);
  });

  for (const b of drawerEl.querySelectorAll<HTMLButtonElement>(".durum-toggle button")) {
    b.addEventListener("click", () => {
      setKind(b.dataset.kind as ItemKind);
    });
  }

  photoBtn.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", () => {
    for (const file of Array.from(fileInput.files ?? [])) addPhoto(file);
    fileInput.value = "";
  });

  addBtn.addEventListener("click", () => void commit());
}

function setKind(next: ItemKind): void {
  kind = next;
  for (const b of drawerEl!.querySelectorAll<HTMLButtonElement>(".durum-toggle button")) {
    const active = b.dataset.kind === next;
    b.classList.toggle("active", active);
    b.setAttribute("aria-pressed", String(active));
  }
}

function addPhoto(file: File): void {
  const entry: PhotoEntry = {
    previewUrl: URL.createObjectURL(file),
    serverUrl: null,
    settled: false,
    uploading: Promise.resolve(),
  };
  entry.uploading = api.uploadPhotos([file])
    .then((urls) => {
      entry.serverUrl = urls[0] ?? null;
    })
    .catch((e: unknown) => {
      const i = entries.indexOf(entry);
      if (i < 0) return; // kaldırıldı ya da çekmece kapandı
      if (e instanceof ApiHttpError) {
        // Sunucu dosyayı reddetti: eklenmiş gibi görünmesin
        entries.splice(i, 1);
        URL.revokeObjectURL(entry.previewUrl);
        showToast(`Fotoğraf eklenmedi: ${e.message}`);
      } else {
        showToast("Fotoğraf yüklenemedi — yalnızca bu oturumda görünür, servis kaydına eklenmez.");
      }
    })
    .finally(() => {
      entry.settled = true;
      renderStrip();
    });
  entries.push(entry);
  renderStrip();
}

function renderStrip(): void {
  stripEl.hidden = entries.length === 0;
  photoBtn.classList.toggle("has", entries.length > 0);
  photoBtn.textContent = entries.length > 0 ? `${entries.length} fotoğraf` : "Fotoğraf ekle";
  stripEl.innerHTML = "";
  const previewUrls = entries.map((e) => e.previewUrl);
  entries.forEach((entry, i) => {
    const thumb = document.createElement("div");
    thumb.className = "photo-thumb" + (!entry.settled ? " uploading" : "");
    const img = document.createElement("img");
    img.src = entry.previewUrl;
    img.alt = `Fotoğraf ${i + 1}`;
    img.addEventListener("click", () => openLightbox(previewUrls, i));
    const rm = document.createElement("button");
    rm.className = "photo-rm";
    rm.type = "button";
    rm.textContent = "×";
    rm.setAttribute("aria-label", `Fotoğraf ${i + 1} kaldır`);
    rm.addEventListener("click", () => {
      URL.revokeObjectURL(entry.previewUrl);
      entries.splice(i, 1);
      renderStrip();
    });
    thumb.append(img, rm);
    stripEl.appendChild(thumb);
  });
}

function renderBody(): void {
  const region = current!;
  bodyEl.innerHTML = "";
  for (const group of GROUP_ORDER) {
    const items = CATALOG[region].filter((i) => i.group === group);
    if (items.length === 0) continue;
    const gh = document.createElement("div");
    gh.className = "cat-group-label";
    gh.textContent = GROUP_LABELS[group];
    bodyEl.appendChild(gh);
    for (const item of items) {
      const inCart = store.cart.some((c) => c.region === region && c.title === item.title);
      const row = document.createElement("button");
      row.type = "button";
      row.className = "cat-row" + (inCart ? " in-cart" : "");
      row.disabled = inCart;
      row.classList.toggle("selected", selected.has(item.title));
      if (!inCart) row.setAttribute("aria-pressed", String(selected.has(item.title)));
      row.innerHTML = `
        <span class="cat-check" aria-hidden="true"></span>
        <span class="cat-name">${escapeHtml(item.title)}</span>
        <span class="cat-price">${inCart ? "Sepette" : formatTL(item.price)}</span>`;
      if (!inCart) {
        row.addEventListener("click", () => {
          if (selected.has(item.title)) selected.delete(item.title);
          else selected.add(item.title);
          row.classList.toggle("selected", selected.has(item.title));
          row.setAttribute("aria-pressed", String(selected.has(item.title)));
          updateAddBtn();
        });
      }
      bodyEl.appendChild(row);
    }
  }
}

function updateAddBtn(): void {
  addBtn.textContent = selected.size > 0 ? `Sepete ekle (${selected.size})` : "Sepete ekle";
  addBtn.disabled = selected.size === 0;
}

async function commit(): Promise<void> {
  const sid = sessionId;
  const region = current!;
  const note = noteInput.value.trim();
  const pending = entries.filter((e) => !e.settled);

  addBtn.disabled = true;
  if (pending.length > 0) addBtn.textContent = "Yükleniyor…";
  await Promise.all(entries.map((e) => e.uploading));
  if (sid !== sessionId) return;

  const finalPhotos = entries.map((e) => {
    if (e.serverUrl) {
      URL.revokeObjectURL(e.previewUrl);
      return e.serverUrl;
    }
    return e.previewUrl;
  });
  const photoList = finalPhotos.length ? finalPhotos : undefined;
  let added = 0;
  for (const item of CATALOG[region]) {
    if (!selected.has(item.title)) continue;
    if (store.addItem(region, item.title, item.price, kind, note || undefined, photoList?.slice())) added++;
  }
  showToast(
    added > 0
      ? `${REGION_LABELS[region]}: ${added} kalem ${kind === "oneri" ? "öneri olarak " : ""}eklendi.`
      : "Kalem eklenemedi.",
  );
  entries = [];
  close(true);
}

export function openCatalog(region: RegionId): void {
  if (!drawerEl) build();
  sessionId++;
  for (const e of entries) URL.revokeObjectURL(e.previewUrl);
  current = region;
  selected.clear();
  setKind("islem");
  entries = [];

  titleEl.textContent = REGION_LABELS[region];
  noteInput.value = "";
  addBtn.disabled = false;
  renderStrip();
  renderBody();
  updateAddBtn();
  drawerEl!.classList.remove("hidden");
  cartCardEl?.classList.add("hidden");
  noteInput.focus({ preventScroll: true });
}

export function closeCatalog(): void {
  if (!isCatalogOpen()) return;
  close(false);
}

export function isCatalogOpen(): boolean {
  return !!drawerEl && !drawerEl.classList.contains("hidden");
}

export function onCatalogClose(fn: () => void): void {
  closeListeners.add(fn);
}

function close(committed: boolean): void {
  sessionId++;
  if (!committed) for (const e of entries) URL.revokeObjectURL(e.previewUrl);
  entries = [];
  drawerEl?.classList.add("hidden");
  cartCardEl?.classList.remove("hidden");
  if (!committed) {
    for (const fn of closeListeners) fn();
  }
}
