package com.automob

import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import org.jetbrains.exposed.sql.ResultRow
import org.jetbrains.exposed.sql.SortOrder
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.and
import org.jetbrains.exposed.sql.deleteWhere
import org.jetbrains.exposed.sql.insert
import org.jetbrains.exposed.sql.replace
import org.jetbrains.exposed.sql.select
import org.jetbrains.exposed.sql.selectAll
import org.jetbrains.exposed.sql.transactions.transaction
import org.jetbrains.exposed.sql.update
import org.slf4j.LoggerFactory
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import java.util.Locale

/** Giriş doğrulaması için dahili kullanıcı kaydı — API'ye asla doğrudan serileştirilmez. */
data class UserRecord(
    val email: String,
    val passwordHash: String,
    val role: UserRole,
    val displayName: String,
    val tokenVersion: Int,
)

/**
 * Veri erişim katmanı — SQLite (Exposed) üzerinden kalıcı depolama.
 * Katalog statik/konfig niteliğinde olduğu için burada sabit değer olarak tutulur.
 */
object Repository {

    private val log = LoggerFactory.getLogger(Repository::class.java)

    /** Kayıt tarihi ve "gecikti" hesabı, sunucu hangi saat diliminde koşarsa koşsun Türkiye gününe göredir. */
    private val ZONE: ZoneId = ZoneId.of("Europe/Istanbul")

    private const val SERVICE_KEY = "service"
    private val DEFAULT_SERVICE = ServiceInfo("USTA MOTORS", "Oto Servis & Bakım", "0212 000 00 00")
    private val settingsJson = Json { ignoreUnknownKeys = true }

    /** Servis bilgisi ve bakım ayarları; hiç kaydedilmediyse varsayılan. */
    fun service(): ServiceInfo {
        val raw = transaction {
            AppSettings.select { AppSettings.key eq SERVICE_KEY }.firstOrNull()?.get(AppSettings.value)
        } ?: return DEFAULT_SERVICE
        return runCatching { settingsJson.decodeFromString<ServiceInfo>(raw) }.getOrElse {
            log.warn("Servis ayarı okunamadı, varsayılan kullanılıyor: {}", it.message)
            DEFAULT_SERVICE
        }
    }

    fun saveService(s: ServiceInfo): ServiceInfo = transaction(DatabaseFactory.writer) {
        AppSettings.replace {
            it[key] = SERVICE_KEY
            it[value] = settingsJson.encodeToString(s)
        }
        s
    }

    /** Veritabanı okunamıyorsa hata fırlatır. */
    fun ping() {
        transaction { Users.selectAll().limit(1).count() }
    }

    fun updateDisplayName(email: String, name: String) {
        transaction(DatabaseFactory.writer) { Users.update({ Users.email eq email }) { it[displayName] = name } }
    }

    /** Şifreyi yazar ve eski oturumları geçersiz kılar; yeni oturum sürümünü döner. */
    fun updatePassword(user: UserRecord, hash: String): Int = transaction(DatabaseFactory.writer) {
        val next = user.tokenVersion + 1
        Users.update({ Users.email eq user.email }) {
            it[passwordHash] = hash
            it[tokenVersion] = next
        }
        next
    }

