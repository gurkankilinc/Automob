package com.automob

import org.jetbrains.exposed.sql.SortOrder
import org.jetbrains.exposed.sql.SqlExpressionBuilder.less
import org.jetbrains.exposed.sql.and
import org.jetbrains.exposed.sql.deleteAll
import org.jetbrains.exposed.sql.deleteWhere
import org.jetbrains.exposed.sql.insert
import org.jetbrains.exposed.sql.select
import org.jetbrains.exposed.sql.selectAll
import org.jetbrains.exposed.sql.transactions.transaction
import org.jetbrains.exposed.sql.update
import org.slf4j.LoggerFactory
import java.io.File
import java.lang.management.ManagementFactory
import java.time.Instant
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong

/**
 * Sorun kayıtları: çökme, donma, kasma ve hatalar.
 *
 * Her olay önce günlük dosyasına yazılır (veritabanı bozuk olsa da iz kalır), sonra Ayarlar'daki
 * "Sorun kayıtları" listesinde görünsün diye veritabanına. Aynı olay tekrarlanırsa sayacı artar.
 */
object Incidents {
    private const val MAX_ROWS = 500
    private val log = LoggerFactory.getLogger("automob.olay")

    /** Kayıt, olayı yaşayan isteği bekletmesin; kuyruk dolarsa olay yalnızca dosyada kalır. */
    private val writer = ThreadPoolExecutor(
        1, 1, 0, TimeUnit.SECONDS, ArrayBlockingQueue(200),
        { r -> Thread(r, "olay-yazici").apply { isDaemon = true } },
        ThreadPoolExecutor.DiscardPolicy(),
    )

    fun report(kind: IncidentKind, message: String, detail: String? = null, page: String? = null) {
        val incident = ClientIncident(kind, message, detail, page)
        writeLog("sunucu", incident, null)
        writer.execute { runCatching { save("sunucu", incident, null) }.onFailure { log.warn("Olay veritabanına yazılamadı: {}", it.message) } }
    }

    fun fromClient(incident: ClientIncident, user: String) {
        val clean = incident.copy(
            message = oneLine(incident.message).take(300).ifEmpty { "(mesaj yok)" },
            detail = incident.detail?.take(4_000),
            page = incident.page?.let(::oneLine)?.take(80),
            count = incident.count.coerceIn(1, 100_000),
        )
        writeLog("tarayici", clean, user)
        save("tarayici", clean, user)
    }

    /** Dışarıdan gelen metin günlükte sahte satır oluşturamasın. */
    private fun oneLine(s: String) = s.replace(Regex("[\\p{Cntrl}\\s]+"), " ").trim()

    private fun writeLog(source: String, i: ClientIncident, user: String?) {
        val detail = i.detail?.lineSequence()?.joinToString("") { "\n    | " + oneLine(it) }.orEmpty()
        log.warn("[{}] {} x{} {}{}{}{}", i.kind.name, source, i.count, oneLine(i.message), i.page?.let { " @$it" }.orEmpty(), user?.let { " ($it)" }.orEmpty(), detail)
    }

    private fun save(source: String, i: ClientIncident, user: String?) = transaction(DatabaseFactory.writer) {
        val now = Instant.now().toString()
        val text = i.message.take(300)
        val same = IncidentLog
            .select {
                (IncidentLog.origin eq source) and (IncidentLog.kind eq i.kind.name) and
                    (IncidentLog.message eq text) and (IncidentLog.userEmail eq user)
            }
            .firstOrNull()
        if (same != null) {
            IncidentLog.update({ IncidentLog.id eq same[IncidentLog.id] }) {
                it[lastAt] = now
                it[count] = (same[count].toLong() + i.count).coerceAtMost(1_000_000).toInt()
                it[detail] = i.detail ?: same[detail]
                it[page] = i.page ?: same[page]
            }
        } else {
            val id = IncidentLog.insert {
                it[IncidentLog.origin] = source
                it[kind] = i.kind.name
                it[message] = text
                it[detail] = i.detail
                it[page] = i.page
                it[userEmail] = user
                it[count] = i.count
                it[firstAt] = now
                it[lastAt] = now
            } get IncidentLog.id
            IncidentLog.deleteWhere { IncidentLog.id less (id - MAX_ROWS + 1) }
        }
        Unit
    }

    fun list(limit: Int): List<Incident> = transaction {
        IncidentLog.selectAll().orderBy(IncidentLog.lastAt, SortOrder.DESC).limit(limit).map {
            Incident(
                id = it[IncidentLog.id],
                source = it[IncidentLog.origin],
                kind = IncidentKind.values().firstOrNull { k -> k.name == it[IncidentLog.kind] } ?: IncidentKind.HATA,
                message = it[IncidentLog.message],
                detail = it[IncidentLog.detail],
                page = it[IncidentLog.page],
                user = it[IncidentLog.userEmail],
                count = it[IncidentLog.count],
                firstAt = it[IncidentLog.firstAt],
                lastAt = it[IncidentLog.lastAt],
            )
        }
    }

