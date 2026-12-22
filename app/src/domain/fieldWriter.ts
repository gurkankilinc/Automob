/**
 * Tek bir alanın (km, renk, kasa tipi, bir kaporta paneli) iyimser yazmalarını sıraya koyar.
 *
 * - İstekler aynı anda değil art arda gider; sunucuda son yazılan, son seçilen değer olur.
 * - Sırası gelmeden yerine yenisi gelen yazma hiç gönderilmez.
 * - Hata, yalnızca en yeni yazmaya aitse ekrana yansır ve sunucunun son onayladığı değere dönülür.
 */
export interface FieldWriter<T> {
  /** Sonuç: true = bu değer (ya da daha yenisi) için geri alma gerekmedi. */
  write(send: () => Promise<T>, on: { ok?: (value: T) => void; fail: (confirmed: T, err: unknown) => void }): Promise<boolean>;
}

export function createFieldWriter<T>(initial: T): FieldWriter<T> {
  let confirmed = initial;
  let latest = 0;
  let tail: Promise<unknown> = Promise.resolve();

  return {
    write(send, on) {
      const id = ++latest;
      const run = tail.then(async () => {
        if (id !== latest) return true;
        try {
          confirmed = await send();
        } catch (err) {
          if (id !== latest) return true;
          on.fail(confirmed, err);
          return false;
        }
        if (id === latest) on.ok?.(confirmed);
        return true;
      });
      tail = run;
      return run;
    },
  };
}
