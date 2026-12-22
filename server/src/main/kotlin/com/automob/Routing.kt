package com.automob

import io.ktor.http.content.*
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.auth.*
import io.ktor.server.auth.jwt.*
import io.ktor.server.http.content.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import kotlinx.serialization.Serializable
import java.io.File
import java.util.UUID

@Serializable
data class HealthResponse(val status: String, val service: String)

private const val MAX_UPLOAD_BYTES = 8L * 1024 * 1024 // 8 MB — basit bir sınır, prod-hardened değil
private const val MAX_UPLOAD_FILES = 20
private const val MAX_RECORD_ITEMS = 100
private const val MAX_ITEM_PHOTOS = 20
private val ALLOWED_IMAGE_MIME = setOf("image/jpeg", "image/jpg", "image/png", "image/webp")

private fun detectRasterImageExt(header: ByteArray, len: Int): String? {
    if (len >= 3 &&
        header[0] == 0xFF.toByte() &&
        header[1] == 0xD8.toByte() &&
        header[2] == 0xFF.toByte()
    ) {
        return "jpg"
    }
    if (len >= 8 &&
        header[0] == 0x89.toByte() &&
        header[1] == 0x50.toByte() &&
        header[2] == 0x4E.toByte() &&
        header[3] == 0x47.toByte() &&
        header[4] == 0x0D.toByte() &&
        header[5] == 0x0A.toByte() &&
        header[6] == 0x1A.toByte() &&
        header[7] == 0x0A.toByte()
    ) {
        return "png"
    }
    if (len >= 12 &&
        header[0] == 0x52.toByte() &&
        header[1] == 0x49.toByte() &&
        header[2] == 0x46.toByte() &&
        header[3] == 0x46.toByte() &&
        header[8] == 0x57.toByte() &&
        header[9] == 0x45.toByte() &&
        header[10] == 0x42.toByte() &&
        header[11] == 0x50.toByte()
    ) {
        return "webp"
    }
    return null
}