    val catalog = Catalog(
        regions = mapOf(
            "motor" to listOf(
                CatalogItem("Motor yağı + 3 filtre", 2450, "paket"),
                CatalogItem("Triger seti + devirdaim", 4900, "paket"),
                CatalogItem("Buji seti (4)", 900, "parca"),
                CatalogItem("V kayışı", 650, "parca"),
                CatalogItem("Motor takozu", 1250, "parca"),
                CatalogItem("Enjektör temizliği", 800, "iscilik"),
                CatalogItem("Antifriz / soğutma sıvısı değişimi", 950, "paket"),
            ),
            "fren" to listOf(
                CatalogItem("Balata seti (ön)", 1870, "parca"),
                CatalogItem("Balata seti (arka)", 1650, "parca"),
                CatalogItem("Fren diski (ön çift)", 2600, "parca"),
                CatalogItem("Fren diski (arka çift)", 2400, "parca"),
                CatalogItem("Fren hidroliği", 480, "iscilik"),
                CatalogItem("ABS sensörü", 1100, "parca"),
            ),
            "amortisor" to listOf(
                CatalogItem("Amortisör (arka çift)", 3200, "parca"),
                CatalogItem("Amortisör (ön çift)", 3400, "parca"),
                CatalogItem("Amortisör takozu", 550, "parca"),
                CatalogItem("Salıncak (alt çift)", 2100, "parca"),
                CatalogItem("Rotil + z-rot", 1300, "parca"),
                CatalogItem("Rot balans ayarı", 700, "iscilik"),
            ),
            "lastik" to listOf(
                CatalogItem("4 lastik değişimi", 6800, "paket"),
                CatalogItem("2 lastik değişimi (ön)", 3600, "parca"),
                CatalogItem("2 lastik değişimi (arka)", 3400, "parca"),
                CatalogItem("Lastik rotasyonu", 350, "iscilik"),
                CatalogItem("Lastik tamiri (yama)", 250, "iscilik"),
                CatalogItem("Jant düzeltme / balans", 500, "iscilik"),
            ),
            "elektrik" to listOf(
                CatalogItem("Akü değişimi", 2800, "parca"),
                CatalogItem("Akü kontrolü (yük testi)", 150, "iscilik"),
                CatalogItem("Alternatör tamiri / değişimi", 3200, "parca"),
                CatalogItem("Marş motoru değişimi", 2600, "parca"),
                CatalogItem("Sigorta / kablo demeti onarımı", 400, "iscilik"),
            ),
            "egzoz" to listOf(
                CatalogItem("Susturucu değişimi", 3100, "parca"),
                CatalogItem("Egzoz manifoldu contası", 650, "parca"),
                CatalogItem("Egzoz askı takozu", 220, "parca"),
                CatalogItem("Katalitik konvertör değişimi", 7800, "parca"),
                CatalogItem("Egzoz kaynak / onarım", 900, "iscilik"),
            ),
            "klima" to listOf(
                CatalogItem("Klima gazı dolumu (freon)", 1200, "iscilik"),
                CatalogItem("Klima kompresörü değişimi", 5200, "parca"),
                CatalogItem("Klima kondenseri değişimi", 2400, "parca"),
                CatalogItem("Kabin filtresi değişimi", 350, "parca"),
                CatalogItem("Klima bakımı (dezenfeksiyon)", 600, "iscilik"),
            ),
        ),
        regionLabels = mapOf(
            "motor" to "Motor bölgesi",
            "fren" to "Ön fren",
            "amortisor" to "Amortisör / süspansiyon",
            "lastik" to "Lastik / Jant",
            "elektrik" to "Elektrik / Akü",
            "egzoz" to "Egzoz",
            "klima" to "Klima",
        ),
    )

    private val TR_LOCALE: Locale = Locale.forLanguageTag("tr-TR")

    private fun norm(plate: String) = plate.uppercase(Locale.ROOT).replace(" ", "")

    private val UPLOAD_URL = Regex("^(?:https?://[^/]+)?(/uploads/[A-Za-z0-9_-]+\\.(?:jpg|png|webp))$", RegexOption.IGNORE_CASE)

    /**
     * Yalnızca bu sunucuya yüklenmiş dosyaları kabul eder ve kökensiz yol (`/uploads/ad.png`) saklar:
     * API adresi değişince eski fotoğraflar kırılmaz, dış adres de müşteriye taşınamaz.
     */
    fun sanitizePhotoUrls(photos: List<String>?): List<String>? =
        photos?.mapNotNull { UPLOAD_URL.find(it.trim())?.groupValues?.get(1) }
            ?.takeIf { it.isNotEmpty() }

    /**
     * Veritabanındaki kasa tipi anahtarı → enum. Anahtar, enum adının küçük harfi
     * (JSON'daki @SerialName ile aynı); yeni kasa tipi yalnızca enum'a eklenir.
     * Bilinmeyen değer sedan sayılır.
     */
    private fun parseBodyType(raw: String): BodyType =
        runCatching { BodyType.valueOf(raw.uppercase(Locale.ROOT)) }.getOrDefault(BodyType.SEDAN)

    /** Enum → veritabanı anahtarı. */
    private fun bodyTypeKey(type: BodyType): String = type.name.lowercase(Locale.ROOT)

