package com.automob

import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.auth.*
import io.ktor.server.auth.jwt.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import org.mindrot.jbcrypt.BCrypt

fun Application.configureAuthRouting() {
    routing {
        route("/api/auth") {
            post("/login") {
                val req = call.receive<LoginRequest>()
                val user = Repository.findUserByEmail(req.email)
                if (user == null || !BCrypt.checkpw(req.password, user.passwordHash)) {
                    return@post call.respond(HttpStatusCode.Unauthorized, ApiError("E-posta veya şifre hatalı."))
                }
                val token = AuthConfig.generateToken(user.email, user.role, user.displayName)
                call.respond(LoginResponse(token = token, email = user.email, role = user.role, name = user.displayName))
            }

            authenticate("auth-jwt") {
                get("/me") {
                    val p = call.principal<JWTPrincipal>()!!
                    val email = p.payload.getClaim("email").asString()
                    val role = AuthConfig.parseUserRole(p.payload.getClaim("role").asString())
                        ?: return@get call.respond(HttpStatusCode.Unauthorized, ApiError("Geçersiz oturum rolü."))
                    val name = p.payload.getClaim("name").asString() ?: email
                    call.respond(
                        MeResponse(
                            email = email,
                            role = role,
                            name = name,
                        ),
                    )
                }
            }
        }
    }
}
