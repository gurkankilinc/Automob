package com.automob

import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.server.engine.*
import io.ktor.server.netty.*
import io.ktor.server.testing.*
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import org.jetbrains.exposed.sql.transactions.transaction
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.nio.file.Files
import java.sql.DriverManager
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.test.*

/** Çökme, donma ve yarış durumları: bozuk satır, kilitli veritabanı, eşzamanlı yazma, geçersiz oturum. */
class ReliabilityTest {

    private val json = Json { ignoreUnknownKeys = true }

    private fun withTestServer(block: suspend ApplicationTestBuilder.(dir: File) -> Unit) {
        val dir = Files.createTempDirectory("automob-rel-").toFile()
        try {
            testApplication {
                application { configureApp(File(dir, "test.db").absolutePath, File(dir, "uploads")) }
                block(dir)
            }
        } finally {
            dir.deleteRecursively()
        }
    }

    private suspend fun ApplicationTestBuilder.login(email: String = "servis@ustamotors.com", password: String = "servis123"): String {
        val res = client.post("/api/auth/login") {
            contentType(ContentType.Application.Json)
            setBody("""{"email":"$email","password":"$password"}""")
        }
        assertEquals(HttpStatusCode.OK, res.status)
        return json.decodeFromString<LoginResponse>(res.bodyAsText()).token
    }

    private suspend fun ApplicationTestBuilder.send(method: HttpMethod, path: String, token: String, body: String? = null) =
        client.request(path) {
            this.method = method
            header(HttpHeaders.Authorization, "Bearer $token")
            if (body != null) {
                contentType(ContentType.Application.Json)
                setBody(body)
            }
        }

    private fun sql(statement: String) = transaction { exec(statement) }

    @Test
    fun `one corrupt row does not take the whole vehicle file down`() = withTestServer {
        val token = login()
        sql("UPDATE record_items SET photos_json = '{bozuk' WHERE title LIKE 'Fren diski%'")
        val records = send(HttpMethod.Get, "/api/vehicles/34ABC123/records", token)
        assertEquals(HttpStatusCode.OK, records.status)
        assertEquals(2, json.decodeFromString<List<ServiceRecord>>(records.bodyAsText()).size)

        sql("UPDATE service_records SET date_iso = '12.03.2026' WHERE km = 71000")
        assertEquals(HttpStatusCode.OK, send(HttpMethod.Get, "/api/vehicles/34ABC123/reminders", token).status)
    }

    @Test
    fun `a malformed password hash is a failed login, not a server error`() = withTestServer {
        login()
        sql("UPDATE users SET password_hash = 'x' WHERE role = 'isletme'")
        val res = client.post("/api/auth/login") {
            contentType(ContentType.Application.Json)
            setBody("""{"email":"servis@ustamotors.com","password":"servis123"}""")
        }
        assertEquals(HttpStatusCode.Unauthorized, res.status)
    }

    @Test
    fun `a token stops working when its account is removed or demoted`() = withTestServer {
        val token = login()
        sql("UPDATE users SET role = 'musteri' WHERE email = 'servis@ustamotors.com'")
        assertNotEquals(HttpStatusCode.OK, send(HttpMethod.Get, "/api/customers", token).status)
        sql("DELETE FROM users WHERE email = 'servis@ustamotors.com'")
        assertEquals(HttpStatusCode.Unauthorized, send(HttpMethod.Get, "/api/auth/me", token).status)
    }

    @Test
    fun `parallel writes all succeed`() = withTestServer {
        val token = login()
        val statuses = coroutineScope {
            (1..60).map { i ->
                async {
                    if (i % 2 == 0) {
                        send(HttpMethod.Post, "/api/vehicles/34ABC123/suggestions", token, """{"region":"motor","title":"Kalem $i","price":10}""")
                    } else {
                        send(HttpMethod.Post, "/api/vehicles/34ABC123/records", token, """{"km":${85_000 + i},"items":[{"region":"motor","title":"İş $i","price":10}]}""")
                    }.status
                }
            }.awaitAll()
        }
        assertEquals(mapOf(HttpStatusCode.Created to 60), statuses.groupingBy { it }.eachCount())
    }