fun Application.configureRouting(uploadsDir: File = File("uploads")) {
    uploadsDir.mkdirs()

    routing {
        get("/api/health") {
            Repository.ping() // veritabanı açılamıyorsa "sağlıklı" denmesin
            call.respond(HealthResponse("ok", "automob"))
        }

        get("/api/service") {
            call.respond(Repository.service())
        }

        get("/api/catalog") {
            call.respond(Repository.catalog)
        }

        staticFiles("/uploads", uploadsDir)

        authenticate("auth-jwt") {
            get("/api/my/vehicles") {
                val principal = call.principal<JWTPrincipal>()!!
                val role = AuthConfig.parseUserRole(principal.payload.getClaim("role").asString())
                    ?: return@get call.respond(HttpStatusCode.Forbidden, ApiError("Geçersiz kullanıcı rolü."))
                val email = principal.payload.getClaim("email").asString().orEmpty()
                val vehicles = when (role) {
                    UserRole.MUSTERI -> Repository.vehiclesByOwnerEmail(email)
                    UserRole.ISLETME -> Repository.allVehicles()
                }
                call.respond(vehicles)
            }

            get("/api/customers") {
                if (!call.requireIsletme()) return@get
                val q = call.request.queryParameters["q"]
                call.respond(Repository.customers(q))
            }

            get("/api/customers/{customerId}") {
                if (!call.requireIsletme()) return@get
                val customerId = call.parameters["customerId"]!!
                val vehicle = Repository.vehicleByCustomerId(customerId)
                    ?: return@get call.respond(HttpStatusCode.NotFound, ApiError("Müşteri bulunamadı: $customerId"))
                call.respond(vehicle)
            }

            route("/api/vehicles/{plate}") {
                get {
                    val plate = call.parameters["plate"]!!
                    if (!call.vehicleAccess(plate, write = false)) return@get
                    val vehicle = Repository.vehicle(plate)
                        ?: return@get call.respond(HttpStatusCode.NotFound, ApiError("Araç bulunamadı: $plate"))
                    call.respond(vehicle)
                }

                get("/records") {
                    val plate = call.parameters["plate"]!!
                    if (!call.vehicleAccess(plate, write = false)) return@get
                    if (Repository.vehicle(plate) == null) {
                        return@get call.respond(HttpStatusCode.NotFound, ApiError("Araç bulunamadı: $plate"))
                    }
                    call.respond(Repository.records(plate))
                }

                get("/suggestions") {
                    val plate = call.parameters["plate"]!!
                    if (!call.vehicleAccess(plate, write = false)) return@get
                    if (Repository.vehicle(plate) == null) {
                        return@get call.respond(HttpStatusCode.NotFound, ApiError("Araç bulunamadı: $plate"))
                    }
                    call.respond(Repository.suggestions(plate))
                }

                post("/suggestions") {
                    val plate = call.parameters["plate"]!!
                    if (!call.vehicleAccess(plate, write = true)) return@post
                    val req = call.receive<CreateSuggestionRequest>()
                    if (req.region !in Repository.catalog.regions.keys) {
                        return@post call.respond(HttpStatusCode.BadRequest, ApiError("Geçersiz bölge: ${req.region}"))
                    }
                    if (req.title.isBlank() || req.title.trim().length > 160) {
                        return@post call.respond(HttpStatusCode.BadRequest, ApiError("Geçersiz öneri başlığı."))
                    }
                    if (req.price < 0) {
                        return@post call.respond(HttpStatusCode.BadRequest, ApiError("Fiyat negatif olamaz."))
                    }
                    val created = Repository.createSuggestion(plate, req)
                        ?: return@post call.respond(HttpStatusCode.NotFound, ApiError("Araç bulunamadı: $plate"))
                    call.respond(HttpStatusCode.Created, created)
                }

                delete("/suggestions/{id}") {
                    val plate = call.parameters["plate"]!!
                    if (!call.vehicleAccess(plate, write = true)) return@delete
                    val id = call.parameters["id"]?.toIntOrNull()
                        ?: return@delete call.respond(HttpStatusCode.BadRequest, ApiError("Geçersiz öneri ID."))
                    if (Repository.vehicle(plate) == null) {
                        return@delete call.respond(HttpStatusCode.NotFound, ApiError("Araç bulunamadı: $plate"))
                    }
                    if (!Repository.deleteSuggestion(plate, id)) {
                        return@delete call.respond(HttpStatusCode.NotFound, ApiError("Öneri bulunamadı: $id"))
                    }
                    call.respond(HttpStatusCode.NoContent)
                }

                get("/reminders") {
                    val plate = call.parameters["plate"]!!
                    if (!call.vehicleAccess(plate, write = false)) return@get
                    if (Repository.vehicle(plate) == null) {
                        return@get call.respond(HttpStatusCode.NotFound, ApiError("Araç bulunamadı: $plate"))
                    }
                    call.respond(Repository.reminders(plate))
                }

                /**
                 * Servis girişinde okunan km ve kasa tipi düzeltmesi. Kısmi güncelleme:
                 * gövdede verilmeyen alan değişmez. Güncel araç kaydını döner — km
                 * sunucuda geriye alınmadığı için istemci yanıttaki değeri esas almalı.
                 */
                patch {
                    val plate = call.parameters["plate"]!!
                    if (!call.vehicleAccess(plate, write = true)) return@patch
                    val req = call.receive<UpdateVehicleRequest>()
                    if (req.km != null && req.km !in 0..5_000_000) {
                        return@patch call.respond(HttpStatusCode.BadRequest, ApiError("Geçersiz km değeri."))
                    }
                    if (req.color != null && !Regex("^#[0-9a-fA-F]{6}$").matches(req.color.trim())) {
                        return@patch call.respond(HttpStatusCode.BadRequest, ApiError("Geçersiz renk kodu."))
                    }
                    val updated = Repository.updateVehicle(plate, req)
                        ?: return@patch call.respond(HttpStatusCode.NotFound, ApiError("Araç bulunamadı: $plate"))
                    call.respond(updated)
                }

                post("/records") {
                    val plate = call.parameters["plate"]!!
                    if (!call.vehicleAccess(plate, write = true)) return@post
                    val req = call.receive<CreateRecordRequest>()
                    if (req.km !in 0..5_000_000) {
                        return@post call.respond(HttpStatusCode.BadRequest, ApiError("Geçersiz km değeri."))
                    }
                    if (req.items.isEmpty()) {
                        return@post call.respond(HttpStatusCode.BadRequest, ApiError("En az bir işlem kalemi gerekli."))
                    }
                    if (req.items.size > MAX_RECORD_ITEMS || req.items.any { (it.photos?.size ?: 0) > MAX_ITEM_PHOTOS }) {
                        return@post call.respond(HttpStatusCode.BadRequest, ApiError("Kayıtta çok fazla kalem veya fotoğraf var."))
                    }
                    for (item in req.items) {
                        val trimmedTitle = item.title.trim()
                        if (trimmedTitle.isEmpty() || trimmedTitle.length > 160) {
                            return@post call.respond(HttpStatusCode.BadRequest, ApiError("Geçersiz kalem başlığı."))
                        }
                        if (item.price != null && item.price < 0) {
                            return@post call.respond(HttpStatusCode.BadRequest, ApiError("Kalem fiyatı negatif olamaz."))
                        }
                        if (item.region != null && item.region !in Repository.catalog.regions.keys) {
                            return@post call.respond(HttpStatusCode.BadRequest, ApiError("Geçersiz bölge: ${item.region}"))
                        }
                    }
                    if (req.requestId != null && !Regex("^[A-Za-z0-9-]{8,64}$").matches(req.requestId)) {
                        return@post call.respond(HttpStatusCode.BadRequest, ApiError("Geçersiz kayıt anahtarı."))
                    }
                    val record = Repository.createRecord(plate, req)
                        ?: return@post call.respond(HttpStatusCode.NotFound, ApiError("Araç bulunamadı: $plate"))
                    call.respond(HttpStatusCode.Created, record)
                }

                get("/panels") {
                    val plate = call.parameters["plate"]!!
                    if (!call.vehicleAccess(plate, write = false)) return@get
                    if (Repository.vehicle(plate) == null) {
                        return@get call.respond(HttpStatusCode.NotFound, ApiError("Araç bulunamadı: $plate"))
                    }
                    call.respond(Repository.panels(plate))
                }

                put("/panels/{panelId}") {
                    val plate = call.parameters["plate"]!!
                    if (!call.vehicleAccess(plate, write = true)) return@put
                    val panelId = call.parameters["panelId"]!!
                    if (panelId !in BODY_PANEL_IDS) {
                        return@put call.respond(
                            HttpStatusCode.BadRequest, ApiError("Bilinmeyen kaporta paneli: $panelId"),
                        )
                    }
                    val req = call.receive<UpdatePanelRequest>()
                    val by = call.principal<JWTPrincipal>()?.payload?.getClaim("email")?.asString()
                    val saved = Repository.setPanel(plate, panelId, req.state, req.note?.take(200), by)
                        ?: return@put call.respond(HttpStatusCode.NotFound, ApiError("Araç bulunamadı: $plate"))
                    call.respond(saved)
                }
            }

            post("/api/uploads") {
                val principal = call.principal<JWTPrincipal>()!!
                if (AuthConfig.parseUserRole(principal.payload.getClaim("role").asString()) != UserRole.ISLETME) {
                    return@post call.respond(
                        HttpStatusCode.Forbidden,
                        ApiError("Yalnızca işletme kullanıcıları fotoğraf yükleyebilir."),
                    )
                }

                val urls = mutableListOf<String>()
                val createdFiles = mutableListOf<File>()
                var tooLarge = false
                var invalidFile = false
                var tooMany = false
                val multipart = call.receiveMultipart()
                try {
                    multipart.forEachPart { part ->
                        if (part is PartData.FileItem && !tooLarge && !invalidFile && !tooMany) {
                            if (createdFiles.size >= MAX_UPLOAD_FILES) {
                                tooMany = true
                                part.dispose()
                                return@forEachPart
                            }
                            val mime = part.contentType?.withoutParameters()?.toString()?.lowercase()
                            if (mime !in ALLOWED_IMAGE_MIME) {
                                invalidFile = true
                            } else {
                                var targetFile: File? = null
                                var written: Long
                                part.streamProvider().use { input ->
                                    val headBuf = ByteArray(12)
                                    var headLen = 0
                                    while (headLen < headBuf.size) {
                                        val r = input.read(headBuf, headLen, headBuf.size - headLen)
                                        if (r < 0) break
                                        headLen += r
                                    }
                                    val ext = detectRasterImageExt(headBuf, headLen)
                                    if (ext == null) {
                                        invalidFile = true
                                    } else {
                                        val name = "${UUID.randomUUID()}.$ext"
                                        val file = File(uploadsDir, name)
                                        targetFile = file
                                        createdFiles.add(file)
                                        file.outputStream().use { output ->
                                            output.write(headBuf, 0, headLen)
                                            written = headLen.toLong()
                                            val buf = ByteArray(8192)
                                            while (true) {
                                                val n = input.read(buf)
                                                if (n < 0) break
                                                written += n
                                                if (written > MAX_UPLOAD_BYTES) {
                                                    tooLarge = true
                                                    break
                                                }
                                                output.write(buf, 0, n)
                                            }
                                        }
                                        if (!tooLarge) urls.add("/uploads/$name")
                                    }
                                }
                                if (tooLarge || invalidFile) {
                                    targetFile?.delete()
                                }
                            }
                        }
                        part.dispose()
                    }
                } catch (e: Throwable) {
                    // Bağlantı koptu / disk doldu: yarım kalan dosyalar yayında kalmasın
                    createdFiles.forEach { it.delete() }
                    throw e
                }

                if (tooLarge || invalidFile || tooMany) {
                    createdFiles.forEach { it.delete() }
                }

                when {
                    tooLarge -> call.respond(HttpStatusCode.PayloadTooLarge, ApiError("Dosya çok büyük (azami 8 MB)."))
                    tooMany -> call.respond(HttpStatusCode.BadRequest, ApiError("Tek seferde en fazla $MAX_UPLOAD_FILES fotoğraf yüklenebilir."))
                    invalidFile -> call.respond(
                        HttpStatusCode.BadRequest,
                        ApiError("Geçersiz görsel formatı. Yalnızca JPEG, PNG veya WebP yüklenebilir."),
                    )
                    urls.isEmpty() -> call.respond(HttpStatusCode.BadRequest, ApiError("Görsel dosya bulunamadı."))
                    else -> call.respond(HttpStatusCode.Created, UploadResponse(urls))
                }
            }
        }
    }
}

