import { api, ApiHttpError, type ApiIncident, type ApiIncidentKind } from "../api/client";
import { MAINTENANCE_RULES } from "../data/maintenanceRules";
import { service, type ServiceSettings } from "../data/service";
import { auth } from "../state/auth";
import { diagnostics } from "../state/diagnostics";
import { prefs, type Prefs } from "../state/prefs";
import { theme, type ThemeChoice } from "../state/theme";
import type { AutomobScene } from "../scene/AutomobScene";
import type { BackdropControl } from "./backdropPicker";
import { showToast } from "./toast";

type SectionId = "gorunum" | "sahne" | "kullanim" | "servis" | "hesap" | "kayitlar";

interface SettingsOptions {
  isMusteri: boolean;
  isOnline: () => boolean;
  scene: AutomobScene;
  backdrop: BackdropControl;
  onServiceSaved: () => void;
  onRenamed: () => void;
  onLogout: () => void;
}

const ROLE_LABEL = { isletme: "İşletme", musteri: "Müşteri" } as const;
const KIND_LABEL: Record<ApiIncidentKind, string> = { cokme: "Çökme", donma: "Donma", kasma: "Kasma", hata: "Hata" };
const OFFLINE = "Sunucuya bağlı değilsiniz. Bağlantı gelince sayfayı yenileyip yeniden deneyin.";

// ---------- Küçük yapı taşları ----------

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K, className = "", ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

let nextId = 0;
const newId = () => `set-${++nextId}`;

function button(label: string, className: string, onClick: () => void): HTMLButtonElement {
  const b = el("button", className, label);
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
}

interface Control {
  row: HTMLElement;
  sync: () => void;
}

function switchRow(label: string, hint: string, get: () => boolean, set: (on: boolean) => void): Control {
  const input = el("input", "set-switch");
  input.type = "checkbox";
  input.setAttribute("role", "switch");
  input.id = newId();
  const text = el("label", "set-text", el("span", "set-label", label));
  text.htmlFor = input.id;
  if (hint) {
    const h = el("span", "set-hint", hint);
    h.id = newId();
    input.setAttribute("aria-describedby", h.id);
    text.append(h);
  }
  input.addEventListener("change", () => set(input.checked));
  return { row: el("div", "set-row", text, input), sync: () => { input.checked = get(); } };
}

/** Az seçenekli tercih: yan yana düğmeler (gerçek radyo kutuları, klavyeyle çalışır). */
function choiceRow<T extends string | number>(
  label: string, hint: string, options: readonly (readonly [T, string])[], get: () => T, set: (v: T) => void,
): Control {
  const name = newId();
  const inputs = options.map(([value, text]) => {
    const input = el("input");
    input.type = "radio";
    input.name = name;
    input.addEventListener("change", () => { if (input.checked) set(value); });
    return { value, input, node: el("label", "set-choice", input, el("span", "", text)) };
  });
  const legend = el("legend", "set-label", label);
  const row = el("fieldset", "set-row set-row-wide", legend);
  if (hint) {
    const h = el("span", "set-hint", hint);
    h.id = newId();
    row.setAttribute("aria-describedby", h.id);
    row.append(h);
  }
  row.append(el("div", "set-choices", ...inputs.map((i) => i.node)));
  return { row, sync: () => { for (const i of inputs) i.input.checked = i.value === get(); } };
}

const prefSwitch = <K extends keyof Prefs>(key: K, label: string, hint: string) =>
  switchRow(label, hint, () => prefs.get()[key] as boolean, (on) => prefs.set(key, on as Prefs[K]));
const prefChoice = <K extends "textSize" | "toastMs" | "startTab" | "quality" | "startView">(
  key: K, label: string, hint: string, options: readonly (readonly [Prefs[K], string])[],
) => choiceRow<Prefs[K]>(label, hint, options, () => prefs.get()[key], (v) => prefs.set(key, v));

interface Field {
  node: HTMLElement;
  input: HTMLInputElement;
  /** null: hata yok */
  setError: (msg: string | null) => void;
}

function field(label: string, attrs: Partial<HTMLInputElement>, hint = ""): Field {
  const input = el("input", "set-input");
  Object.assign(input, attrs);
  input.id = newId();
  const lab = el("label", "set-label", label);
  lab.htmlFor = input.id;
  const note = el("p", "set-hint", hint);
  note.id = newId();
  input.setAttribute("aria-describedby", note.id);
  const setError = (msg: string | null) => {
    note.textContent = msg ?? hint;
    note.classList.toggle("set-error", msg !== null);
    if (msg !== null) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
  };
  input.addEventListener("input", () => setError(null));
  return { node: el("div", "set-field", lab, input, note), input, setError };
}