    private fun rowToVehicle(row: ResultRow) = Vehicle(
        plate = row[Vehicles.displayPlate],
        model = row[Vehicles.model],
        year = row[Vehicles.year],
        vin = row[Vehicles.vin],
        bodyType = parseBodyType(row[Vehicles.bodyType]),
        color = row[Vehicles.color],
        km = row[Vehicles.km],
        owner = row[Vehicles.owner],
        phone = row[Vehicles.phone],
        customerId = row[Vehicles.customerId],
    )

    fun vehicle(plate: String): Vehicle? = transaction {
        Vehicles.select { Vehicles.plate eq norm(plate) }.map(::rowToVehicle).firstOrNull()
    }

    fun vehicleByCustomerId(customerId: String): Vehicle? = transaction {
        Vehicles.select { Vehicles.customerId eq customerId.trim().uppercase(Locale.ROOT) }.map(::rowToVehicle).firstOrNull()
    }

    fun vehiclesByOwnerEmail(email: String): List<Vehicle> = transaction {
        val target = email.trim()
        Vehicles.selectAll()
            .orderBy(Vehicles.customerId, SortOrder.ASC)
            .filter { it[Vehicles.ownerEmail]?.equals(target, ignoreCase = true) == true }
            .map(::rowToVehicle)
    }

    fun allVehicles(): List<Vehicle> = transaction {
        Vehicles.selectAll()
            .orderBy(Vehicles.customerId, SortOrder.ASC)
            .map(::rowToVehicle)
    }

    /**
     * Müşteri arama listesi — müşteri ID, isim veya plakada geçen alt dizeyle eşleşir
     * (Türkçe büyük/küçük harf duyarsız). Sorgu boşsa tüm müşteriler müşteri ID sırasıyla döner.
     */
    fun customers(query: String?): List<CustomerSummary> = transaction {
        val q = query?.trim()?.lowercase(TR_LOCALE)
        // Plaka ve müşteri kodu Türkçe değil: tr-TR'de "GHI" → "ghı" olur ve "ghi" ile eşleşmez
        val codeQ = query?.trim()?.lowercase(Locale.ROOT)?.replace(" ", "").orEmpty()
        Vehicles.selectAll()
            .orderBy(Vehicles.customerId, SortOrder.ASC)
            .map {
                CustomerSummary(
                    customerId = it[Vehicles.customerId], owner = it[Vehicles.owner], phone = it[Vehicles.phone],
                    plate = it[Vehicles.displayPlate], model = it[Vehicles.model], km = it[Vehicles.km],
                )
            }
            .filter {
                q.isNullOrEmpty() ||
                    it.customerId.lowercase(Locale.ROOT).contains(codeQ) ||
                    it.owner.lowercase(TR_LOCALE).contains(q) ||
                    it.plate.lowercase(Locale.ROOT).replace(" ", "").contains(codeQ)
            }
    }

    /** Aracın sahibi müşteri e-postası — yetkilendirme kontrolünde kullanılır, API'ye dönmez. */
    fun ownerEmail(plate: String): String? = transaction {
        Vehicles.select { Vehicles.plate eq norm(plate) }.map { it[Vehicles.ownerEmail] }.firstOrNull()
    }

    fun findUserByEmail(email: String): UserRecord? = transaction {
        Users.select { Users.email eq email.trim().lowercase(Locale.ROOT) }
            .mapNotNull {
                val role = AuthConfig.parseUserRole(it[Users.role]) ?: return@mapNotNull null
                UserRecord(
                    email = it[Users.email],
                    passwordHash = it[Users.passwordHash],
                    role = role,
                    displayName = it[Users.displayName],
                    tokenVersion = it[Users.tokenVersion],
                )
            }.firstOrNull()
    }

    /** Tek bozuk satır bütün servis geçmişini açılmaz yapmasın: o kalem fotoğrafsız gösterilir. */
    private fun parsePhotos(raw: String?, itemId: Int): List<String>? = raw?.let {
        runCatching { Json.decodeFromString<List<String>>(it) }.getOrElse { e ->
            log.warn("Kalem {}: fotoğraf listesi bozuk, atlandı: {}", itemId, e.message?.lineSequence()?.first())
            null
        }
    }

