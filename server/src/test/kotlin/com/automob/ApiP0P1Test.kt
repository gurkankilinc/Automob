package com.automob

import io.ktor.client.request.*
import io.ktor.client.request.forms.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.server.testing.*
import kotlinx.serialization.json.Json
import org.jetbrains.exposed.sql.statements.StatementType
import org.jetbrains.exposed.sql.transactions.transaction
import java.io.File
import java.nio.file.Files
import kotlin.test.*

class ApiP0P1Test {

    private val json = Json { ignoreUnknownKeys = true }

    private fun withTestServer(block: suspend ApplicationTestBuilder.(uploadsDir: File) -> Unit) {
        val tmpDir = Files.createTempDirectory("automob-test-").toFile()
        val dbFile = File(tmpDir, "test.db")
        val uploadsDir = File(tmpDir, "uploads")
        try {
            testApplication {
                application {
                    configureApp(dbPath = dbFile.absolutePath, uploadsDir = uploadsDir)
                }
                block(uploadsDir)
            }
        } finally {
            tmpDir.deleteRecursively()
        }
    }

    private suspend fun ApplicationTestBuilder.loginAs(email: String, password: String): String {
        val res = client.post("/api/auth/login") {
            contentType(ContentType.Application.Json)
            setBody("""{"email":"$email","password":"$password"}""")
        }
        assertEquals(HttpStatusCode.OK, res.status)
        return json.decodeFromString<LoginResponse>(res.bodyAsText()).token
    }

    @Test
    fun `parseUserRole is fail-closed for unknown roles`() {
        assertEquals(UserRole.ISLETME, AuthConfig.parseUserRole("isletme"))
        assertEquals(UserRole.MUSTERI, AuthConfig.parseUserRole("MUSTERI"))
        assertNull(AuthConfig.parseUserRole("admin"))
        assertNull(AuthConfig.parseUserRole(""))
        assertNull(AuthConfig.parseUserRole(null))
    }

    @Test
    fun `my vehicles returns only owned vehicle for customer and denies others`() = withTestServer {
        val token = loginAs("musteri@example.com", "musteri123")

        val myRes = client.get("/api/my/vehicles") {
            header(HttpHeaders.Authorization, "Bearer $token")
        }
        assertEquals(HttpStatusCode.OK, myRes.status)
        val vehicles = json.decodeFromString<List<Vehicle>>(myRes.bodyAsText())
        assertEquals(1, vehicles.size)
        assertEquals("34 ABC 123", vehicles.first().plate)

        val otherRes = client.get("/api/vehicles/06XYZ99") {
            header(HttpHeaders.Authorization, "Bearer $token")
        }
        assertEquals(HttpStatusCode.Forbidden, otherRes.status)
    }

    @Test
    fun `createRecord validates inputs and never rolls vehicle km backwards`() = withTestServer {
        val token = loginAs("servis@ustamotors.com", "servis123")

        val negKm = client.post("/api/vehicles/34ABC123/records") {
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody("""{"km":-5,"items":[{"region":"motor","title":"Yağ","price":100}]}""")
        }
        assertEquals(HttpStatusCode.BadRequest, negKm.status)

        val emptyItems = client.post("/api/vehicles/34ABC123/records") {
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody("""{"km":85000,"items":[]}""")
        }
        assertEquals(HttpStatusCode.BadRequest, emptyItems.status)

        val badRegion = client.post("/api/vehicles/34ABC123/records") {
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody("""{"km":85000,"items":[{"region":"uzay","title":"Test","price":100}]}""")
        }
        assertEquals(HttpStatusCode.BadRequest, badRegion.status)

        // Mevcut km 84_500 iken 50_000 ile kayıt açılırsa araç km'si ve kayıt km'si geriye sarılmamalı
        val lowKmRec = client.post("/api/vehicles/34ABC123/records") {
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody("""{"km":50000,"items":[{"region":"motor","title":"Motor yağı + 3 filtre","price":2450,"photos":["blob:http://localhost/123","/uploads/ok.png"]}]}""")
        }
        assertEquals(HttpStatusCode.Created, lowKmRec.status)
        val created = json.decodeFromString<ServiceRecord>(lowKmRec.bodyAsText())
        assertEquals(84_500, created.km)
        assertEquals(listOf("/uploads/ok.png"), created.items.first().photos)

        val vehRes = client.get("/api/vehicles/34ABC123") {
            header(HttpHeaders.Authorization, "Bearer $token")
        }
        val veh = json.decodeFromString<Vehicle>(vehRes.bodyAsText())
        assertEquals(84_500, veh.km)

        val remRes = client.get("/api/vehicles/34ABC123/reminders") {
            header(HttpHeaders.Authorization, "Bearer $token")
        }
        assertEquals(HttpStatusCode.OK, remRes.status)
        val reminders = json.decodeFromString<List<Reminder>>(remRes.bodyAsText())
        val oilReminder = reminders.first { it.id == "yag-filtre" }
        assertEquals(ReminderStatus.GUNCEL, oilReminder.status)
    }