/** Formun altındaki sonuç satırı; hata, yeni denemeye kadar ekranda kalır. */
function statusLine(): { node: HTMLElement; show: (msg: string, error?: boolean) => void } {
  const node = el("p", "set-status");
  node.setAttribute("role", "status");
  return {
    node,
    show: (msg, error = false) => {
      node.textContent = msg;
      node.classList.toggle("set-error", error);
    },
  };
}

function errorText(e: unknown): string {
  return e instanceof ApiHttpError ? e.message : "Sunucudan yanıt alınamadı. Bağlantınızı denetleyip yeniden deneyin.";
}

/** Geri alınamayan işler ikinci bir düğmeyle onaylanır. */
function confirmButton(label: string, question: string, confirmLabel: string, run: () => void): HTMLElement {
  const box = el("div", "set-actions");
  const start = button(label, "set-btn danger", () => {
    const yes = button(confirmLabel, "set-btn danger", () => { reset(); run(); });
    const no = button("Vazgeç", "set-btn", reset);
    const q = el("span", "set-question", question);
    q.setAttribute("role", "alert");
    box.replaceChildren(q, yes, no);
    no.focus();
  });
  function reset(): void {
    box.replaceChildren(start);
    start.focus();
  }
  box.append(start);
  return box;
}

// ---------- Bölümler ----------

