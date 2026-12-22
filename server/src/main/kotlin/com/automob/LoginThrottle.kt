package com.automob

/**
 * Başarısız giriş denemelerini (istemci adresi + e-posta) başına sayar. Tek süreçli
 * prototip için bellek içidir; birden fazla sunucuda ortak bir depoya taşınmalıdır.
 */
class LoginThrottle(
    private val maxFailures: Int = 10,
    private val windowMs: Long = 5 * 60 * 1000L,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private class Entry(var failures: Int, val windowStart: Long)

    private val entries = HashMap<String, Entry>()

    @Synchronized
    fun isBlocked(key: String): Boolean {
        val entry = entries[key] ?: return false
        if (now() - entry.windowStart >= windowMs) {
            entries.remove(key)
            return false
        }
        return entry.failures >= maxFailures
    }

    @Synchronized
    fun recordFailure(key: String) {
        // Rastgele e-postalarla belleğin büyümesini önle: süresi dolanları at
        if (entries.size >= 10_000) entries.values.removeIf { now() - it.windowStart >= windowMs }
        val entry = entries[key]?.takeIf { now() - it.windowStart < windowMs }
        if (entry != null) entry.failures++ else entries[key] = Entry(1, now())
    }

    @Synchronized
    fun reset(key: String) {
        entries.remove(key)
    }
}