/**
 * Müşteri listesi/arama diğer müşterilerin ad+telefon bilgisini taşıdığından yalnızca
 * isletme rolüne açık — musteri kendi aracı dışında hiçbir kayda erişememeli.
 */
internal fun ApplicationCall.userEmail(): String =
    principal<JWTPrincipal>()!!.payload.getClaim("email").asString()

internal suspend fun ApplicationCall.requireIsletme(): Boolean {
    val principal = principal<JWTPrincipal>()!!
    if (AuthConfig.parseUserRole(principal.payload.getClaim("role").asString()) == UserRole.ISLETME) return true
    respond(HttpStatusCode.Forbidden, ApiError("Bu işlem için işletme yetkisi gerekir."))
    return false
}

/**
 * isletme rolü her araca tam erişir; musteri rolü yalnızca kendi aracına (ownerEmail
 * eşleşmesi) ve yalnızca okumaya (write=false) erişebilir. Yanıtı kendi yazar; false
 * dönerse çağıran taraf işlemi durdurmalı (`return@get` / `return@post`).
 */
private suspend fun ApplicationCall.vehicleAccess(plate: String, write: Boolean): Boolean {
    val principal = principal<JWTPrincipal>()!!
    val role = AuthConfig.parseUserRole(principal.payload.getClaim("role").asString())
    if (role == UserRole.ISLETME) return true
    if (role != UserRole.MUSTERI) {
        respond(HttpStatusCode.Forbidden, ApiError("Geçersiz kullanıcı rolü."))
        return false
    }
    if (write) {
        respond(HttpStatusCode.Forbidden, ApiError("Bu işlem için işletme yetkisi gerekir."))
        return false
    }
    val email = principal.payload.getClaim("email").asString()
    val owner = Repository.ownerEmail(plate)
    if (owner == null || !owner.equals(email, ignoreCase = true)) {
        respond(HttpStatusCode.Forbidden, ApiError("Bu araca erişim yetkiniz yok."))
        return false
    }
    return true
}