    @Test
    fun `uploads reject svg and spoofed magic bytes without leaving files, accept valid png`() = withTestServer { uploadsDir ->
        val token = loginAs("servis@ustamotors.com", "servis123")

        val svgRes = client.submitFormWithBinaryData(
            url = "/api/uploads",
            formData = formData {
                append(
                    "file",
                    "<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>".toByteArray(),
                    Headers.build {
                        append(HttpHeaders.ContentType, "image/svg+xml")
                        append(HttpHeaders.ContentDisposition, "filename=\"evil.svg\"")
                    },
                )
            },
        ) {
            header(HttpHeaders.Authorization, "Bearer $token")
        }
        assertEquals(HttpStatusCode.BadRequest, svgRes.status)
        assertTrue(uploadsDir.listFiles().isNullOrEmpty())

        val spoofRes = client.submitFormWithBinaryData(
            url = "/api/uploads",
            formData = formData {
                append(
                    "file",
                    "<html><script>alert(1)</script></html>".toByteArray(),
                    Headers.build {
                        append(HttpHeaders.ContentType, "image/png")
                        append(HttpHeaders.ContentDisposition, "filename=\"fake.png\"")
                    },
                )
            },
        ) {
            header(HttpHeaders.Authorization, "Bearer $token")
        }
        assertEquals(HttpStatusCode.BadRequest, spoofRes.status)
        assertTrue(uploadsDir.listFiles().isNullOrEmpty())

        val validPng = byteArrayOf(
            0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
            0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
        )
        val okRes = client.submitFormWithBinaryData(
            url = "/api/uploads",
            formData = formData {
                append(
                    "file",
                    validPng,
                    Headers.build {
                        append(HttpHeaders.ContentType, "image/png")
                        append(HttpHeaders.ContentDisposition, "filename=\"photo.html\"")
                    },
                )
            },
        ) {
            header(HttpHeaders.Authorization, "Bearer $token")
        }
        assertEquals(HttpStatusCode.Created, okRes.status)
        assertEquals("nosniff", okRes.headers["X-Content-Type-Options"])
        val uploaded = json.decodeFromString<UploadResponse>(okRes.bodyAsText())
        assertEquals(1, uploaded.urls.size)
        assertTrue(uploaded.urls.first().endsWith(".png"))
        assertEquals(1, uploadsDir.listFiles()?.size)
    }