    fun clear() {
        transaction(DatabaseFactory.writer) { IncidentLog.deleteAll() }
    }
}

/** Şu an işlenen istekler; gözcü takılanları buradan bulur. */
class ActiveCalls(private val now: () -> Long = System::currentTimeMillis) {
    class Entry(val name: String, val startedAt: Long, val thread: Thread, val limitMs: Long) {
        @Volatile var reported = false
    }

    private val calls = ConcurrentHashMap<Long, Entry>()
    private val ids = AtomicLong()

    fun begin(name: String, limitMs: Long): Long = ids.incrementAndGet().also {
        calls[it] = Entry(name, now(), Thread.currentThread(), limitMs)
    }

    /** İsteği düşürür ve süresini döner. */
    fun end(id: Long): Long = calls.remove(id)?.let { now() - it.startedAt } ?: 0

    /** Sınırını aşmış ve henüz bildirilmemiş istekler (her biri bir kez döner). */
    fun takeStuck(): List<Pair<Entry, Long>> = calls.values
        .filter { !it.reported && now() - it.startedAt >= it.limitMs }
        .onEach { it.reported = true }
        .map { it to now() - it.startedAt }
}

/**
 * Sunucu gözcüsü. Kendi iş parçacığında koşar; şunları kaydeder:
 * takılan istek (donma), sürecin duraklaması (kasma), kilitlenme, belleğin dolması.
 */
class Watchdog(private val calls: ActiveCalls, private val marker: CrashMarker? = null) {
    private val log = LoggerFactory.getLogger(Watchdog::class.java)
    private val threads = ManagementFactory.getThreadMXBean()
    private var deadlockReported = false
    private var memoryReported = false

    @Volatile private var running = true

    private val worker = Thread({
        var last = System.nanoTime()
        while (running) {
            try {
                Thread.sleep(TICK_MS)
            } catch (_: InterruptedException) {
                break
            }
            val t = System.nanoTime()
            val pause = TimeUnit.NANOSECONDS.toMillis(t - last) - TICK_MS
            last = t
            runCatching { check(pause) }.onFailure { log.warn("Gözcü denetimi başarısız", it) }
        }
    }, "gozcu").apply { isDaemon = true }

    fun start() = worker.start()

    fun stop() {
        running = false
        worker.interrupt()
    }

    internal fun check(pauseMs: Long) {
        marker?.beat()
        // Bilgisayar uykudan döndüyse de duraklama görünür; uzun olanlar uyku sayılır
        if (pauseMs in PAUSE_MS until SLEEP_MS) {
            Incidents.report(IncidentKind.KASMA, "Sunucu süreci duraklıyor", "Son duraklama: $pauseMs ms (çöp toplama ya da yoğun işlemci)")
        }
        for ((call, ms) in calls.takeStuck()) {
            val stack = call.thread.stackTrace.take(25).joinToString("\n") { "at $it" }
            Incidents.report(IncidentKind.DONMA, "İstek takıldı: ${call.name}", "$ms ms'dir yanıt yok\n$stack")
        }
        val dead = threads.findDeadlockedThreads()
        if (dead != null && !deadlockReported) {
            deadlockReported = true
            val detail = threads.getThreadInfo(dead, 20).filterNotNull().joinToString("\n")
            Incidents.report(IncidentKind.DONMA, "İş parçacıkları birbirini kilitledi", detail.take(4_000))
        }
        val rt = Runtime.getRuntime()
        val used = (rt.totalMemory() - rt.freeMemory()).toDouble() / rt.maxMemory()
        if (used > 0.92 && !memoryReported) {
            memoryReported = true
            Incidents.report(IncidentKind.KASMA, "Sunucu belleği dolmak üzere", "Kullanım: %${(used * 100).toInt()}, üst sınır: ${rt.maxMemory() / 1_048_576} MB")
        } else if (used < 0.75) {
            memoryReported = false
        }
    }

    private companion object {
        const val TICK_MS = 1_000L
        const val PAUSE_MS = 1_500L
        const val SLEEP_MS = 60_000L
    }
}

/**
 * Düzgün kapanışta silinen işaret dosyası. Açılışta duruyorsa önceki çalışma çökmüş,
 * öldürülmüş ya da elektrik kesilmiştir; içindeki son zaman çökme anını gösterir.
 */
class CrashMarker(private val file: File) {
    private var lastBeat = 0L

    /** Önceki çalışma yarım kaldıysa son görüldüğü zamanı döner. */
    fun open(): String? {
        val previous = if (file.exists()) runCatching { file.readText().trim() }.getOrDefault("bilinmiyor") else null
        file.absoluteFile.parentFile?.mkdirs()
        beat(force = true)
        return previous
    }

    fun beat(force: Boolean = false) {
        val t = System.currentTimeMillis()
        if (!force && t - lastBeat < 5_000) return
        lastBeat = t
        runCatching { file.writeText(Instant.now().toString()) }
    }

    fun close() {
        file.delete()
    }
}
