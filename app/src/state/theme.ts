export type Theme = "light" | "dark";
/** "system": cihazın açık/koyu ayarını izler. */
export type ThemeChoice = Theme | "system";

const STORAGE_KEY = "automob_theme";
const systemLight = typeof window !== "undefined" ? window.matchMedia("(prefers-color-scheme: light)") : null;

function resolve(choice: ThemeChoice): Theme {
  return choice === "system" ? (systemLight?.matches ? "light" : "dark") : choice;
}

function apply(theme: Theme): void {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("data-theme", theme);
  document.body.setAttribute("data-theme", theme);
  document.documentElement.classList.toggle("theme-light", theme === "light");
  document.documentElement.classList.toggle("theme-dark", theme === "dark");
  document.body.classList.toggle("theme-light", theme === "light");
  document.body.classList.toggle("theme-dark", theme === "dark");
  window.dispatchEvent(new CustomEvent("automob-theme-change", { detail: { theme } }));
}

export const theme = {
  /** Sayfa açılışında en erken çağrılmalı (flaş önlemek için main.ts importundan önce). */
  init(): Theme {
    const current = resolve(this.choice());
    apply(current);
    return current;
  },

  /** Kullanıcının seçimi; hiç seçim yapmadıysa koyu. */
  choice(): ThemeChoice {
    const v = typeof localStorage !== "undefined" ? localStorage.getItem(STORAGE_KEY) : null;
    return v === "light" || v === "system" ? v : "dark";
  },

  set(choice: ThemeChoice): void {
    localStorage.setItem(STORAGE_KEY, choice);
    apply(resolve(choice));
  },

  current(): Theme {
    if (typeof document === "undefined") return "dark";
    return document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
  },

  toggle(): void {
    this.set(this.current() === "light" ? "dark" : "light");
  },
};

// Modül import edilir edilmez uygulanır
theme.init();
systemLight?.addEventListener("change", () => {
  if (theme.choice() === "system") theme.init();
});
