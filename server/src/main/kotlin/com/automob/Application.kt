package com.automob

import com.auth0.jwt.JWT
import io.ktor.http.*
import io.ktor.serialization.kotlinx.json.*
import io.ktor.server.application.*
import io.ktor.server.auth.*
import io.ktor.server.auth.jwt.*
import io.ktor.server.engine.*
import io.ktor.server.netty.*
import io.ktor.server.plugins.callloging.*
import io.ktor.server.plugins.contentnegotiation.*
import io.ktor.server.plugins.cors.routing.*
import io.ktor.server.plugins.*
import io.ktor.server.plugins.ContentTransformationException
import io.ktor.server.plugins.defaultheaders.*
import io.ktor.server.plugins.statuspages.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.util.*
import io.ktor.util.cio.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import org.slf4j.LoggerFactory
import java.io.File
import java.nio.channels.ClosedChannelException
import java.util.UUID
import kotlin.system.exitProcess

fun main() {
    val port = System.getenv("PORT")?.toIntOrNull() ?: 8080
    // Geliştirme kipinde imza anahtarı ve demo şifreler herkesçe bilinir — yerel ağa açma
    val host = System.getenv("HOST")?.takeIf { it.isNotBlank() } ?: if (AuthConfig.isDev) "127.0.0.1" else "0.0.0.0"
    val log = LoggerFactory.getLogger("automob")
    // Hiçbir yerin yakalamadığı hata sessizce kaybolmasın
    Thread.setDefaultUncaughtExceptionHandler { t, e ->
        log.error("Yakalanmamış hata ({})", t.name, e)
        runCatching { Incidents.report(IncidentKind.COKME, "Yakalanmamış hata: ${e::class.simpleName}", e.stackTraceToString().take(4_000)) }
    }
    val marker = CrashMarker(File(System.getenv("LOG_DIR")?.takeIf { it.isNotBlank() } ?: "logs", "calisiyor"))
    try {
        embeddedServer(Netty, port = port, host = host) { module(marker) }.start(wait = false)
    } catch (e: Throwable) {
        log.error("Sunucu açılamadı ({}:{})", host, port, e)
        exitProcess(1)
    }
    // Port alındıktan sonra: aynı anda açılan ikinci kopya çalışanın işaretini çökme sanmasın
    marker.open()?.let { Incidents.report(IncidentKind.COKME, "Sunucu önceki çalışmada beklenmedik şekilde kapandı", "Son görülme: $it") }
    Runtime.getRuntime().addShutdownHook(Thread { marker.close() })
    Thread.currentThread().join()
}

private fun Application.module(marker: CrashMarker) {
    val calls = ActiveCalls()
    configureApp(calls = calls)
    val watchdog = Watchdog(calls, marker).apply { start() }
    environment.monitor.subscribe(ApplicationStopped) { watchdog.stop() }
}

/** Bu süreyi aşan istek "yavaş" (kasma), ikincisini aşan "takıldı" (donma) sayılır. Yükleme ağa bağlıdır, sınırı geniştir. */
private const val SLOW_MS = 2_000L
private const val STUCK_MS = 10_000L
private const val UPLOAD_STUCK_MS = 120_000L

private val REQUEST_ID = AttributeKey<String>("requestId")
private val ApplicationCall.requestId: String?
    get() = attributes.getOrNull(REQUEST_ID)

/** Gövde üst sınırları; fotoğraf başına sınırı ayrıca /api/uploads uygular (20 dosya × 8 MB). */
private const val MAX_JSON_BYTES = 1L * 1024 * 1024
private const val MAX_MULTIPART_BYTES = 165L * 1024 * 1024

/**
 * CORS_ALLOWED_ORIGINS girdisini (`https://app.example.com` ya da `app.example.com`) Ktor'un
 * beklediği host + şema çiftine ayırır. Şema verilmezse yalnızca https kabul edilir.
 */
internal fun parseCorsOrigin(raw: String): Pair<String, List<String>> {
    val scheme = raw.substringBefore("://", missingDelimiterValue = "https").lowercase()
    val host = raw.substringAfter("://").trimEnd('/')
    require(scheme == "http" || scheme == "https") { "CORS_ALLOWED_ORIGINS: geçersiz şema: $raw" }
    require(host.isNotEmpty() && '*' !in host && '/' !in host) { "CORS_ALLOWED_ORIGINS: geçersiz köken: $raw" }
    return host to listOf(scheme)
}