function serviceSection(opts: SettingsOptions): { nodes: Node[]; fill: () => void } {
  const name = field("Servis adı", { maxLength: 60, required: true, autocomplete: "organization" }, "Raporun başlığında görünür.");
  const tagline = field("Slogan", { maxLength: 80 }, "Raporda servis adının altında görünür.");
  const phone = field("Telefon", { maxLength: 30, type: "tel", autocomplete: "tel" }, "Raporda sloganın yanında görünür.");
  const num = (min: number, max: number) => ({ type: "number", inputMode: "numeric", min: String(min), max: String(max), step: "1" });
  const km = field("Kaç km kala uyarılsın", num(0, 20_000), "0–20.000 km");
  const days = field("Kaç gün kala uyarılsın", num(0, 365), "0–365 gün");

  const rules = MAINTENANCE_RULES.map((rule) => {
    const cell = (unit: string, min: number, max: number) => {
      const input = el("input", "set-input");
      Object.assign(input, num(min, max));
      input.setAttribute("aria-label", `${rule.title}, ${unit} aralığı`);
      return input;
    };
    const kmInput = cell("km", 500, 500_000);
    const monthInput = cell("ay", 1, 240);
    return { rule, kmInput, monthInput, row: el("tr", "", el("th", "", rule.title), el("td", "", kmInput), el("td", "", monthInput)) };
  });
  for (const r of rules) r.row.querySelector("th")!.scope = "row";
  const table = el("table", "set-table");
  table.append(
    el("thead", "", el("tr", "", el("th", "", "Bakım"), el("th", "", "Km"), el("th", "", "Ay"))),
    el("tbody", "", ...rules.map((r) => r.row)),
  );

  const status = statusLine();
  const save = el("button", "cta set-save", "SERVİS AYARLARINI KAYDET");
  save.type = "submit";

  const numOrNull = (i: HTMLInputElement) => (i.value.trim() === "" ? null : Math.round(Number(i.value)));

  function showIntervals(intervals: ServiceSettings["intervals"]): void {
    for (const { rule, kmInput, monthInput } of rules) {
      const own = intervals[rule.id] ?? { km: rule.intervalKm, months: rule.intervalMonths };
      kmInput.value = own.km?.toString() ?? "";
      monthInput.value = own.months?.toString() ?? "";
      kmInput.setCustomValidity("");
    }
  }
  function fill(): void {
    name.input.value = service.name;
    tagline.input.value = service.tagline;
    phone.input.value = service.phone;
    km.input.value = String(service.reminderKm);
    days.input.value = String(service.reminderDays);
    showIntervals(service.intervals);
  }

  /** İlk hatalı alana odaklanır; her şey geçerliyse gönderilecek değeri döner. */
  function collect(): ServiceSettings | null {
    let first: HTMLInputElement | null = null;
    const fail = (input: HTMLInputElement) => { first ??= input; };
    const check = (f: Field, ok: boolean, msg: string) => {
      f.setError(ok ? null : msg);
      if (!ok) fail(f.input);
    };
    check(name, name.input.value.trim() !== "", "Servis adını yazın.");
    check(km, km.input.value !== "" && km.input.validity.valid, "0 ile 20.000 arasında tam sayı girin.");
    check(days, days.input.value !== "" && days.input.validity.valid, "0 ile 365 arasında tam sayı girin.");

    const intervals: ServiceSettings["intervals"] = {};
    let tableError = "";
    for (const { rule, kmInput, monthInput } of rules) {
      const own = { km: numOrNull(kmInput), months: numOrNull(monthInput) };
      const empty = own.km === null && own.months === null;
      for (const [input, bad] of [
        [kmInput, empty || !kmInput.validity.valid],
        [monthInput, empty || !monthInput.validity.valid],
      ] as const) {
        if (bad) input.setAttribute("aria-invalid", "true");
        else input.removeAttribute("aria-invalid");
        if (!bad) continue;
        fail(input);
        tableError ||= empty
          ? `${rule.title}: km ya da ay aralığından en az birini girin.`
          : `${rule.title}: 500–500.000 km ve 1–240 ay arasında tam sayı girin.`;
      }
      if (own.km !== rule.intervalKm || own.months !== rule.intervalMonths) intervals[rule.id] = own;
    }
    if (first) {
      (first as HTMLInputElement).focus();
      status.show(tableError || "İşaretli alanları düzeltin.", true);
      return null;
    }
    return {
      name: name.input.value.trim(), tagline: tagline.input.value.trim(), phone: phone.input.value.trim(),
      reminderKm: Number(km.input.value), reminderDays: Number(days.input.value), intervals,
    };
  }

  const form = el("form", "set-form",
    el("h3", "set-sub", "Rapor bilgileri"),
    name.node, tagline.node, phone.node,
    el("h3", "set-sub", "Bakım uyarıları"),
    el("div", "set-pair", km.node, days.node),
    el("h3", "set-sub", "Bakım aralıkları"),
    el("p", "set-hint", "Hangi sınır önce dolarsa bakım o zaman gecikmiş sayılır. Boş bırakılan sınır kullanılmaz."),
    table,
    button("Aralıkları varsayılana döndür", "set-btn", () => {
      showIntervals({});
      status.show("Varsayılan aralıklar yazıldı. Geçerli olması için kaydedin.");
    }),
    status.node, save,
  );
  form.noValidate = true;
  form.addEventListener("input", () => status.show("Kaydedilmemiş değişiklik var."));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const next = collect();
    if (!next) return;
    if (!opts.isOnline()) return status.show(OFFLINE, true);
    save.disabled = true;
    try {
      Object.assign(service, await api.saveService(next));
      fill();
      status.show("Servis ayarları kaydedildi.");
      opts.onServiceSaved();
    } catch (err) {
      status.show(`Kaydedilemedi: ${errorText(err)}`, true);
    } finally {
      save.disabled = false;
    }
  });
  return { nodes: [form], fill };
}

