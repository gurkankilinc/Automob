import type { RegionId } from "../scene/carWireframe";

/**
 * Km/tarih bazlı bakım hatırlatma kuralları.
 *
 * `matchKeyword`, servis geçmişindeki kalem başlıklarıyla (büyük/küçük harf duyarsız,
 * içerir eşleşmesi) karşılaştırılır; en yeni eşleşme "son yapılan" baseline'ı olur.
 *
 * NOT: server/.../MaintenanceRules.kt ile birebir eşleşmelidir — backend çevrimdışıyken
 * tarayıcı aynı kuralları burada yerel olarak uygular.
 */
export interface MaintenanceRule {
  id: string;
  title: string;
  region: RegionId | null;
  matchKeyword: string;
  intervalKm: number | null;
  intervalMonths: number | null;
  /** Başlıkta bunlardan biri geçiyorsa kalem bu kurala sayılmaz (örn. "Amortisör takozu"). */
  excludeKeywords?: string[];
}

export const MAINTENANCE_RULES: MaintenanceRule[] = [
  { id: "yag-filtre", title: "Motor yağı + filtre değişimi", region: "motor", matchKeyword: "yağ", intervalKm: 10_000, intervalMonths: 12, excludeKeywords: ["şanzıman", "diferansiyel"] },
  { id: "triger", title: "Triger seti + devirdaim", region: "motor", matchKeyword: "triger", intervalKm: 60_000, intervalMonths: 60 },
  { id: "balata", title: "Balata kontrolü", region: "fren", matchKeyword: "balata", intervalKm: 20_000, intervalMonths: 24 },
  { id: "fren-hidrolik", title: "Fren hidroliği değişimi", region: "fren", matchKeyword: "fren hidroliği", intervalKm: 40_000, intervalMonths: 24 },
  { id: "amortisor", title: "Amortisör kontrolü", region: "amortisor", matchKeyword: "amortisör", intervalKm: 40_000, intervalMonths: 48, excludeKeywords: ["takoz"] },
  { id: "rot-balans", title: "Rot balans ayarı", region: "amortisor", matchKeyword: "rot balans", intervalKm: 10_000, intervalMonths: 12 },
  { id: "lastik-rotasyon", title: "Lastik rotasyonu", region: "lastik", matchKeyword: "rotasyon", intervalKm: 10_000, intervalMonths: 12 },
  { id: "aku-kontrol", title: "Akü kontrolü", region: "elektrik", matchKeyword: "akü", intervalKm: null, intervalMonths: 24 },
  { id: "egzoz-kontrol", title: "Egzoz kontrolü", region: "egzoz", matchKeyword: "egzoz", intervalKm: 40_000, intervalMonths: 48, excludeKeywords: ["takoz"] },
  { id: "klima-gaz", title: "Klima gazı dolumu", region: "klima", matchKeyword: "gaz", intervalKm: null, intervalMonths: 12 },
  { id: "kabin-filtresi", title: "Kabin filtresi değişimi", region: "klima", matchKeyword: "kabin filtresi", intervalKm: 15_000, intervalMonths: 12 },
];