    @Test
    fun `resending a record or suggestion does not create a duplicate`() = withTestServer {
        val token = login()
        val body = """{"km":85000,"requestId":"abcd-1234-efgh","items":[{"region":"klima","title":"Kabin filtresi değişimi","price":350}]}"""
        val ids = coroutineScope {
            (1..5).map { async { send(HttpMethod.Post, "/api/vehicles/34ABC123/records", token, body) } }.awaitAll()
        }.map { json.decodeFromString<ServiceRecord>(it.bodyAsText()).id }
        assertEquals(1, ids.toSet().size)
        assertEquals(3, json.decodeFromString<List<ServiceRecord>>(send(HttpMethod.Get, "/api/vehicles/34ABC123/records", token).bodyAsText()).size)

        send(HttpMethod.Post, "/api/vehicles/34ABC123/suggestions", token, """{"region":"amortisor","title":"Amortisör (arka çift)","price":3500}""")
        val list = json.decodeFromString<List<Suggestion>>(send(HttpMethod.Get, "/api/vehicles/34ABC123/suggestions", token).bodyAsText())
        assertEquals(listOf(3500), list.map { it.price })
    }

    @Test
    fun `workshop settings persist, validate and drive reminders`() = withTestServer {
        val token = login()
        val customer = login("musteri@example.com", "musteri123")
        val good = """{"name":" Yeni Servis ","tagline":"","phone":"0212","reminderKm":5000,"reminderDays":10,"intervals":{"yag-filtre":{"km":15000,"months":null}}}"""
        assertEquals(HttpStatusCode.Forbidden, send(HttpMethod.Put, "/api/service", customer, good).status)
        for (bad in listOf(
            good.replace(" Yeni Servis ", " "), good.replace("5000", "-1"),
            good.replace("yag-filtre", "uzay"), good.replace("15000", "null"), good.replace("15000", "1"),
        )) assertEquals(HttpStatusCode.BadRequest, send(HttpMethod.Put, "/api/service", token, bad).status, bad)
        assertEquals(HttpStatusCode.OK, send(HttpMethod.Put, "/api/service", token, good).status)

        val saved = json.decodeFromString<ServiceInfo>(client.get("/api/service").bodyAsText())
        assertEquals("Yeni Servis", saved.name)
        // Son yağ 71.000 km + 15.000 = 86.000; araç 84.500 km → 1.500 km kaldı, 5.000 eşiğinin içinde
        val oil = json.decodeFromString<List<Reminder>>(send(HttpMethod.Get, "/api/vehicles/34ABC123/reminders", token).bodyAsText()).first { it.id == "yag-filtre" }
        assertEquals(1_500, oil.remainingKm)
        assertEquals(ReminderStatus.YAKLASIYOR, oil.status)

        sql("UPDATE app_settings SET value = '{bozuk'")
        assertEquals("USTA MOTORS", json.decodeFromString<ServiceInfo>(client.get("/api/service").bodyAsText()).name)
    }

    @Test
    fun `changing the password closes other sessions`() = withTestServer {
        val old = login()
        suspend fun change(current: String, next: String, token: String = old) =
            send(HttpMethod.Post, "/api/auth/password", token, """{"current":"$current","next":"$next"}""")
        assertEquals(HttpStatusCode.BadRequest, change("yanlis", "yeniSifre1").status)
        assertEquals(HttpStatusCode.BadRequest, change("servis123", "kisa").status)
        assertEquals(HttpStatusCode.BadRequest, change("servis123", "ş".repeat(40)).status)
        val res = change("servis123", "yeniSifre1")
        assertEquals(HttpStatusCode.OK, res.status)
        val fresh = json.decodeFromString<LoginResponse>(res.bodyAsText()).token
        assertEquals(HttpStatusCode.Unauthorized, send(HttpMethod.Get, "/api/auth/me", old).status)
        assertEquals(HttpStatusCode.OK, send(HttpMethod.Get, "/api/auth/me", fresh).status)
        login(password = "yeniSifre1")

        val renamed = send(HttpMethod.Patch, "/api/auth/me", fresh, """{"name":"Yeni Ad"}""")
        assertEquals("Yeni Ad", json.decodeFromString<MeResponse>(renamed.bodyAsText()).name)
        assertEquals(HttpStatusCode.BadRequest, send(HttpMethod.Patch, "/api/auth/me", fresh, """{"name":"  "}""").status)
    }

    @Test
    fun `incidents are merged, sanitized and readable only by the workshop`() = withTestServer {
        val token = login()
        val customer = login("musteri@example.com", "musteri123")
        val body = """[{"kind":"kasma","message":"3B yavaş\nsahte satır","detail":"8 fps","page":"#servis","count":2}]"""
        repeat(2) { assertEquals(HttpStatusCode.NoContent, send(HttpMethod.Post, "/api/logs", customer, body).status) }
        assertEquals(HttpStatusCode.Forbidden, send(HttpMethod.Get, "/api/logs", customer).status)
        assertEquals(HttpStatusCode.Unauthorized, client.post("/api/logs").status)

        val one = json.decodeFromString<List<Incident>>(send(HttpMethod.Get, "/api/logs", token).bodyAsText()).single { it.source == "tarayici" }
        assertEquals("3B yavaş sahte satır", one.message)
        assertEquals(4, one.count)
        assertEquals("musteri@example.com", one.user)

        assertEquals(HttpStatusCode.NoContent, send(HttpMethod.Delete, "/api/logs", token).status)
        assertEquals("[]", send(HttpMethod.Get, "/api/logs", token).bodyAsText().filterNot(Char::isWhitespace))
        val statuses = (1..40).map { send(HttpMethod.Post, "/api/logs", customer, "[]").status }
        assertTrue(HttpStatusCode.TooManyRequests in statuses)
    }