function accountSection(opts: SettingsOptions): Node[] {
  const user = auth.user!;
  const info = el("dl", "set-info",
    el("dt", "", "E-posta"), el("dd", "", user.email),
    el("dt", "", "Hesap türü"), el("dd", "", ROLE_LABEL[user.role]),
  );

  const submit = (label: string) => {
    const b = el("button", "set-btn primary", label);
    b.type = "submit";
    return b;
  };
  /** Gönderirken düğmeyi kilitler, sonucu satıra yazar. */
  const run = async (btn: HTMLButtonElement, status: ReturnType<typeof statusLine>, done: string, work: () => Promise<void>) => {
    if (!opts.isOnline()) return status.show(OFFLINE, true);
    btn.disabled = true;
    try {
      await work();
      status.show(done);
    } catch (e) {
      status.show(errorText(e), true);
    } finally {
      btn.disabled = false;
    }
  };

  const name = field("Görünen ad", { maxLength: 80, autocomplete: "name", value: user.name }, "Üst şeritte görünür.");
  const nameStatus = statusLine();
  const nameBtn = submit("Adı kaydet");
  const nameForm = el("form", "set-form", name.node, nameStatus.node, nameBtn);
  nameForm.noValidate = true;
  nameForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const value = name.input.value.trim();
    if (!value) {
      name.setError("Görünen adı yazın.");
      name.input.focus();
      return;
    }
    void run(nameBtn, nameStatus, "Ad kaydedildi.", async () => {
      await auth.rename(value);
      opts.onRenamed();
    });
  });

  // Parola yöneticisi hangi hesabın şifresinin değiştiğini buradan anlar
  const account = el("input");
  Object.assign(account, { type: "email", autocomplete: "username", value: user.email, hidden: true, readOnly: true });
  const current = field("Mevcut şifre", { type: "password", autocomplete: "current-password" });
  const next = field("Yeni şifre", { type: "password", autocomplete: "new-password" }, "En az 8 karakter.");
  const again = field("Yeni şifre (tekrar)", { type: "password", autocomplete: "new-password" });
  const pwStatus = statusLine();
  const pwBtn = submit("Şifreyi değiştir");
  const pwForm = el("form", "set-form",
    el("h3", "set-sub", "Şifre"),
    el("p", "set-hint", "Şifre değişince diğer cihazlardaki oturumlar kapanır."),
    account, current.node, next.node, again.node, pwStatus.node, pwBtn);
  pwForm.noValidate = true;
  pwForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const checks: [Field, string | null][] = [
      [current, current.input.value ? null : "Mevcut şifrenizi yazın."],
      [next, next.input.value.length >= 8 ? null : "En az 8 karakterli bir şifre yazın."],
      [again, again.input.value === next.input.value ? null : "Yeni şifreyle aynı değil."],
    ];
    for (const [f, msg] of checks) f.setError(msg);
    const bad = checks.find(([, msg]) => msg !== null);
    if (bad) return bad[0].input.focus();
    void run(pwBtn, pwStatus, "Şifre değiştirildi. Diğer cihazlardaki oturumlar kapandı.", async () => {
      await auth.changePassword(current.input.value, next.input.value);
      for (const f of [current, next, again]) f.input.value = "";
    });
  });

  return [
    info, nameForm, pwForm,
    el("div", "set-block", el("h3", "set-sub", "Oturum"), button("Çıkış yap", "set-btn", opts.onLogout)),
  ];
}