    @Test
    fun `suggestions CRUD works for workshop and forbids customer writes`() = withTestServer {
        val isletmeToken = loginAs("servis@ustamotors.com", "servis123")
        val musteriToken = loginAs("musteri@example.com", "musteri123")

        val forbiddenCreate = client.post("/api/vehicles/34ABC123/suggestions") {
            header(HttpHeaders.Authorization, "Bearer $musteriToken")
            contentType(ContentType.Application.Json)
            setBody("""{"region":"fren","title":"Balata seti (arka)","price":1650}""")
        }
        assertEquals(HttpStatusCode.Forbidden, forbiddenCreate.status)

        val createRes = client.post("/api/vehicles/34ABC123/suggestions") {
            header(HttpHeaders.Authorization, "Bearer $isletmeToken")
            contentType(ContentType.Application.Json)
            setBody("""{"region":"fren","title":"Balata seti (arka)","price":1650,"note":"%70 aşınma"}""")
        }
        assertEquals(HttpStatusCode.Created, createRes.status)
        val created = json.decodeFromString<Suggestion>(createRes.bodyAsText())
        assertEquals("Balata seti (arka)", created.title)

        val listRes = client.get("/api/vehicles/34ABC123/suggestions") {
            header(HttpHeaders.Authorization, "Bearer $musteriToken")
        }
        assertEquals(HttpStatusCode.OK, listRes.status)
        val list = json.decodeFromString<List<Suggestion>>(listRes.bodyAsText())
        assertTrue(list.any { it.id == created.id })

        val delForbidden = client.delete("/api/vehicles/34ABC123/suggestions/${created.id}") {
            header(HttpHeaders.Authorization, "Bearer $musteriToken")
        }
        assertEquals(HttpStatusCode.Forbidden, delForbidden.status)

        val delRes = client.delete("/api/vehicles/34ABC123/suggestions/${created.id}") {
            header(HttpHeaders.Authorization, "Bearer $isletmeToken")
        }
        assertEquals(HttpStatusCode.NoContent, delRes.status)
    }

    @Test
    fun `sqlite foreign keys pragma is enabled and Turkish search works`() = withTestServer {
        val token = loginAs("servis@ustamotors.com", "servis123")

        var fkEnabled = 0
        transaction {
            exec("PRAGMA foreign_keys", explicitStatementType = StatementType.SELECT) { rs ->
                if (rs.next()) fkEnabled = rs.getInt(1)
            }
        }
        assertEquals(1, fkEnabled)

        val byId = client.get("/api/customers/mst-001") {
            header(HttpHeaders.Authorization, "Bearer $token")
        }
        assertEquals(HttpStatusCode.OK, byId.status)

        val sahin = client.get("/api/customers?q=%C5%9Fahin") {
            header(HttpHeaders.Authorization, "Bearer $token")
        }
        assertEquals(HttpStatusCode.OK, sahin.status)
        val sahinList = json.decodeFromString<List<CustomerSummary>>(sahin.bodyAsText())
        assertTrue(sahinList.any { it.customerId == "MST-004" })

        val celik = client.get("/api/customers?q=%C3%A7elik") {
            header(HttpHeaders.Authorization, "Bearer $token")
        }
        assertEquals(HttpStatusCode.OK, celik.status)
        val celikList = json.decodeFromString<List<CustomerSummary>>(celik.bodyAsText())
        assertTrue(celikList.any { it.customerId == "MST-005" })
    }

    @Test
    fun `vehicle color and archetype updates validate and persist`() = withTestServer {
        val token = loginAs("servis@ustamotors.com", "servis123")

        val badName = client.patch("/api/vehicles/34ABC123") {
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody("""{"color":"red"}""")
        }
        assertEquals(HttpStatusCode.BadRequest, badName.status)

        val badHex = client.patch("/api/vehicles/34ABC123") {
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody("""{"color":"#xyz123"}""")
        }
        assertEquals(HttpStatusCode.BadRequest, badHex.status)

        val patchVan = client.patch("/api/vehicles/34ABC123") {
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody("""{"color":"#8F2531","bodyType":"panelvan"}""")
        }
        assertEquals(HttpStatusCode.OK, patchVan.status)
        val updated = json.decodeFromString<Vehicle>(patchVan.bodyAsText())
        assertEquals("#8f2531", updated.color)
        assertEquals(BodyType.PANELVAN, updated.bodyType)

        val fetched = client.get("/api/vehicles/34ABC123") {
            header(HttpHeaders.Authorization, "Bearer $token")
        }
        assertEquals(HttpStatusCode.OK, fetched.status)
        val fetchedVeh = json.decodeFromString<Vehicle>(fetched.bodyAsText())
        assertEquals("#8f2531", fetchedVeh.color)
        assertEquals(BodyType.PANELVAN, fetchedVeh.bodyType)

        val patchPickup = client.patch("/api/vehicles/34ABC123") {
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody("""{"bodyType":"pickup"}""")
        }
        assertEquals(HttpStatusCode.OK, patchPickup.status)
        assertEquals(BodyType.PICKUP, json.decodeFromString<Vehicle>(patchPickup.bodyAsText()).bodyType)
    }

