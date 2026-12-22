import { GARAGES, storeBackdrop, storedBackdrop, type BackdropId } from "../scene/backdrops";
import type { AutomobScene } from "../scene/AutomobScene";

/** Sahnenin sağ üstündeki "Ortam" menüsü: koyu stüdyo ya da gerçek tamirhane fotoğrafı. */
export interface BackdropControl {
  options: readonly { id: BackdropId; label: string }[];
  current: () => BackdropId;
  select: (id: BackdropId) => void;
  /** Seçim değişince (hata sonrası eskisine dönünce de) çağrılır. */
  onChange?: (id: BackdropId) => void;
}

export function initBackdropPicker(scene: AutomobScene, onError: (message: string) => void): BackdropControl {
  const box = document.getElementById("backdrop-box")!;
  const trigger = document.getElementById("backdrop-trigger") as HTMLButtonElement;
  const popover = document.getElementById("backdrop-popover")!;
  const buttons = new Map<BackdropId, HTMLButtonElement>();
  /** Yüklenmiş ortam; hata olursa buna dönülür. */
  let active: BackdropId = "studio";
  /** Menüde seçili görünen; yükleme sürerken `active`ten farklıdır. */
  let marked: BackdropId = active;

  const setOpen = (open: boolean): void => {
    popover.hidden = !open;
    trigger.setAttribute("aria-expanded", String(open));
  };
  const mark = (id: BackdropId): void => {
    marked = id;
    for (const [key, b] of buttons) b.setAttribute("aria-pressed", String(key === id));
    control.onChange?.(id);
  };

  async function select(id: BackdropId, remember: boolean): Promise<void> {
    mark(id);
    popover.setAttribute("aria-busy", "true");
    try {
      if (!(await scene.setBackdrop(id))) return; // daha yeni bir seçim sürüyor
      if (remember) storeBackdrop(id);
      active = id;
    } catch (e) {
      console.warn("Arka plan yüklenemedi:", e);
      mark(active);
      onError("Tamirhane görüntüsü yüklenemedi. Bağlantınızı denetleyip yeniden seçin.");
    }
    popover.removeAttribute("aria-busy");
  }

  const options: [BackdropId, string, string | null][] = [
    ["studio", "Koyu stüdyo", null],
    ["servis", GARAGES.servis.label, GARAGES.servis.thumb],
    ["tamirhane", GARAGES.tamirhane.label, GARAGES.tamirhane.thumb],
  ];
  const control: BackdropControl = {
    options: options.map(([id, label]) => ({ id, label })),
    current: () => marked,
    select: (id) => void select(id, true),
  };
  for (const [id, label, thumb] of options) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "backdrop-option";
    const img = document.createElement("span");
    img.className = "backdrop-thumb";
    if (thumb) img.style.backgroundImage = `url("${thumb}")`;
    b.append(img, label);
    b.addEventListener("click", () => void select(id, true));
    popover.appendChild(b);
    buttons.set(id, b);
  }

  trigger.addEventListener("click", () => setOpen(popover.hidden));
  document.addEventListener("click", (e) => {
    if (!popover.hidden && !box.contains(e.target as Node)) setOpen(false);
  });
  box.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || popover.hidden) return;
    e.stopPropagation(); // sahne odağı bozulmasın
    setOpen(false);
    trigger.focus();
  });

  mark("studio");
  const stored = storedBackdrop();
  if (stored !== "studio") void select(stored, false);
  return control;
}
