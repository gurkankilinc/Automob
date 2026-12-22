/** Automob backend (Kotlin/Ktor) istemcisi. Backend kapalıysa çağıran taraf yerel tohuma düşer. */

const BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? "http://localhost:8080/api";
/** /uploads gibi /api dışındaki statik yollar için kök adres (http://localhost:8080) */
const ORIGIN = BASE.replace(/\/api\/?$/, "");

export interface ApiService {
  name: string;
  tagline: string;
  phone: string;
  reminderKm: number;
  reminderDays: number;
  intervals: Record<string, { km: number | null; months: number | null }>;
}

export type ApiIncidentKind = "cokme" | "donma" | "kasma" | "hata";

export interface ApiIncident {
  id: number;
  source: "sunucu" | "tarayici";
  kind: ApiIncidentKind;
  message: string;
  detail: string | null;
  page: string | null;
  user: string | null;
  count: number;
  firstAt: string;
  lastAt: string;
}

/** Backend'deki BodyType enum'u ile birebir — scene/carWireframe.ts BodyType ile de eşleşir. */
export type ApiBodyType =
  | "sedan" | "hatchback" | "suv" | "panelvan" | "pickup"
  | "minibus" | "kamyon" | "otobus" | "tir" | "motor";

export interface ApiVehicle {
  plate: string;
  model: string;
  year: number;
  vin: string;
  bodyType: ApiBodyType;
  color?: string | null;
  km: number;
  owner: string;
  phone: string;
  customerId: string;
}

export interface ApiCustomerSummary {
  customerId: string;
  owner: string;
  phone: string;
  plate: string;
  model: string;
  km: number;
}

export interface ApiCatalogItem {
  title: string;
  price: number;
  group: "paket" | "parca" | "iscilik";
}

export interface ApiCatalog {
  regions: Record<string, ApiCatalogItem[]>;
  regionLabels: Record<string, string>;
}

export interface ApiRecordItem {
  region: string | null;
  title: string;
  price: number | null;
  photos?: string[] | null;
  note?: string | null;
}

export interface ApiRecord {
  id: number;
  /** yyyy-MM-dd — ekranda formatDate() ile gösterilir */
  dateIso: string;
  km: number;
  items: ApiRecordItem[];
}

export interface ApiSuggestion {
  id: number;
  region: string;
  title: string;
  price: number;
  note: string | null;
}

export type ApiReminderStatus = "guncel" | "yaklasiyor" | "gecikti" | "bilinmiyor";

export interface ApiReminder {
  id: string;
  title: string;
  region: string | null;
  status: ApiReminderStatus;
  intervalKm: number | null;
  intervalMonths: number | null;
  lastKm: number | null;
  lastDate: string | null;
  dueKm: number | null;
  dueDate: string | null;
  remainingKm: number | null;
  remainingDays: number | null;
}

export type ApiPanelState = "orijinal" | "lokal-boyali" | "boyali" | "degisen";

export interface ApiPanelStatus {
  panelId: string;
  state: ApiPanelState;
  note: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

export type ApiUserRole = "isletme" | "musteri";

export interface ApiLoginResponse {
  token: string;
  email: string;
  role: ApiUserRole;
  name: string;
}

export interface ApiMeResponse {
  email: string;
  role: ApiUserRole;
  name: string;
}

/** Backend'e ulaşıldı ama hata döndü (4xx/5xx) — network hatasından ayırt etmek için. */
export class ApiHttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

let token: string | null = null;
let onUnauthorized: (() => void) | null = null;

/** Yavaş, yanıtsız ya da ulaşılamayan istekler (sorun kayıtları için). */
type ApiTrouble = "yavas" | "zaman-asimi" | "baglanti";
let onTrouble: ((kind: ApiTrouble, request: string, ms: number) => void) | null = null;

const SLOW_MS = 4000;
/** Yanıt vermeyen sunucu arayüzü sonsuza dek bekletmesin. */
const TIMEOUT_MS = 20_000;
const UPLOAD_TIMEOUT_MS = 120_000;

async function request(path: string, opts: RequestInit): Promise<Response> {
  const ctrl = new AbortController();
  const upload = opts.body instanceof FormData;
  const timer = setTimeout(() => ctrl.abort(), upload ? UPLOAD_TIMEOUT_MS : TIMEOUT_MS);
  const started = performance.now();
  // Kayıt gönderiminin kendi sorunu yeni kayıt doğurmasın
  const trouble = (kind: ApiTrouble) => {
    if (!path.startsWith("/logs")) onTrouble?.(kind, `${opts.method ?? "GET"} ${path}`, performance.now() - started);
  };
  try {
    const res = await fetch(BASE + path, { ...opts, signal: ctrl.signal });
    if (!upload && performance.now() - started > SLOW_MS) trouble("yavas");
    return res;
  } catch (e) {
    trouble(ctrl.signal.aborted ? "zaman-asimi" : "baglanti");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

async function send(path: string, opts?: RequestInit): Promise<Response> {
  const sentToken = token;
  const headers: Record<string, string> = {};
  if (typeof opts?.body === "string") headers["Content-Type"] = "application/json";
  if (sentToken) headers.Authorization = `Bearer ${sentToken}`;
  const res = await request(path, { ...opts, headers });
  if (!res.ok) {
    const body = await res.json().catch(() => null) as { error?: string } | null;
    // Oturum açıkken gelen 401: token süresi dolmuş. /auth/* yanıtlarını giriş ekranı ele alır.
    if (res.status === 401 && sentToken && sentToken === token && !path.startsWith("/auth/")) onUnauthorized?.();
    throw new ApiHttpError(res.status, body?.error ?? `API ${res.status} @ ${path}`);
  }
  return res;
}

async function j<T>(path: string, opts?: RequestInit): Promise<T> {
  return (await (await send(path, opts)).json()) as T;
}

/** Sunucu fotoğrafı kökensiz yol olarak saklar (`/uploads/ad.png`); tarayıcı için tam adrese çevrilir. */
function withPhotoOrigin(rec: ApiRecord): ApiRecord {
  return {
    ...rec,
    items: rec.items.map((i) => ({
      ...i,
      photos: i.photos?.map((u) => (u.startsWith("/uploads/") ? ORIGIN + u : u)),
    })),
  };
}

export const api = {
  base: BASE,

  setToken(t: string | null): void {
    token = t;
  },

  /** Oturum sunucu tarafından reddedildiğinde (401) çağrılır. */
  setUnauthorizedHandler(fn: () => void): void {
    onUnauthorized = fn;
  },

  setTroubleHandler(fn: NonNullable<typeof onTrouble>): void {
    onTrouble = fn;
  },

  async ping(timeoutMs = 1500): Promise<boolean> {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), timeoutMs);
      const res = await fetch(BASE + "/health", { signal: ctrl.signal });
      clearTimeout(t);
      return res.ok;
    } catch {
      return false;
    }
  },