    @Test
    fun `every protected route rejects missing and forged tokens and customers stay on their own vehicle`() = withTestServer {
        val paths = listOf(
            "/api/my/vehicles", "/api/customers", "/api/customers/MST-002", "/api/vehicles/06XYZ99",
            "/api/vehicles/06XYZ99/records", "/api/vehicles/06XYZ99/suggestions",
            "/api/vehicles/06XYZ99/reminders", "/api/vehicles/06XYZ99/panels",
        )
        val forged = com.auth0.jwt.JWT.create()
            .withIssuer(AuthConfig.ISSUER).withAudience(AuthConfig.AUDIENCE)
            .withClaim("email", "x@example.com").withClaim("role", "isletme")
            .sign(com.auth0.jwt.algorithms.Algorithm.HMAC256("baska-anahtar"))
        for (path in paths) {
            assertEquals(HttpStatusCode.Unauthorized, client.get(path).status, path)
            val res = client.get(path) { header(HttpHeaders.Authorization, "Bearer $forged") }
            assertEquals(HttpStatusCode.Unauthorized, res.status, path)
        }
        val customer = loginAs("musteri@example.com", "musteri123")
        for (path in paths.drop(1)) {
            val res = client.get(path) { header(HttpHeaders.Authorization, "Bearer $customer") }
            assertEquals(HttpStatusCode.Forbidden, res.status, path)
        }
    }

    @Test
    fun `login throttles repeated failures per account`() = withTestServer {
        suspend fun attempt(email: String, password: String) = client.post("/api/auth/login") {
            contentType(ContentType.Application.Json)
            setBody("""{"email":"$email","password":"$password"}""")
        }.status
        repeat(10) { assertEquals(HttpStatusCode.Unauthorized, attempt("servis@ustamotors.com", "yanlis")) }
        assertEquals(HttpStatusCode.TooManyRequests, attempt("servis@ustamotors.com", "servis123"))
        assertEquals(HttpStatusCode.OK, attempt("musteri@example.com", "musteri123"))
    }

    @Test
    fun `throttle window expires`() {
        var time = 0L
        val throttle = LoginThrottle(maxFailures = 2, windowMs = 100, now = { time })
        repeat(2) { throttle.recordFailure("a") }
        assertTrue(throttle.isBlocked("a"))
        time = 100
        assertFalse(throttle.isBlocked("a"))
    }

    @Test
    fun `bad bodies map to client errors without leaking internals`() = withTestServer {
        val plain = client.post("/api/auth/login") {
            contentType(ContentType.Text.Plain)
            setBody("merhaba")
        }
        assertEquals(HttpStatusCode.UnsupportedMediaType, plain.status)

        val malformed = client.post("/api/auth/login") {
            contentType(ContentType.Application.Json)
            setBody("""{"email":1""")
        }
        assertEquals(HttpStatusCode.BadRequest, malformed.status)
        assertFalse(malformed.bodyAsText().contains("com.automob"))

        val huge = client.post("/api/auth/login") {
            contentType(ContentType.Application.Json)
            setBody("""{"email":"${"a".repeat(1_100_000)}","password":"x"}""")
        }
        assertEquals(HttpStatusCode.PayloadTooLarge, huge.status)
    }