    @Test
    fun `unexpected errors carry a request id and land in the incident list`() = withTestServer {
        val token = login()
        sql("DROP TABLE body_panels")
        val res = send(HttpMethod.Get, "/api/vehicles/34ABC123/panels", token)
        assertEquals(HttpStatusCode.InternalServerError, res.status)
        val error = json.decodeFromString<ApiError>(res.bodyAsText())
        assertEquals(res.headers["X-Request-Id"], error.requestId)
        assertFalse(error.error.contains("body_panels"))
        val found = (1..50).any {
            Thread.sleep(40)
            Incidents.list(10).any { it.kind == IncidentKind.HATA && it.page == error.requestId && it.detail!!.contains("body_panels") }
        }
        assertTrue(found)
    }

    @Test
    fun `stuck requests are reported once and a leftover marker means a crash`() {
        var now = 0L
        val calls = ActiveCalls { now }
        val slow = calls.begin("GET /yavas", 10_000)
        calls.begin("POST /yukleme", 120_000)
        now = 9_999
        assertTrue(calls.takeStuck().isEmpty())
        now = 10_000
        assertEquals(listOf("GET /yavas"), calls.takeStuck().map { it.first.name })
        assertTrue(calls.takeStuck().isEmpty())
        assertEquals(10_000, calls.end(slow))

        val file = File(Files.createTempDirectory("automob-mark-").toFile(), "logs/calisiyor")
        assertNull(CrashMarker(file).open())
        assertNotNull(CrashMarker(file).open())
        CrashMarker(file).close()
        assertNull(CrashMarker(file).open())
        file.parentFile.parentFile.deleteRecursively()
    }

    /** Gerçek Netty sunucusunda: veritabanı kilitliyken bekleyen istekler, veritabanı istemeyen uçları dondurmamalı. */
    @Test
    fun `a locked database does not freeze the rest of the server`() {
        val dir = Files.createTempDirectory("automob-freeze-").toFile()
        val db = File(dir, "test.db")
        val server = embeddedServer(Netty, port = 0, host = "127.0.0.1") { configureApp(db.absolutePath, File(dir, "uploads")) }.start()
        val pool = Executors.newFixedThreadPool(64)
        try {
            val base = "http://127.0.0.1:${runBlocking { server.resolvedConnectors().first().port }}"
            fun call(method: String, path: String, token: String?, body: String?): Pair<Int, String> {
                val c = URL(base + path).openConnection() as HttpURLConnection
                c.requestMethod = method
                c.readTimeout = 30_000
                token?.let { c.setRequestProperty("Authorization", "Bearer $it") }
                if (body != null) {
                    c.setRequestProperty("Content-Type", "application/json")
                    c.doOutput = true
                    c.outputStream.use { it.write(body.toByteArray()) }
                }
                val code = c.responseCode
                return code to ((if (code < 400) c.inputStream else c.errorStream)?.readBytes()?.decodeToString() ?: "")
            }
            val token = json.decodeFromString<LoginResponse>(
                call("POST", "/api/auth/login", null, """{"email":"servis@ustamotors.com","password":"servis123"}""").second,
            ).token
            DriverManager.getConnection("jdbc:sqlite:${db.absolutePath}").use { lock ->
                lock.createStatement().execute("BEGIN IMMEDIATE")
                repeat(48) { i ->
                    pool.submit { call("POST", "/api/vehicles/34ABC123/suggestions", token, """{"region":"motor","title":"K$i","price":1}""") }
                }
                Thread.sleep(700)
                val t0 = System.nanoTime()
                assertEquals(200, call("GET", "/api/catalog", null, null).first)
                val ms = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - t0)
                lock.createStatement().execute("ROLLBACK")
                assertTrue(ms < 1_000, "katalog $ms ms bekledi")
            }
        } finally {
            pool.shutdown()
            pool.awaitTermination(40, TimeUnit.SECONDS)
            server.stop(100, 1_000)
            dir.deleteRecursively()
        }
    }
}
