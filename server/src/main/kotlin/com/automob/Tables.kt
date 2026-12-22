package com.automob

import org.jetbrains.exposed.sql.Table

/**
 * Exposed tablo tanımları. Plaka anahtarı her yerde normalize (boşluksuz, büyük harf)
 * tutulur — bkz. Repository.norm(). Katalog ve servis işletmesi bilgisi (statik/konfig
 * niteliğinde) burada değil, Repository içinde sabit değer olarak kalır.
 */

object Vehicles : Table("vehicles") {
    val plate = varchar("plate", 20)
    /** İşletme aramasında kullanılan kısa müşteri kodu (örn. "MST-001") — plaka gibi araca değil, o anki müşteriye bağlıdır. */
    val customerId = varchar("customer_id", 20).uniqueIndex()
    val displayPlate = varchar("display_plate", 20)
    val model = varchar("model", 80)
    val year = integer("year")
    val vin = varchar("vin", 40)
    val bodyType = varchar("body_type", 20)
    val color = varchar("color", 16).nullable()
    val km = integer("km")
    val owner = varchar("owner", 80)
    val phone = varchar("phone", 40)
    /** Müşteri hesabı e-postası — musteri rolündeki kullanıcı yalnızca kendi aracına erişebilir. */
    val ownerEmail = varchar("owner_email", 120).nullable()

    override val primaryKey = PrimaryKey(plate)
}

object ServiceRecords : Table("service_records") {
    val id = integer("id").autoIncrement()
    val vehiclePlate = varchar("vehicle_plate", 20).references(Vehicles.plate)
    /** yyyy-MM-dd. Gösterim biçimi (dil, ay adı) sunum katmanının işi. */
    val dateIso = varchar("date_iso", 12)
    val km = integer("km")
    /** İstemcinin kayıt anahtarı: yanıtı kaybolan istek yeniden gönderilince ikinci kayıt oluşmaz. */
    val requestId = varchar("request_id", 64).nullable().uniqueIndex()

    override val primaryKey = PrimaryKey(id)

    init {
        // SQLite yabancı anahtarları otomatik indekslemez; araç geçmişi her
        // görüntülemede bu kolonla sorgulanıyor (bkz. docs/VERITABANI.md §2.1).
        index(false, vehiclePlate)
    }
}

object RecordItems : Table("record_items") {
    val id = integer("id").autoIncrement()
    val recordId = integer("record_id").references(ServiceRecords.id)
    val region = varchar("region", 20).nullable()
    val title = varchar("title", 160)
    val price = integer("price").nullable()
    /** JSON dizisi (List<String>) — yüklenen fotoğrafların /uploads yolları */
    val photosJson = text("photos_json").nullable()
    val note = varchar("note", 200).nullable()

    override val primaryKey = PrimaryKey(id)

    init {
        index(false, recordId)
    }
}

object Suggestions : Table("suggestions") {
    val id = integer("id").autoIncrement()
    val vehiclePlate = varchar("vehicle_plate", 20).references(Vehicles.plate)
    val region = varchar("region", 20)
    val title = varchar("title", 160)
    val price = integer("price")
    val note = varchar("note", 200).nullable()

    override val primaryKey = PrimaryKey(id)

    init {
        index(false, vehiclePlate)
    }
}

/**
 * Kaporta/boya durumu — araç başına panel (kaput, çamurluk, kapı...) durumu.
 * Her (araç, panel) çifti için tek satır tutulur; güncel durum modeli.
 * Kim/ne zaman değiştirdi bilgisi ekspertiz tartışmalarında önemli olduğu için
 * updated_at / updated_by ile birlikte saklanır.
 */
object BodyPanels : Table("body_panels") {
    val id = integer("id").autoIncrement()
    val vehiclePlate = varchar("vehicle_plate", 20).references(Vehicles.plate)
    val panelId = varchar("panel_id", 40)
    /** orijinal | lokal-boyali | boyali | degisen */
    val state = varchar("state", 24)
    val note = varchar("note", 200).nullable()
    /** ISO-8601 zaman damgası */
    val updatedAt = varchar("updated_at", 32)
    val updatedBy = varchar("updated_by", 120).nullable()

    override val primaryKey = PrimaryKey(id)

    init {
        uniqueIndex(vehiclePlate, panelId)
    }
}

/** İşletme (usta/danışman) ve müşteri hesapları. Şifre jBCrypt ile hash'lenir. */
object Users : Table("users") {
    val id = integer("id").autoIncrement()
    val email = varchar("email", 120).uniqueIndex()
    val passwordHash = varchar("password_hash", 100)
    /** "isletme" | "musteri" */
    val role = varchar("role", 20)
    val displayName = varchar("display_name", 80)
    /** Şifre değişince artar; daha önce verilmiş oturumlar geçersiz kalır. */
    val tokenVersion = integer("token_version").default(0)

    override val primaryKey = PrimaryKey(id)
}

/** Servis ayarları (anahtar → JSON). */
object AppSettings : Table("app_settings") {
    val key = varchar("key", 40)
    val value = text("value")

    override val primaryKey = PrimaryKey(key)
}

/** Çökme/donma/kasma kayıtları — bkz. Incidents. */
object IncidentLog : Table("incidents") {
    val id = integer("id").autoIncrement()
    /** sunucu | tarayici */
    val origin = varchar("source", 12)
    val kind = varchar("kind", 12)
    val message = varchar("message", 300)
    val detail = text("detail").nullable()
    val page = varchar("page", 80).nullable()
    val userEmail = varchar("user_email", 120).nullable()
    val count = integer("count")
    val firstAt = varchar("first_at", 32)
    val lastAt = varchar("last_at", 32)

    override val primaryKey = PrimaryKey(id)
}
