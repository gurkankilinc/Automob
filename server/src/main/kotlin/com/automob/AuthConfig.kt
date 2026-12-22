package com.automob

import com.auth0.jwt.JWT
import com.auth0.jwt.algorithms.Algorithm
import java.util.Date

/**
 * JWT ayarları ve token üretimi.
 *
 * İmza anahtarı `JWT_SECRET` ortam değişkeninden okunur. Kaynak kodundaki anahtar herkesçe
 * bilindiği için yalnızca `AUTOMOB_DEV=true` iken kullanılır (`./gradlew run` ve testler bunu
 * kendisi ayarlar); aksi hâlde sunucu açılmaz.
 */
object AuthConfig {
    /** Yerel geliştirme kipi: bilinen imza anahtarına ve demo hesaplarına izin verir. */
    val isDev: Boolean = System.getenv("AUTOMOB_DEV")?.lowercase() == "true"

    const val REALM = "automob"
    const val ISSUER = "automob-server"
    const val AUDIENCE = "automob-clients"
    private val SECRET: String =
        System.getenv("JWT_SECRET")?.takeIf { it.isNotBlank() }
            ?: "automob-dev-secret-do-not-use-in-production".takeIf { isDev }
            ?: error("JWT_SECRET tanımlı değil. Yerel geliştirme için AUTOMOB_DEV=true ayarlayın.")
    private const val EXPIRY_MS = 7L * 24 * 60 * 60 * 1000 // 7 gün — prototip kolaylığı

    val algorithm: Algorithm = Algorithm.HMAC256(SECRET)

    fun parseUserRole(raw: String?): UserRole? = when (raw?.lowercase()) {
        "isletme" -> UserRole.ISLETME
        "musteri" -> UserRole.MUSTERI
        else -> null
    }

    fun generateToken(email: String, role: UserRole, name: String, version: Int = 0): String =
        JWT.create()
            .withIssuer(ISSUER)
            .withAudience(AUDIENCE)
            .withClaim("email", email)
            .withClaim("role", role.name.lowercase())
            .withClaim("name", name)
            .withClaim("ver", version)
            .withExpiresAt(Date(System.currentTimeMillis() + EXPIRY_MS))
            .sign(algorithm)
}