    @Test
    fun `saving a record resolves the matching suggestion and keeps notes`() = withTestServer {
        val token = loginAs("servis@ustamotors.com", "servis123")
        val res = client.post("/api/vehicles/34ABC123/records") {
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody("""{"km":85000,"items":[{"region":"amortisor","title":"Amortisör (arka çift)","price":3200,"note":" sızıntı ","photos":["http://localhost:8080/uploads/a-1.png","https://evil.example/x.png"]}]}""")
        }
        assertEquals(HttpStatusCode.Created, res.status)
        val sugs = client.get("/api/vehicles/34ABC123/suggestions") { header(HttpHeaders.Authorization, "Bearer $token") }
        assertTrue(json.decodeFromString<List<Suggestion>>(sugs.bodyAsText()).isEmpty())
        val recs = client.get("/api/vehicles/34ABC123/records") { header(HttpHeaders.Authorization, "Bearer $token") }
        val item = json.decodeFromString<List<ServiceRecord>>(recs.bodyAsText()).first().items.single()
        assertEquals("sızıntı", item.note)
        assertEquals(listOf("/uploads/a-1.png"), item.photos)
    }

    @Test
    fun `replacing a mount does not reset the shock absorber or exhaust reminder`() = withTestServer {
        val token = loginAs("servis@ustamotors.com", "servis123")
        client.post("/api/vehicles/06XYZ99/records") {
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody("""{"km":43000,"items":[{"region":"amortisor","title":"Amortisör takozu"},{"region":"egzoz","title":"Egzoz askı takozu"}]}""")
        }
        val res = client.get("/api/vehicles/06XYZ99/reminders") { header(HttpHeaders.Authorization, "Bearer $token") }
        val byId = json.decodeFromString<List<Reminder>>(res.bodyAsText()).associateBy { it.id }
        assertEquals(ReminderStatus.BILINMIYOR, byId.getValue("amortisor").status)
        assertEquals(ReminderStatus.BILINMIYOR, byId.getValue("egzoz-kontrol").status)
    }

    @Test
    fun `plate search matches the latin letter I`() = withTestServer {
        val token = loginAs("servis@ustamotors.com", "servis123")
        val res = client.get("/api/customers?q=ghi") { header(HttpHeaders.Authorization, "Bearer $token") }
        assertEquals(listOf("MST-004"), json.decodeFromString<List<CustomerSummary>>(res.bodyAsText()).map { it.customerId })
    }

    @Test
    fun `cors origins accept full urls and reject wildcards`() {
        assertEquals("app.example.com" to listOf("https"), parseCorsOrigin("https://app.example.com"))
        assertEquals("localhost:3000" to listOf("http"), parseCorsOrigin("http://localhost:3000/"))
        assertEquals("app.example.com" to listOf("https"), parseCorsOrigin("app.example.com"))
        assertFailsWith<IllegalArgumentException> { parseCorsOrigin("*") }
    }

    @Test
    fun `database created before customer ids is migrated without losing vehicles`() {
        val dir = Files.createTempDirectory("automob-legacy-").toFile()
        try {
            val db = File(dir, "legacy.db")
            java.sql.DriverManager.getConnection("jdbc:sqlite:${db.absolutePath}").use { c ->
                c.createStatement().use { st ->
                    st.executeUpdate(
                        "CREATE TABLE vehicles (plate VARCHAR(20) NOT NULL PRIMARY KEY, display_plate VARCHAR(20) NOT NULL, " +
                            "model VARCHAR(80) NOT NULL, \"year\" INT NOT NULL, vin VARCHAR(40) NOT NULL, body_type VARCHAR(20) NOT NULL, " +
                            "km INT NOT NULL, owner VARCHAR(80) NOT NULL, phone VARCHAR(40) NOT NULL)",
                    )
                    for (p in listOf("34AAA01", "34AAA02")) {
                        st.executeUpdate("INSERT INTO vehicles VALUES ('$p','$p','M',2020,'V','sedan',1000,'O','T')")
                    }
                }
            }
            DatabaseFactory.init(db.absolutePath)
            assertEquals(listOf("MST-001", "MST-002"), Repository.allVehicles().map { it.customerId })
            DatabaseFactory.init(db.absolutePath) // ikinci açılış da sorunsuz olmalı
            assertEquals(2, Repository.allVehicles().size)
        } finally {
            dir.deleteRecursively()
        }
    }
}
