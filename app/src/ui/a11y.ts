/** Klavye ve odak yardımcıları. */

interface Layer {
  root: HTMLElement;
  close: () => void;
  returnTo: HTMLElement | null;
}

const layers: Layer[] = [];
const FOCUSABLE = 'button:not([disabled]):not([hidden]), a[href], input:not([disabled]), [tabindex="0"]';

function onKeydown(e: KeyboardEvent): void {
  const top = layers[layers.length - 1];
  if (!top) return;
  if (e.key === "Escape") {
    // Yalnızca en üstteki katman kapanır; alttaki rapor/katalog/sahne odağı etkilenmez
    e.preventDefault();
    e.stopImmediatePropagation();
    top.close();
    return;
  }
  if (e.key !== "Tab") return;
  const items = [...top.root.querySelectorAll<HTMLElement>(FOCUSABLE)];
  if (items.length === 0) return;
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  const outside = !top.root.contains(active);
  if (e.shiftKey ? outside || active === first : outside || active === last) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
  }
}

/** Tam ekran katmanı açar: odağı içine taşır, Tab'ı içeride tutar, Escape ile yalnızca onu kapatır. */
export function openLayer(root: HTMLElement, close: () => void, initialFocus?: HTMLElement | null): void {
  if (layers.some((l) => l.root === root)) return;
  if (layers.length === 0) window.addEventListener("keydown", onKeydown, true);
  layers.push({ root, close, returnTo: document.activeElement as HTMLElement | null });
  initialFocus?.focus({ preventScroll: true });
}

/** Katmanı yığından çıkarır ve odağı açılmadan önceki öğeye iade eder. */
export function closeLayer(root: HTMLElement): void {
  const i = layers.findIndex((l) => l.root === root);
  if (i < 0) return;
  const [layer] = layers.splice(i, 1);
  if (layers.length === 0) window.removeEventListener("keydown", onKeydown, true);
  if (layer.returnTo?.isConnected) layer.returnTo.focus({ preventScroll: true });
}

/** Tıklanabilir bir satırın adını klavyeyle de çalışır yapar; tıklama satıra kabarır. */
export function makeActivatable(el: HTMLElement): void {
  el.tabIndex = 0;
  el.setAttribute("role", "button");
  el.classList.add("row-action");
  el.addEventListener("keydown", (e) => {
    if (e.target !== el || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    el.click();
  });
}

/** Listeyi baştan çizerken klavye odağını aynı sıradaki öğede tutar. */
export function keepFocus(container: HTMLElement, render: () => void): void {
  const items = () => [...container.querySelectorAll<HTMLElement>('button, [tabindex="0"]')];
  const index = items().indexOf(document.activeElement as HTMLElement);
  render();
  if (index < 0) return;
  const next = items();
  next[Math.min(index, next.length - 1)]?.focus({ preventScroll: true });
}
