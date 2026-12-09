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
import io.ktor.server.plugins.defaultheaders.*
import io.ktor.server.plugins.statuspages.*
import io.ktor.server.response.*
import kotlinx.serialization.json.Json
import java.io.File

fun main() {
    val port = System.getenv("PORT")?.toIntOrNull() ?: 8080
    embeddedServer(Netty, port = port, host = "0.0.0.0", module = Application::module).start(wait = true)
}

fun Application.module() {
    configureApp()
}

fun Application.configureApp(
    dbPath: String = "automob.db",
    uploadsDir: File = File("uploads"),
) {
    DatabaseFactory.init(dbPath)
    install(ContentNegotiation) {
        json(Json {
            prettyPrint = true
            ignoreUnknownKeys = true
            encodeDefaults = true
        })
    }
    install(CallLogging)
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
            ?.forEach { allowHost(it, schemes = listOf("http", "https")) }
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
                if (email != null && role != null) JWTPrincipal(credential.payload) else null
            }
            challenge { _, _ ->
                call.respond(HttpStatusCode.Unauthorized, ApiError("Giriş gerekli."))
            }
        }
    }
    install(StatusPages) {
        // Gövde çözümlenemedi / geçersiz enum değeri → istemci hatası (500 değil)
        exception<BadRequestException> { call, cause ->
            call.respond(HttpStatusCode.BadRequest, ApiError(cause.message ?: "Geçersiz istek"))
        }
        exception<Throwable> { call, cause ->
            call.application.environment.log.error("Unhandled exception", cause)
            call.respond(HttpStatusCode.InternalServerError, ApiError("Beklenmeyen sunucu hatası."))
        }
    }
    configureAuthRouting()
    configureRouting(uploadsDir)
}