    fun records(plate: String): List<ServiceRecord> = transaction {
        val key = norm(plate)
        val recs = ServiceRecords.select { ServiceRecords.vehiclePlate eq key }
            .orderBy(ServiceRecords.id, SortOrder.DESC)
            .toList()
        if (recs.isEmpty()) return@transaction emptyList()

        val recIds = recs.map { it[ServiceRecords.id] }
        val itemsByRecId = RecordItems.select { RecordItems.recordId inList recIds }
            .groupBy(
                keySelector = { it[RecordItems.recordId] },
                valueTransform = {
                    RecordItem(
                        region = it[RecordItems.region],
                        title = it[RecordItems.title],
                        price = it[RecordItems.price],
                        // Eski satırlarda mutlak adres olabilir — okurken de yola indirgenir
                        photos = sanitizePhotoUrls(parsePhotos(it[RecordItems.photosJson], it[RecordItems.id])),
                        note = it[RecordItems.note],
                    )
                },
            )

        recs.map { rec ->
            val recId = rec[ServiceRecords.id]
            ServiceRecord(
                id = recId,
                dateIso = rec[ServiceRecords.dateIso],
                km = rec[ServiceRecords.km],
                items = itemsByRecId[recId] ?: emptyList(),
            )
        }
    }

    fun suggestions(plate: String): List<Suggestion> = transaction {
        Suggestions.select { Suggestions.vehiclePlate eq norm(plate) }
            .map {
                Suggestion(
                    id = it[Suggestions.id], region = it[Suggestions.region], title = it[Suggestions.title],
                    price = it[Suggestions.price], note = it[Suggestions.note],
                )
            }
    }

    fun createSuggestion(plate: String, req: CreateSuggestionRequest): Suggestion? = transaction(DatabaseFactory.writer) {
        val key = norm(plate)
        if (Vehicles.select { Vehicles.plate eq key }.empty()) return@transaction null
        val title = req.title.trim()
        val note = req.note?.trim()?.takeIf { it.isNotEmpty() }?.take(200)
        // Yeniden gönderilen aynı öneri ikinci satır açmaz, bekleyeni günceller
        val pending = Suggestions
            .select { (Suggestions.vehiclePlate eq key) and (Suggestions.region eq req.region) and (Suggestions.title eq title) }
            .firstOrNull()?.get(Suggestions.id)
        if (pending != null) {
            Suggestions.update({ Suggestions.id eq pending }) {
                it[price] = req.price
                it[Suggestions.note] = note
            }
            return@transaction Suggestion(pending, req.region, title, req.price, note)
        }
        val id = Suggestions.insert {
            it[vehiclePlate] = key
            it[region] = req.region
            it[Suggestions.title] = title
            it[price] = req.price
            it[Suggestions.note] = note
        } get Suggestions.id
        Suggestion(id = id, region = req.region, title = title, price = req.price, note = note)
    }

    fun deleteSuggestion(plate: String, id: Int): Boolean = transaction(DatabaseFactory.writer) {
        val key = norm(plate)
        Suggestions.deleteWhere { (Suggestions.id eq id) and (Suggestions.vehiclePlate eq key) } > 0
    }

    // ---------- Kaporta / boya durumu ----------

    private fun parsePanelState(raw: String): PanelState = when (raw) {
        "lokal-boyali" -> PanelState.LOKAL_BOYALI
        "boyali" -> PanelState.BOYALI
        "degisen" -> PanelState.DEGISEN
        else -> PanelState.ORIJINAL
    }

    private fun panelStateKey(state: PanelState): String = when (state) {
        PanelState.LOKAL_BOYALI -> "lokal-boyali"
        PanelState.BOYALI -> "boyali"
        PanelState.DEGISEN -> "degisen"
        PanelState.ORIJINAL -> "orijinal"
    }

    /** Kayıtlı panel durumları; kayıt yoksa panel "orijinal" sayılır (istemci varsayar). */
    fun panels(plate: String): List<PanelStatus> = transaction {
        BodyPanels.select { BodyPanels.vehiclePlate eq norm(plate) }
            .map {
                PanelStatus(
                    panelId = it[BodyPanels.panelId],
                    state = parsePanelState(it[BodyPanels.state]),
                    note = it[BodyPanels.note],
                    updatedAt = it[BodyPanels.updatedAt],
                    updatedBy = it[BodyPanels.updatedBy],
                )
            }
    }