  login: (email: string, password: string) =>
    j<ApiLoginResponse>("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }),
  me: () => j<ApiMeResponse>("/auth/me"),

  updateMe: (name: string) => j<ApiMeResponse>("/auth/me", { method: "PATCH", body: JSON.stringify({ name }) }),
  changePassword: (current: string, next: string) =>
    j<ApiLoginResponse>("/auth/password", { method: "POST", body: JSON.stringify({ current, next }) }),

  getIncidents: () => j<ApiIncident[]>("/logs?limit=200"),
  async sendIncidents(list: { kind: ApiIncidentKind; message: string; detail?: string; page?: string; count: number }[]): Promise<void> {
    await send("/logs", { method: "POST", body: JSON.stringify(list) });
  },
  async clearIncidents(): Promise<void> {
    await send("/logs", { method: "DELETE" });
  },

  getService: () => j<ApiService>("/service"),
  saveService: (body: ApiService) => j<ApiService>("/service", { method: "PUT", body: JSON.stringify(body) }),
  getCatalog: () => j<ApiCatalog>("/catalog"),
  getMyVehicles: () => j<ApiVehicle[]>("/my/vehicles"),
  getVehicle: (plate: string) => j<ApiVehicle>(`/vehicles/${encodeURIComponent(plate)}`),
  getRecords: async (plate: string) =>
    (await j<ApiRecord[]>(`/vehicles/${encodeURIComponent(plate)}/records`)).map(withPhotoOrigin),
  getSuggestions: (plate: string) => j<ApiSuggestion[]>(`/vehicles/${encodeURIComponent(plate)}/suggestions`),
  createSuggestion: (
    plate: string,
    body: { region: string; title: string; price: number; note?: string | null },
  ) =>
    j<ApiSuggestion>(`/vehicles/${encodeURIComponent(plate)}/suggestions`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  async deleteSuggestion(plate: string, id: number): Promise<void> {
    await send(`/vehicles/${encodeURIComponent(plate)}/suggestions/${id}`, { method: "DELETE" });
  },
  getReminders: (plate: string) => j<ApiReminder[]>(`/vehicles/${encodeURIComponent(plate)}/reminders`),

  /** Müşteri arama listesi (yalnızca işletme rolü) — q boşsa tüm müşteriler döner. */
  searchCustomers: (q: string) =>
    j<ApiCustomerSummary[]>(`/customers${q ? `?q=${encodeURIComponent(q)}` : ""}`),
  getCustomerVehicle: (customerId: string) =>
    j<ApiVehicle>(`/customers/${encodeURIComponent(customerId)}`),

  /**
   * Araç alanlarını kısmi günceller (servis girişi km'si / kasa tipi düzeltmesi).
   * Sunucu km'yi geriye almaz — çağıran taraf dönen aracı esas almalı.
   */
  updateVehicle: (plate: string, body: { km?: number; bodyType?: ApiBodyType; color?: string }) =>
    j<ApiVehicle>(`/vehicles/${encodeURIComponent(plate)}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),

  createRecord: async (plate: string, body: { km: number; items: ApiRecordItem[]; requestId: string }) =>
    withPhotoOrigin(await j<ApiRecord>(`/vehicles/${encodeURIComponent(plate)}/records`, {
      method: "POST",
      body: JSON.stringify(body),
    })),

  getPanels: (plate: string) => j<ApiPanelStatus[]>(`/vehicles/${encodeURIComponent(plate)}/panels`),

  setPanel: (plate: string, panelId: string, body: { state: ApiPanelState; note?: string }) =>
    j<ApiPanelStatus>(`/vehicles/${encodeURIComponent(plate)}/panels/${encodeURIComponent(panelId)}`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),

  /** Fotoğrafları yükler, tarayıcıda doğrudan kullanılabilir mutlak URL'ler döner. */
  async uploadPhotos(files: File[]): Promise<string[]> {
    const urls: string[] = [];
    for (const file of files) {
      const form = new FormData();
      form.append("file", file);
      const data = await j<{ urls: string[] }>("/uploads", { method: "POST", body: form });
      urls.push(...data.urls.map((u) => ORIGIN + u));
    }
    return urls;
  },
};
