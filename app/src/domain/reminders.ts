import type { RegionId } from "../scene/carWireframe";
import { MAINTENANCE_RULES } from "../data/maintenanceRules.ts";
import { service } from "../data/service.ts";

/** store.ServiceRecord'un yapısal alt kümesi — döngüsel içe aktarımdan kaçınmak için. */
export interface HistoryRecord {
  dateIso: string;
  km: number;
  items: { title: string }[];
}

export type ReminderStatus = "guncel" | "yaklasiyor" | "gecikti" | "bilinmiyor";

export interface Reminder {
  id: string;
  title: string;
  region: RegionId | null;
  status: ReminderStatus;
  intervalKm: number | null;
  intervalMonths: number | null;
  lastKm: number | null;
  lastDate: string | null;
  dueKm: number | null;
  dueDate: string | null;
  remainingKm: number | null;
  remainingDays: number | null;
}

const SEVERITY: Record<ReminderStatus, number> = {
  gecikti: 3, yaklasiyor: 2, guncel: 1, bilinmiyor: 0,
};

function kmStatus(remainingKm: number | null): ReminderStatus | null {
  if (remainingKm == null) return null;
  if (remainingKm <= 0) return "gecikti";
  if (remainingKm <= service.reminderKm) return "yaklasiyor";
  return "guncel";
}

function dateStatus(remainingDays: number | null): ReminderStatus | null {
  if (remainingDays == null) return null;
  if (remainingDays <= 0) return "gecikti";
  if (remainingDays <= service.reminderDays) return "yaklasiyor";
  return "guncel";
}

function combineStatus(remainingKm: number | null, remainingDays: number | null): ReminderStatus {
  const candidates = [kmStatus(remainingKm), dateStatus(remainingDays)].filter(
    (s): s is ReminderStatus => s !== null,
  );
  if (candidates.length === 0) return "bilinmiyor";
  return candidates.reduce((a, b) => (SEVERITY[b] > SEVERITY[a] ? b : a));
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function localDateIso(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const totalMonths = y * 12 + (m - 1) + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = ((totalMonths % 12) + 12) % 12; // 0-indexed
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const targetDay = Math.min(d, lastDayOfTargetMonth);
  return `${targetYear}-${pad2(targetMonth + 1)}-${pad2(targetDay)}`;
}

function daysBetween(fromIso: string, toIso: string): number {
  const MS_PER_DAY = 86_400_000;
  const [fy, fm, fd] = fromIso.split("-").map(Number);
  const [ty, tm, td] = toIso.split("-").map(Number);
  const from = Date.UTC(fy, fm - 1, fd);
  const to = Date.UTC(ty, tm - 1, td);
  return Math.round((to - from) / MS_PER_DAY);
}

/**
 * Backend'in Repository.reminders() ile birebir aynı mantık: her kural için
 * servis geçmişindeki (yeniden eskiye sıralı) en yeni eşleşen kalem baseline olur.
 * Bu, backend çevrimdışıyken tarayıcıda kullanılır.
 */
export function computeReminders(
  history: readonly HistoryRecord[],
  currentKm: number,
  today: string = localDateIso(new Date()),
): Reminder[] {
  return MAINTENANCE_RULES.map((base) => {
    const own = service.intervals[base.id];
    const rule = own ? { ...base, intervalKm: own.km, intervalMonths: own.months } : base;
    const kw = rule.matchKeyword.toLocaleLowerCase("tr-TR");
    let match: { rec: HistoryRecord } | null = null;
    for (const rec of history) {
      const hit = rec.items.some((it) => {
        const title = it.title.toLocaleLowerCase("tr-TR");
        return title.includes(kw) && !rule.excludeKeywords?.some((x) => title.includes(x));
      });
      if (hit) {
        match = { rec };
        break; // history yeniden eskiye sıralı — ilk eşleşme en yenisi
      }
    }

    if (!match) {
      return {
        id: rule.id, title: rule.title, region: rule.region, status: "bilinmiyor",
        intervalKm: rule.intervalKm, intervalMonths: rule.intervalMonths,
        lastKm: null, lastDate: null, dueKm: null, dueDate: null,
        remainingKm: null, remainingDays: null,
      };
    }

    const { rec } = match;
    const dueKm = rule.intervalKm != null ? rec.km + rule.intervalKm : null;
    const dueDate = rule.intervalMonths != null ? addMonths(rec.dateIso, rule.intervalMonths) : null;
    const remainingKm = dueKm != null ? dueKm - currentKm : null;
    const remainingDays = dueDate != null ? daysBetween(today, dueDate) : null;

    return {
      id: rule.id, title: rule.title, region: rule.region,
      status: combineStatus(remainingKm, remainingDays),
      intervalKm: rule.intervalKm, intervalMonths: rule.intervalMonths,
      lastKm: rec.km, lastDate: rec.dateIso, dueKm, dueDate,
      remainingKm, remainingDays,
    };
  });
}

/** Bölgeye göre en acil hatırlatma yoksa null. Servis paneli/müşteri kartlarında sıralama için. */
export function sortBySeverity(reminders: readonly Reminder[]): Reminder[] {
  return [...reminders].sort((a, b) => SEVERITY[b.status] - SEVERITY[a.status]);
}