fun Application.configureApp(
    dbPath: String = "automob.db",
    uploadsDir: File = File("uploads"),
    calls: ActiveCalls = ActiveCalls(),
) {
    DatabaseFactory.init(dbPath)
    install(ContentNegotiation) {
        json(Json {
            prettyPrint = true
            ignoreUnknownKeys = true
            encodeDefaults = true
        })
    }
    // Her isteğe kısa bir numara: yanıtta, günlük satırında ve hata mesajında aynı
    intercept(ApplicationCallPipeline.Setup) {
        val id = UUID.randomUUID().toString().take(8)
        call.attributes.put(REQUEST_ID, id)
        call.response.header("X-Request-Id", id)
    }
    install(CallLogging) {
        mdc("istek") { it.requestId }
    }
    install(DefaultHeaders) {
        header("X-Content-Type-Options", "nosniff")
    }
    install(CORS) {
        allowHost("localhost:5173")
        allowHost("127.0.0.1:5173")
        allowHost("localhost:4173")
        allowHost("127.0.0.1:4173")
        System.getenv("CORS_ALLOWED_ORIGINS")
            ?.split(",")
            ?.map { it.trim() }
            ?.filter { it.isNotEmpty() }
            ?.forEach { raw ->
                val (host, schemes) = parseCorsOrigin(raw)
                allowHost(host, schemes = schemes)
            }
        allowMethod(HttpMethod.Get)
        allowMethod(HttpMethod.Post)
        allowMethod(HttpMethod.Put)
        allowMethod(HttpMethod.Patch)
        allowMethod(HttpMethod.Delete)
        allowMethod(HttpMethod.Options)
        allowHeader(HttpHeaders.ContentType)
        allowHeader(HttpHeaders.Authorization)
    }
    install(Authentication) {
        jwt("auth-jwt") {
            realm = AuthConfig.REALM
            verifier(
                JWT.require(AuthConfig.algorithm)
                    .withIssuer(AuthConfig.ISSUER)
                    .withAudience(AuthConfig.AUDIENCE)
                    .build(),
            )
            validate { credential ->
                val email = credential.payload.getClaim("email").asString()
                val role = AuthConfig.parseUserRole(credential.payload.getClaim("role").asString())
                // Hesap silinmiş, rolü ya da şifresi değişmişse eldeki token artık geçmez
                val user = email?.let(Repository::findUserByEmail)
                val version = credential.payload.getClaim("ver").asInt() ?: 0
                if (user != null && user.role == role && user.tokenVersion == version) JWTPrincipal(credential.payload) else null
            }
            challenge { _, _ ->
                call.respond(HttpStatusCode.Unauthorized, ApiError("Giriş gerekli."))
            }
        }
    }
    install(StatusPages) {
        // Gövde çözümlenemedi / geçersiz enum değeri → istemci hatası (500 değil)
        exception<BadRequestException> { call, cause ->
            // Ayrıntı (iç sınıf adları) yalnızca günlüğe yazılır
            call.application.environment.log.info("Geçersiz istek: ${cause.message}")
            call.respond(HttpStatusCode.BadRequest, ApiError("Geçersiz istek gövdesi."))
        }
        exception<ContentTransformationException> { call, _ ->
            call.respond(HttpStatusCode.UnsupportedMediaType, ApiError("Desteklenmeyen içerik türü."))
        }
        exception<Throwable> { call, cause ->
            // İstemci bağlantıyı kapattı: sunucu hatası değil
            if (cause is CancellationException || cause is ClosedChannelException || cause is ChannelIOException) throw cause
            val route = "${call.request.httpMethod.value} ${call.request.path()}"
            if (generateSequence(cause) { it.cause }.any { it.message?.contains("SQLITE_BUSY") == true }) {
                Incidents.report(IncidentKind.KASMA, "Veritabanı meşgul: $route", cause.message?.take(500), call.requestId)
                call.response.header(HttpHeaders.RetryAfter, "2")
                call.respond(HttpStatusCode.ServiceUnavailable, ApiError("Sistem şu an yoğun. Birkaç saniye sonra yeniden deneyin.", call.requestId))
                return@exception
            }
            call.application.environment.log.error("Beklenmeyen hata: {}", route, cause)
            Incidents.report(IncidentKind.HATA, "${cause::class.simpleName}: $route", cause.stackTraceToString().take(4_000), call.requestId)
            call.respond(HttpStatusCode.InternalServerError, ApiError("Beklenmeyen sunucu hatası.", call.requestId))
        }
    }
    // Veritabanı, bcrypt ve dosya işlemleri iş parçacığını bloklar. Netty'nin az sayıdaki iş parçacığında
    // koşarlarsa birkaç yavaş istek bütün sunucuyu dondurur; bu yüzden istekler IO havuzunda işlenir.
    intercept(ApplicationCallPipeline.Plugins) {
        val upload = call.request.contentType().match(ContentType.MultiPart.Any)
        val name = "${call.request.httpMethod.value} ${call.request.path()}"
        withContext(Dispatchers.IO) {
            val id = calls.begin("$name (${call.requestId})", if (upload) UPLOAD_STUCK_MS else STUCK_MS)
            try {
                proceed()
            } finally {
                val ms = calls.end(id)
                if (!upload && ms >= SLOW_MS) Incidents.report(IncidentKind.KASMA, "Yavaş istek: $name", "$ms ms sürdü", call.requestId)
            }
        }
    }
    // Gövde belleğe alınmadan önce boyut denetimi. Uzunluğu bildirilmeyen (chunked) JSON reddedilir.
    intercept(ApplicationCallPipeline.Plugins) {
        val hasBody = call.request.httpMethod in setOf(HttpMethod.Post, HttpMethod.Put, HttpMethod.Patch)
        if (!hasBody) return@intercept
        val limit = if (call.request.contentType().match(ContentType.MultiPart.Any)) MAX_MULTIPART_BYTES else MAX_JSON_BYTES
        val length = call.request.contentLength()
        if (length == null && call.request.headers[HttpHeaders.TransferEncoding] != null) {
            call.respond(HttpStatusCode.LengthRequired, ApiError("İstek boyutu bildirilmeli."))
            finish()
        } else if (length != null && length > limit) {
            call.respond(HttpStatusCode.PayloadTooLarge, ApiError("İstek çok büyük."))
            finish()
        }
    }
    configureAuthRouting()
    configureRouting(uploadsDir)
    configureSettingsRouting()
}
