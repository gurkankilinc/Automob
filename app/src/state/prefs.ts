/**
 * Bu cihazdaki kullanıcı tercihleri. Tema (state/theme.ts) ve sahne ortamı (scene/backdrops.ts)
 * kendi anahtarlarında durur; geri kalan her şey buradadır.
 */
export interface Prefs {
  textSize: "normal" | "buyuk" | "cok-buyuk";
  /** cihaz: işletim sisteminin "hareketi azalt" ayarı; az: her zaman azaltılmış */
  motion: "cihaz" | "az";
  hints: boolean;
  toastMs: number;
  startTab: "servis" | "musteriler" | "musteri" | "kaporta";
  quality: "oto" | "yuksek" | "dengeli" | "dusuk";
  shadows: boolean;
  autoRotate: boolean;
  driveIn: boolean;
  pins: boolean;
  startView: "orbit" | "yan" | "on" | "ust";
  /** Çökme, donma ve kasma kayıtları tutulsun mu */
  logging: boolean;
}

export const DEFAULT_PREFS: Readonly<Prefs> = {
  textSize: "normal",
  motion: "cihaz",
  hints: true,
  toastMs: 2800,
  startTab: "servis",
  quality: "oto",
  shadows: true,
  autoRotate: true,
  driveIn: true,
  pins: true,
  startView: "orbit",
  logging: true,
};

const ALLOWED: { [K in keyof Prefs]: readonly Prefs[K][] } = {
  textSize: ["normal", "buyuk", "cok-buyuk"],
  motion: ["cihaz", "az"],
  hints: [true, false],
  toastMs: [2800, 5000, 8000],
  startTab: ["servis", "musteriler", "musteri", "kaporta"],
  quality: ["oto", "yuksek", "dengeli", "dusuk"],
  shadows: [true, false],
  autoRotate: [true, false],
  driveIn: [true, false],
  pins: [true, false],
  startView: ["orbit", "yan", "on", "ust"],
  logging: [true, false],
};

const STORAGE_KEY = "automob_prefs";

/** Saklanan metni okur; bozuk ya da tanınmayan değer yerine varsayılan gelir. */
export function parsePrefs(raw: string | null): Prefs {
  const out = { ...DEFAULT_PREFS } as Prefs;
  let saved: unknown;
  try {
    saved = JSON.parse(raw ?? "null");
  } catch {
    return out;
  }
  if (typeof saved !== "object" || saved === null) return out;
  for (const key of Object.keys(ALLOWED) as (keyof Prefs)[]) {
    const v = (saved as Record<string, unknown>)[key];
    if ((ALLOWED[key] as readonly unknown[]).includes(v)) (out as unknown as Record<string, unknown>)[key] = v;
  }
  return out;
}

function read(): Prefs {
  try {
    return parsePrefs(localStorage.getItem(STORAGE_KEY));
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

let current = read();
const listeners = new Set<(p: Readonly<Prefs>) => void>();

function commit(next: Prefs): void {
  current = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // depolama kapalı/dolu — tercih bu oturumda geçerli kalır
  }
  for (const fn of listeners) fn(current);
}

export const prefs = {
  get: (): Readonly<Prefs> => current,
  set<K extends keyof Prefs>(key: K, value: Prefs[K]): void {
    if (current[key] !== value) commit({ ...current, [key]: value });
  },
  reset(): void {
    commit({ ...DEFAULT_PREFS });
  },
  /** Hemen ve her değişiklikte çağrılır. */
  watch(fn: (p: Readonly<Prefs>) => void): void {
    listeners.add(fn);
    fn(current);
  },
};

export function reducedMotion(): boolean {
  return current.motion === "az" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Yalnızca CSS'i ilgilendiren tercihleri köke yazar (bkz. styles/settings.css). */
export function applyPrefsToDocument(): void {
  prefs.watch((p) => {
    const root = document.documentElement;
    root.dataset.text = p.textSize;
    root.classList.toggle("reduce-motion", p.motion === "az");
    root.classList.toggle("no-hints", !p.hints);
  });
}