    /** Tek panelin durumunu yazar (upsert). Araç yoksa null döner. */
    fun setPanel(
        plate: String, panelId: String, state: PanelState, note: String?, by: String?,
    ): PanelStatus? = transaction(DatabaseFactory.writer) {
        val key = norm(plate)
        if (Vehicles.select { Vehicles.plate eq key }.empty()) return@transaction null

        val now = Instant.now().toString()
        val stateKey = panelStateKey(state)
        val exists = !BodyPanels
            .select { (BodyPanels.vehiclePlate eq key) and (BodyPanels.panelId eq panelId) }
            .empty()

        if (exists) {
            BodyPanels.update({ (BodyPanels.vehiclePlate eq key) and (BodyPanels.panelId eq panelId) }) {
                it[BodyPanels.state] = stateKey
                it[BodyPanels.note] = note
                it[updatedAt] = now
                it[updatedBy] = by
            }
        } else {
            BodyPanels.insert {
                it[vehiclePlate] = key
                it[BodyPanels.panelId] = panelId
                it[BodyPanels.state] = stateKey
                it[BodyPanels.note] = note
                it[updatedAt] = now
                it[updatedBy] = by
            }
        }
        PanelStatus(panelId, state, note, now, by)
    }

    /**
     * Araç alanlarını kısmi günceller (km / kasa tipi). Araç yoksa null döner.
     * Km geriye alınamaz: sayaç ileri gider, hatalı düşük giriş bakım hesabını bozar.
     */
    fun updateVehicle(plate: String, req: UpdateVehicleRequest): Vehicle? = transaction(DatabaseFactory.writer) {
        val key = norm(plate)
        val current = Vehicles.select { Vehicles.plate eq key }.firstOrNull() ?: return@transaction null

        val newKm = req.km?.coerceAtLeast(current[Vehicles.km])
        val newColor = req.color?.trim()?.lowercase(Locale.ROOT)
        if (newKm != null || req.bodyType != null || newColor != null) {
            Vehicles.update({ Vehicles.plate eq key }) {
                if (newKm != null) it[km] = newKm
                if (req.bodyType != null) it[bodyType] = bodyTypeKey(req.bodyType)
                if (newColor != null) it[color] = newColor
            }
        }
        rowToVehicle(current).let { v ->
            v.copy(
                km = newKm ?: v.km,
                bodyType = req.bodyType ?: v.bodyType,
                color = newColor ?: v.color,
            )
        }
    }

    /**
     * Yeni servis kaydı: geçmişe eklenir, aracın km'si yalnızca ileri güncellenir.
     * `requestId` daha önce işlendiyse yeni kayıt açılmaz, var olan döner.
     */
    fun createRecord(plate: String, req: CreateRecordRequest): ServiceRecord? = transaction(DatabaseFactory.writer) {
        val key = norm(plate)
        val current = Vehicles.select { Vehicles.plate eq key }.firstOrNull() ?: return@transaction null

        if (req.requestId != null) {
            val existing = ServiceRecords.select { ServiceRecords.requestId eq req.requestId }.firstOrNull()
            if (existing != null) return@transaction records(key).firstOrNull { it.id == existing[ServiceRecords.id] }
        }

        val effectiveKm = req.km.coerceAtLeast(current[Vehicles.km])
        val today = LocalDate.now(ZONE)
        val recId = ServiceRecords.insert {
            it[vehiclePlate] = key
            it[dateIso] = today.toString()
            it[km] = effectiveKm
            it[requestId] = req.requestId
        } get ServiceRecords.id

        val sanitizedItems = req.items.map { item ->
            val cleanPhotos = sanitizePhotoUrls(item.photos)
            val cleanTitle = item.title.trim()
            val cleanNote = item.note?.trim()?.takeIf { it.isNotEmpty() }?.take(200)
            RecordItems.insert {
                it[recordId] = recId
                it[region] = item.region
                it[title] = cleanTitle
                it[price] = item.price
                it[photosJson] = cleanPhotos?.let { photos -> Json.encodeToString(photos) }
                it[note] = cleanNote
            }
            // Yapılan iş, aynı bölge ve başlıktaki bekleyen öneriyi karşılar
            if (item.region != null) {
                Suggestions.deleteWhere {
                    (vehiclePlate eq key) and (region eq item.region) and (title eq cleanTitle)
                }
            }
            item.copy(title = cleanTitle, photos = cleanPhotos, note = cleanNote)
        }
        if (effectiveKm != current[Vehicles.km]) {
            Vehicles.update({ Vehicles.plate eq key }) { it[km] = effectiveKm }
        }

        ServiceRecord(id = recId, dateIso = today.toString(), km = effectiveKm, items = sanitizedItems)
    }