const timeFormat = new Intl.DateTimeFormat("tr-TR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

function logsSection(opts: SettingsOptions): { nodes: Node[]; refresh: () => void } {
  type Row = Omit<ApiIncident, "id">;
  let rows: Row[] = [];
  const list = el("ul", "log-list");
  const note = el("p", "set-status");
  note.setAttribute("role", "status");
  const info = el("dl", "set-info");
  let request = 0;

  function render(): void {
    list.replaceChildren(...rows.map((r) => {
      const meta = [
        r.count > 1 ? `${r.count.toLocaleString("tr-TR")} kez` : "",
        timeFormat.format(new Date(r.lastAt)),
        r.source === "sunucu" ? "Sunucu" : "Tarayıcı",
        r.source === "sunucu" ? (r.page ? `istek ${r.page}` : "") : r.page,
        r.user,
      ].filter(Boolean).join(" · ");
      const li = el("li", `log-item k-${r.kind}`,
        el("div", "log-head", el("span", "log-kind", KIND_LABEL[r.kind]), el("span", "log-msg", r.message)),
        el("div", "log-meta", meta));
      if (r.detail) li.append(el("details", "", el("summary", "", "Ayrıntı"), el("pre", "", r.detail)));
      return li;
    }));
    note.textContent = rows.length === 0 ? "Kayıt yok. Bir sorun yaşanırsa burada görünür." : `${rows.length} kayıt`;
  }

  async function refresh(): Promise<void> {
    const mine = ++request;
    const s = opts.scene.stats();
    info.replaceChildren(
      el("dt", "", "Sunucu"), el("dd", "", `${opts.isOnline() ? "bağlı" : "bağlı değil"} · ${api.base}`),
      el("dt", "", "Ekran kartı"), el("dd", "", s.gpu),
      el("dt", "", "3B çizim"), el("dd", "", `${s.fps === null ? "ölçülmedi" : `${Math.round(s.fps)} kare/sn`} · ${s.pixelRatio.toLocaleString("tr-TR")}x çözünürlük`),
    );
    const local = diagnostics.list();
    const asRow = (i: (typeof local)[number], count: number): Row => ({
      source: "tarayici", kind: i.kind, message: i.message, detail: i.detail ?? null, page: i.page ?? null,
      user: null, count, firstAt: i.firstAt, lastAt: i.lastAt,
    });
    if (opts.isMusteri || !opts.isOnline()) {
      rows = local.map((i) => asRow(i, i.count));
      return render();
    }
    note.textContent = "Kayıtlar alınıyor…";
    const waiting = local.filter((i) => i.unsent > 0).map((i) => asRow(i, i.unsent));
    try {
      const remote = await api.getIncidents();
      if (mine !== request) return;
      rows = [...waiting, ...remote].sort((a, b) => b.lastAt.localeCompare(a.lastAt));
      render();
    } catch (e) {
      if (mine !== request) return;
      rows = local.map((i) => asRow(i, i.count));
      render();
      note.textContent = `Sunucudaki kayıtlar alınamadı; bu cihazdakiler gösteriliyor. ${errorText(e)}`;
    }
  }

  function download(): void {
    const text = [
      `Automob sorun kayıtları — ${new Date().toLocaleString("tr-TR")}`,
      navigator.userAgent,
      ...[...info.querySelectorAll("dt")].map((dt) => `${dt.textContent}: ${dt.nextElementSibling?.textContent}`),
      "",
      ...rows.map((r) =>
        `[${KIND_LABEL[r.kind]}] ${r.lastAt} x${r.count} ${r.source} ${r.page ?? ""} ${r.message}` + (r.detail ? `\n    ${r.detail.replace(/\n/g, "\n    ")}` : "")),
    ].join("\r\n");
    const a = el("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    a.download = `automob-kayitlar-${new Date().toLocaleDateString("sv-SE")}.txt`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  }

  async function clear(): Promise<void> {
    try {
      if (!opts.isMusteri && opts.isOnline()) await api.clearIncidents();
      diagnostics.clear();
      showToast("Kayıtlar silindi.");
    } catch (e) {
      showToast(`Kayıtlar silinemedi: ${errorText(e)}`);
    }
    void refresh();
  }

  return {
    nodes: [
      info,
      el("div", "set-actions", button("Yenile", "set-btn", () => void refresh()), button("Dosya olarak indir", "set-btn", download)),
      note, list,
      confirmButton("Kayıtları sil", "Tüm kayıtlar silinsin mi? Geri alınamaz.", "Kayıtları sil", () => void clear()),
    ],
    refresh: () => void refresh(),
  };
}

// ---------- Ekran ----------

export function initSettingsView(root: HTMLElement, opts: SettingsOptions): { open: (section?: string) => void } {
  const controls: Control[] = [];
  const rows = (...list: Control[]): Node[] => {
    controls.push(...list);
    return list.map((c) => c.row);
  };
  const svc = opts.isMusteri ? null : serviceSection(opts);
  const logs = logsSection(opts);

  let backdrop = opts.backdrop.current();
  const backdropRow = choiceRow("Ortam", "Aracın arkasındaki mekân.",
    opts.backdrop.options.map((o) => [o.id, o.label] as const), () => backdrop, opts.backdrop.select);
  opts.backdrop.onChange = (id) => {
    backdrop = id;
    backdropRow.sync();
  };

  const tabs: [Prefs["startTab"], string][] = [
    ["servis", "Servis paneli"], ["musteriler", "Müşteriler"], ["musteri", "Müşteri görünümü"], ["kaporta", "Kaporta durumu"],
  ];

  const sections: { id: SectionId; title: string; intro: string; nodes: Node[]; onOpen?: () => void }[] = [
    {
      id: "gorunum", title: "Görünüm", intro: "Bu cihazda geçerlidir.",
      nodes: rows(
        choiceRow<ThemeChoice>("Tema", "", [["system", "Cihazla aynı"], ["light", "Açık"], ["dark", "Koyu"]], () => theme.choice(), (v) => theme.set(v)),
        prefChoice("textSize", "Yazı boyutu", "Panellerdeki yazı ve düğmeleri büyütür.", [["normal", "Normal"], ["buyuk", "Büyük"], ["cok-buyuk", "Çok büyük"]]),
        switchRow("Hareketi azalt", "Geçiş ve dönme animasyonlarını durdurur.", () => prefs.get().motion === "az", (on) => prefs.set("motion", on ? "az" : "cihaz")),
        prefSwitch("hints", "Fare ve klavye ipuçlarını göster", "Ekranın altındaki satır."),
      ),
    },
    {
      id: "sahne", title: "3B sahne", intro: "Bu cihazda geçerlidir. Sahne yavaşlarsa kaliteyi düşürün.",
      nodes: rows(
        backdropRow,
        prefChoice("quality", "Görüntü kalitesi", "Otomatik, sahne yavaşlayınca çözünürlüğü kendisi düşürür.",
          [["oto", "Otomatik"], ["yuksek", "Yüksek"], ["dengeli", "Dengeli"], ["dusuk", "Düşük"]]),
        prefSwitch("shadows", "Gölgeleri göster", "Kapatmak eski bilgisayarlarda hız kazandırır."),
        prefSwitch("pins", "Parça iğnelerini göster", "Kapalıyken parçaya doğrudan ya da listeden dokunulur."),
        prefSwitch("autoRotate", "Araç kendiliğinden dönsün", "Dokunulmadığında yavaşça döner."),
        prefSwitch("driveIn", "Açılışta araç sahneye girsin", "Sonraki açılışta uygulanır."),
        prefChoice("startView", "Açılış açısı", "Sonraki açılışta uygulanır.", [["orbit", "3B"], ["yan", "Yan"], ["on", "Ön"], ["ust", "Üst"]]),
      ),
    },
    {
      id: "kullanim", title: "Kullanım", intro: "Bu cihazda geçerlidir.",
      nodes: [
        ...rows(
          choiceRow("Açılış ekranı", "Giriş yapınca ilk açılan ekran.",
            opts.isMusteri ? tabs.slice(2) : tabs,
            () => (opts.isMusteri && prefs.get().startTab !== "kaporta" ? "musteri" : prefs.get().startTab),
            (v) => prefs.set("startTab", v)),
          prefChoice("toastMs", "Bildirimler ekranda kalsın", "", [[2800, "3 saniye"], [5000, "5 saniye"], [8000, "8 saniye"]]),
        ),
        el("div", "set-block", el("h3", "set-sub", "Varsayılana dön"),
          el("p", "set-hint", "Görünüm, 3B sahne, kullanım ve kayıt tercihlerini sıfırlar. Servis bilgileri, hesap ve sepetler değişmez."),
          confirmButton("Tercihleri sıfırla", "Bu cihazdaki tercihler sıfırlansın mı?", "Tercihleri sıfırla", () => {
            theme.set("dark");
            opts.backdrop.select("servis");
            prefs.reset();
            showToast("Tercihler varsayılana döndü.");
          })),
      ],
    },
    ...(svc ? [{ id: "servis" as const, title: "Servis bilgileri", intro: "Tüm servis hesaplarında ve müşteri ekranlarında geçerlidir.", nodes: svc.nodes }] : []),
    { id: "hesap", title: "Hesap", intro: "", nodes: accountSection(opts) },
    {
      id: "kayitlar", title: "Sorun kayıtları",
      intro: opts.isMusteri
        ? "Bu cihazda yaşanan çökme, donma, kasma ve hatalar. Plaka yazılmaz; kayıtlar hesabınızın e-postasıyla birlikte servisinize iletilir."
        : "Sunucuda ve tarayıcılarda yaşanan çökme, donma, kasma ve hatalar. Sunucunun tam günlüğü server/logs klasöründedir.",
      nodes: [...rows(prefSwitch("logging", "Bu cihazdaki sorunları kaydet", "Kapalıyken bu cihazdan yeni kayıt eklenmez.")), ...logs.nodes],
      onOpen: logs.refresh,
    },
  ];

  const nav = el("nav", "set-nav");
  nav.setAttribute("aria-label", "Ayar bölümleri");
  const body = el("div", "set-body");
  const pages = sections.map((s) => {
    const link = button(s.title, "set-nav-btn", () => show(s.id));
    const title = el("h2", "set-title", s.title);
    title.tabIndex = -1;
    title.id = newId();
    const page = el("section", "set-page", title, ...(s.intro ? [el("p", "set-intro", s.intro)] : []), ...s.nodes);
    page.setAttribute("aria-labelledby", title.id);
    nav.append(link);
    body.append(page);
    return { ...s, link, page, title };
  });

  function show(id: string): void {
    const target = pages.find((p) => p.id === id) ?? pages[0];
    for (const p of pages) {
      p.page.hidden = p !== target;
      if (p === target) p.link.setAttribute("aria-current", "true");
      else p.link.removeAttribute("aria-current");
    }
    body.scrollTop = 0;
    history.replaceState(null, "", `#ayarlar/${target.id}`);
    target.onOpen?.();
  }

  const syncAll = () => { for (const c of controls) c.sync(); };
  prefs.watch(syncAll);
  window.addEventListener("automob-theme-change", syncAll);
  svc?.fill();
  root.replaceChildren(nav, body);

  return { open: (section) => show(section ?? pages.find((p) => !p.page.hidden && p.link.hasAttribute("aria-current"))?.id ?? pages[0].id) };
}
