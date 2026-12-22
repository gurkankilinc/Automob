export interface ServiceSettings {
  name: string;
  tagline: string;
  phone: string;
  /** Bakıma bu kadar km / gün kala "yaklaşıyor" denir. */
  reminderKm: number;
  reminderDays: number;
  /** Kural kimliği → servisin kendi aralığı; olmayan kural varsayılanını kullanır. */
  intervals: Record<string, { km: number | null; months: number | null }>;
}

/** Servis bilgisi ve bakım ayarları. Açılışta sunucudan güncellenir (Ayarlar → Servis bilgileri). */
export const service: ServiceSettings = {
  name: "USTA MOTORS",
  tagline: "Oto Servis & Bakım",
  phone: "0212 000 00 00",
  reminderKm: 1000,
  reminderDays: 30,
  intervals: {},
};
