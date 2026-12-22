/**
 * Servis kaydının gönderim anahtarı. Yanıt kaybolursa kayıt sunucuda oluşmuş olabilir; aynı içerik
 * aynı anahtarla yeniden gönderilir ve sunucu ikinci bir kayıt açmaz. Sayfa yenilense de geçerlidir.
 */
const PREFIX = "automob_kayit_";

/** crypto.randomUUID yalnızca güvenli adreslerde var; servis ağındaki http adresinde de çalışmalı. */
function newKey(): string {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function recordKey(plate: string, content: string): string {
  const storageKey = PREFIX + plate;
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null") as { content: string; key: string } | null;
    if (saved?.content === content) return saved.key;
  } catch { /* bozuk kayıt: yeni anahtar üretilir */ }
  const key = newKey();
  try {
    localStorage.setItem(storageKey, JSON.stringify({ content, key }));
  } catch { /* depolama dolu: anahtar yalnızca bu deneme için geçerli */ }
  return key;
}

export function clearRecordKey(plate: string): void {
  localStorage.removeItem(PREFIX + plate);
}
