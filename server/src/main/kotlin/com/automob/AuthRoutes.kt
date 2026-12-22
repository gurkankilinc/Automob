package com.automob

import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.auth.*
import io.ktor.server.plugins.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import org.mindrot.jbcrypt.BCrypt
import java.util.Locale

/** Kayıtsız e-postada da aynı bcrypt maliyeti ödensin: yanıt süresi hesabın varlığını ele vermesin. */
private val DUMMY_HASH: String = BCrypt.hashpw("automob-dummy", BCrypt.gensalt())

/** Veritabanındaki özet bozuksa jBCrypt hata fırlatır; bu bir sunucu hatası değil, başarısız giriştir. */
private fun passwordMatches(password: String, hash: String): Boolean =
    runCatching { BCrypt.checkpw(password, hash) }.getOrDefault(false)

/** bcrypt 72 bayttan sonrasını yok sayar; daha uzunu kabul etmek yanlış güven verir. */
private const val MAX_PASSWORD_BYTES = 72
private const val MIN_PASSWORD_LENGTH = 8

fun Application.configureAuthRouting() {
    val throttle = LoginThrottle()
    routing {
        route("/api/auth") {
            post("/login") {
                val req = call.receive<LoginRequest>()
                // Kolon sınırından uzun e-posta zaten kayıtlı olamaz; sayaç belleğini de şişirmesin
                if (req.email.length > 120) {
                    return@post call.respond(HttpStatusCode.Unauthorized, ApiError("E-posta veya şifre hatalı."))
                }
                val throttleKey = "${call.request.origin.remoteAddress}|${req.email.trim().lowercase(Locale.ROOT)}"
                if (throttle.isBlocked(throttleKey)) {
                    return@post call.respond(
                        HttpStatusCode.TooManyRequests,
                        ApiError("Çok fazla başarısız deneme. Birkaç dakika sonra tekrar deneyin."),
                    )
                }
                val user = Repository.findUserByEmail(req.email)
                val passwordOk = passwordMatches(req.password, user?.passwordHash ?: DUMMY_HASH)
                if (user == null || !passwordOk) {
                    throttle.recordFailure(throttleKey)
                    return@post call.respond(HttpStatusCode.Unauthorized, ApiError("E-posta veya şifre hatalı."))
                }
                throttle.reset(throttleKey)
                val token = AuthConfig.generateToken(user.email, user.role, user.displayName, user.tokenVersion)
                call.respond(LoginResponse(token = token, email = user.email, role = user.role, name = user.displayName))
            }

            authenticate("auth-jwt") {
                get("/me") {
                    val user = Repository.findUserByEmail(call.userEmail())
                        ?: return@get call.respond(HttpStatusCode.Unauthorized, ApiError("Giriş gerekli."))
                    call.respond(MeResponse(user.email, user.role, user.displayName))
                }

                patch("/me") {
                    val name = call.receive<UpdateMeRequest>().name.trim()
                    if (name.isEmpty() || name.length > 80) {
                        return@patch call.respond(HttpStatusCode.BadRequest, ApiError("Ad 1–80 karakter olmalı."))
                    }
                    Repository.updateDisplayName(call.userEmail(), name)
                    val user = Repository.findUserByEmail(call.userEmail())
                        ?: return@patch call.respond(HttpStatusCode.Unauthorized, ApiError("Giriş gerekli."))
                    call.respond(MeResponse(user.email, user.role, user.displayName))
                }

                /** Şifre değişince diğer cihazlardaki oturumlar kapanır; bu cihaz dönen yeni token ile sürer. */
                post("/password") {
                    val req = call.receive<ChangePasswordRequest>()
                    val key = "sifre|${call.userEmail()}"
                    if (throttle.isBlocked(key)) {
                        return@post call.respond(
                            HttpStatusCode.TooManyRequests,
                            ApiError("Çok fazla başarısız deneme. Birkaç dakika sonra tekrar deneyin."),
                        )
                    }
                    val user = Repository.findUserByEmail(call.userEmail())
                        ?: return@post call.respond(HttpStatusCode.Unauthorized, ApiError("Giriş gerekli."))
                    if (!passwordMatches(req.current, user.passwordHash)) {
                        throttle.recordFailure(key)
                        return@post call.respond(HttpStatusCode.BadRequest, ApiError("Mevcut şifre hatalı."))
                    }
                    if (req.next.length < MIN_PASSWORD_LENGTH || req.next.toByteArray().size > MAX_PASSWORD_BYTES) {
                        return@post call.respond(
                            HttpStatusCode.BadRequest,
                            ApiError("Yeni şifre en az $MIN_PASSWORD_LENGTH karakter, en fazla $MAX_PASSWORD_BYTES bayt olmalı."),
                        )
                    }
                    throttle.reset(key)
                    val version = Repository.updatePassword(user, BCrypt.hashpw(req.next, BCrypt.gensalt()))
                    val token = AuthConfig.generateToken(user.email, user.role, user.displayName, version)
                    call.respond(LoginResponse(token, user.email, user.role, user.displayName))
                }
            }
        }
    }
}
