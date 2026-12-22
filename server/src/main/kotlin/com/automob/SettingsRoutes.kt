package com.automob

import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.auth.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*

private const val MAX_INCIDENTS_PER_REQUEST = 20

/** Hatalı bir istemci günlüğü dolduramasın: kullanıcı başına dakikada en çok bu kadar istek. */
private const val INCIDENT_REQUESTS_PER_MINUTE = 30

/** Servis bilgisi alanlarını denetler; geçersizse gösterilecek mesajı döner. */
internal fun validateService(s: ServiceInfo): String? = when {
    s.name.isBlank() || s.name.length > 60 -> "Servis adı 1–60 karakter olmalı."
    s.tagline.length > 80 -> "Slogan en fazla 80 karakter olabilir."
    s.phone.length > 30 -> "Telefon en fazla 30 karakter olabilir."
    s.reminderKm !in 0..20_000 -> "Km uyarı eşiği 0–20.000 arasında olmalı."
    s.reminderDays !in 0..365 -> "Gün uyarı eşiği 0–365 arasında olmalı."
    s.intervals.keys.any { id -> MAINTENANCE_RULES.none { it.id == id } } -> "Bilinmeyen bakım kalemi."
    s.intervals.values.any { it.km == null && it.months == null } -> "Her bakım için km ya da ay aralığı girin."
    s.intervals.values.any { (it.km ?: 500) !in 500..500_000 } -> "Bakım aralığı 500–500.000 km arasında olmalı."
    s.intervals.values.any { (it.months ?: 1) !in 1..240 } -> "Bakım aralığı 1–240 ay arasında olmalı."
    else -> null
}

fun Application.configureSettingsRouting() {
    val limiter = LoginThrottle(maxFailures = INCIDENT_REQUESTS_PER_MINUTE, windowMs = 60_000)
    routing {
        authenticate("auth-jwt") {
            put("/api/service") {
                if (!call.requireIsletme()) return@put
                val req = call.receive<ServiceInfo>().let {
                    it.copy(name = it.name.trim(), tagline = it.tagline.trim(), phone = it.phone.trim())
                }
                validateService(req)?.let { return@put call.respond(HttpStatusCode.BadRequest, ApiError(it)) }
                call.respond(Repository.saveService(req))
            }

            /** Tarayıcıdaki çökme/donma/kasma kayıtları. Müşteri hesabı da gönderebilir, okuyamaz. */
            post("/api/logs") {
                val user = call.userEmail()
                if (limiter.isBlocked(user)) {
                    return@post call.respond(HttpStatusCode.TooManyRequests, ApiError("Çok fazla kayıt gönderildi."))
                }
                limiter.recordFailure(user)
                val list = call.receive<List<ClientIncident>>()
                if (list.size > MAX_INCIDENTS_PER_REQUEST) {
                    return@post call.respond(HttpStatusCode.BadRequest, ApiError("Tek seferde en fazla $MAX_INCIDENTS_PER_REQUEST kayıt gönderilebilir."))
                }
                list.forEach { Incidents.fromClient(it, user) }
                call.respond(HttpStatusCode.NoContent)
            }

            get("/api/logs") {
                if (!call.requireIsletme()) return@get
                val limit = call.request.queryParameters["limit"]?.toIntOrNull()?.coerceIn(1, 500) ?: 100
                call.respond(Incidents.list(limit))
            }

            delete("/api/logs") {
                if (!call.requireIsletme()) return@delete
                Incidents.clear()
                call.application.log.info("Sorun kayıtları temizlendi: {}", call.userEmail())
                call.respond(HttpStatusCode.NoContent)
            }
        }
    }
}