    /**
     * Km/tarih bazlı bakım hatırlatmaları. Her kural için servis geçmişindeki en yeni
     * eşleşen kalem "son yapılan" baseline'ı olur; eşleşme yoksa BILINMIYOR döner.
     */
    fun reminders(plate: String): List<Reminder> {
        val vehicle = vehicle(plate) ?: return emptyList()
        val recs = records(plate) // yeniden eskiye sıralı
        val today = LocalDate.now(ZONE)
        val settings = service()

        return MAINTENANCE_RULES.map { base ->
            val rule = settings.intervals[base.id]?.let { base.copy(intervalKm = it.km, intervalMonths = it.months) } ?: base
            val kw = rule.matchKeyword.lowercase(TR_LOCALE)
            val rec = recs
                .filter { rec ->
                    rec.items.any { item ->
                        val title = item.title.lowercase(TR_LOCALE)
                        title.contains(kw) && rule.excludeKeywords.none { title.contains(it) }
                    }
                }
                .maxWithOrNull(compareBy<ServiceRecord> { it.dateIso }.thenBy { it.km }.thenBy { it.id })
            if (rec == null) {
                return@map Reminder(
                    id = rule.id, title = rule.title, region = rule.region,
                    status = ReminderStatus.BILINMIYOR,
                    intervalKm = rule.intervalKm, intervalMonths = rule.intervalMonths,
                )
            }

            val dueKm = rule.intervalKm?.let { rec.km + it }
            // Tarihi bozuk kayıtta yalnızca tarih hesabı düşer, km hesabı sürer
            val lastDate = runCatching { LocalDate.parse(rec.dateIso) }.getOrNull()
            val dueDate = rule.intervalMonths?.let { lastDate?.plusMonths(it.toLong()) }
            val remainingKm = dueKm?.let { it - vehicle.km }
            val remainingDays = dueDate?.let { ChronoUnit.DAYS.between(today, it) }

            Reminder(
                id = rule.id, title = rule.title, region = rule.region,
                status = combineStatus(remainingKm, remainingDays, settings),
                intervalKm = rule.intervalKm, intervalMonths = rule.intervalMonths,
                lastKm = rec.km, lastDate = rec.dateIso,
                dueKm = dueKm, dueDate = dueDate?.toString(),
                remainingKm = remainingKm, remainingDays = remainingDays,
            )
        }
    }

    private fun combineStatus(remainingKm: Int?, remainingDays: Long?, s: ServiceInfo): ReminderStatus {
        fun kmStatus() = remainingKm?.let {
            when { it <= 0 -> ReminderStatus.GECIKTI; it <= s.reminderKm -> ReminderStatus.YAKLASIYOR; else -> ReminderStatus.GUNCEL }
        }
        fun dateStatus() = remainingDays?.let {
            when { it <= 0 -> ReminderStatus.GECIKTI; it <= s.reminderDays -> ReminderStatus.YAKLASIYOR; else -> ReminderStatus.GUNCEL }
        }
        val severity = mapOf(
            ReminderStatus.GECIKTI to 3, ReminderStatus.YAKLASIYOR to 2,
            ReminderStatus.GUNCEL to 1, ReminderStatus.BILINMIYOR to 0,
        )
        return listOfNotNull(kmStatus(), dateStatus()).maxByOrNull { severity.getValue(it) }
            ?: ReminderStatus.BILINMIYOR
    }
}
