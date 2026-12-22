# Automob — Backend (Kotlin + Ktor)

Faz 1 REST API'si: araç dosyası, bakım kalemi kataloğu, servis geçmişi ve kayıt
oluşturma. Veri **SQLite** dosyasında (Exposed ORM) kalıcı tutulur — sunucu
yeniden başlasa da kayıtlar kaybolmaz. Çalıştırılan dizinde `automob.db` dosyası
oluşur (ilk çalıştırmada boşsa demo verisiyle doldurulur, `.gitignore`'da).

Neden SQLite: sunucu kurulumu gerektirmeyen, dosya tabanlı, gerçek bir
veritabanı — prototip aşamasında PostgreSQL kurup yönetmek gereksiz bir
operasyonel yük. Exposed katmanı sayesinde ileride Postgres'e geçiş yalnızca
`DatabaseFactory.kt`'deki bağlantı satırını ve sürücü bağımlılığını değiştirmek;
`Repository` arayüzü ve üstündeki her şey aynı kalır.

## Çalıştırma

JDK 11+ gerekir (JDK 21 ile denendi). Gradle wrapper projeyle birlikte gelir.

```bash
./gradlew run          # http://localhost:8080  (PORT ile değiştirilebilir)
./gradlew build        # derleme + testler
./gradlew test         # yalnız testler
```

JDK, `JAVA_HOME` ortam değişkeninden bulunur. Sabitlemek isterseniz `gradle.properties`
içindeki `org.gradle.java.home` satırını açıp kendi yolunuzu yazın.

### Ortam değişkenleri

| Değişken | Varsayılan | Açıklama |
|---|---|---|
| `AUTOMOB_DEV` | kapalı | `true` ise geliştirme modu: yerleşik JWT anahtarı ve demo hesapları kullanılır. `./gradlew run` ve `test` bunu kendisi açar. |
| `JWT_SECRET` | — | Geliştirme modu dışında **zorunlu**; yoksa sunucu açılmaz. |
| `HOST` | geliştirmede `127.0.0.1`, değilse `0.0.0.0` | Dinlenecek adres |
| `PORT` | `8080` | Dinlenecek port |
| `LOG_DIR` | `logs` | Günlük dosyalarının klasörü |
| `CORS_ALLOWED_ORIGINS` | Vite dev sunucusu | İzin verilen kökenler (virgülle ayrılmış) |

## Uç noktalar

| Metot | Yol | Açıklama |
|------|-----|----------|
| GET  | `/api/health` | Sağlık kontrolü (veritabanına da bakar) |
| GET  | `/api/service` | Servis işletmesi bilgisi (rapor başlığı) |
| PUT  | `/api/service` | Servis bilgisi, uyarı eşikleri ve bakım aralıkları — yalnızca `isletme` |
| GET  | `/api/catalog` | Bölge → bakım kalemi kataloğu + etiketler |
| GET  | `/api/my/vehicles` | Oturumdaki müşterinin araçları |
| GET  | `/api/customers` | Müşteri arama listesi (`?q=` — ID/ad/plaka alt dizesi) — yalnızca `isletme` |
| GET  | `/api/customers/{customerId}` | Müşteri ID'sinden araç dosyası — yalnızca `isletme` |
| GET  | `/api/vehicles/{plate}` | Araç dosyası |
| PATCH | `/api/vehicles/{plate}` | Km, kasa tipi veya renk güncelle; km geriye alınmaz — yalnızca `isletme` |
| GET  | `/api/vehicles/{plate}/records` | Servis geçmişi (yeniden eskiye) |
| GET  | `/api/vehicles/{plate}/suggestions` | Bekleyen öneriler |
| POST | `/api/vehicles/{plate}/suggestions` | Öneri ekle — yalnızca `isletme` |
| DELETE | `/api/vehicles/{plate}/suggestions/{id}` | Öneri sil — yalnızca `isletme` |
| GET  | `/api/vehicles/{plate}/reminders` | Km/tarih bazlı bakım hatırlatmaları |
| GET  | `/api/vehicles/{plate}/panels` | Kaporta/boya durumu (kayıtsız panel = `orijinal`) |
| PUT  | `/api/vehicles/{plate}/panels/{panelId}` | Panel durumu yaz (gövde: `{ state, note? }`) — yalnızca `isletme` |
| POST | `/api/vehicles/{plate}/records` | Yeni servis kaydı (gövde: `{ km, items[] }`, kalem başına isteğe bağlı `note` ve `photos`); karşıladığı önerileri kapatır — yalnızca `isletme` |
| POST | `/api/auth/login` | Giriş (gövde: `{ email, password }`) → JWT |
| GET  | `/api/auth/me` | Geçerli oturumun bilgisi |
| PATCH | `/api/auth/me` | Görünen adı değiştir (gövde: `{ name }`) |
| POST | `/api/auth/password` | Şifre değiştir (gövde: `{ current, next }`) → yeni JWT; diğer oturumlar kapanır |
| POST | `/api/logs` | Tarayıcıdaki sorun kayıtlarını al (istekte en çok 20, kullanıcı başına dakikada 30 istek) |
| GET  | `/api/logs` | Sorun kayıtları (`?limit=`) — yalnızca `isletme` |
| DELETE | `/api/logs` | Sorun kayıtlarını sil — yalnızca `isletme` |
| POST | `/api/uploads` | Fotoğraf yükleme (multipart, alan adı `file`) — yalnızca `isletme` |

`/api/health`, `GET /api/service`, `/api/catalog` ve `/api/auth/login` dışındaki tüm
uç noktalar **JWT gerektirir** (`Authorization: Bearer <token>`).

`POST .../records` gövdesindeki `requestId` aynı isteğin iki kez kaydedilmesini önler: yanıtı kaybolan istek aynı kimlikle yinelenirse ilk kayıt döner.

## Kimlik doğrulama ve yetkilendirme

İki rol: **`isletme`** (usta/danışman — tüm araçlara tam erişim, kayıt/fotoğraf
yazabilir) ve **`musteri`** (yalnızca kendi aracını görüntüler, yazamaz).
Sahiplik `vehicles.owner_email` ile eşleştirilir; bir müşteri başka bir aracın
plakasını denerse `403` döner (`Routing.kt` → `vehicleAccess()`).

Demo hesapları (yalnızca geliştirme modunda, kullanıcı tablosu boşsa oluşturulur):

| E-posta | Şifre | Rol |
|---|---|---|
| `servis@ustamotors.com` | `servis123` | isletme |
| `musteri@example.com` | `musteri123` | musteri (34ABC123'ün sahibi) |

Şifreler jBCrypt ile hash'lenir. JWT süresi 7 gün (prototip kolaylığı).

Aynı IP + e-posta için 5 dakikada 10 hatalı girişten sonra `429` döner
(`LoginThrottle.kt`; sayaç bellektedir, sunucu yeniden başlayınca sıfırlanır).

Her istekte kullanıcı veritabanından okunur: silinen hesabın, rolü değişen kullanıcının ya da
şifre değişikliğinden önce açılmış oturumun JWT'si geçmez (`users.token_version`).

## Günlük ve sorun kayıtları

| Dosya | İçerik |
|---|---|
| `logs/automob.log` | Tüm sunucu günlüğü (14 gün, en çok 200 MB) |
| `logs/olaylar.log` | Yalnızca çökme, donma, kasma ve hatalar |
| `logs/jvm-cokme-*.log` | JVM'in kendisi çökerse oluşur (`./gradlew run` ile) |

`Diagnostics.kt` şunları kaydeder: yakalanmayan hatalar ve `500` yanıtları, 2 saniyeyi aşan
istekler, 10 saniyedir bitmeyen istekler (iş parçacığının yığınıyla), sürecin 1,5 saniyeden uzun
durması, kilitlenme, belleğin %92'yi aşması ve beklenmedik kapanma. Son durum
`logs/calisiyor` dosyasından anlaşılır: düzgün kapanışta silinir, açılışta duruyorsa sunucu
yarım kalmıştır.

Aynı olaylar `incidents` tablosuna da yazılır (tekrarlar tek satırda sayılır, en çok 500 satır);
arayüzde **Ayarlar → Sorun kayıtları** bunları tarayıcılardan gelenlerle birlikte gösterir. Her
yanıttaki `X-Request-Id`, günlük satırındaki köşeli parantezle aynıdır.

## Fotoğraf yükleme

`POST /api/uploads` çok parçalı (multipart) bir görsel dosyası alır, `uploads/`
klasörüne (`.gitignore`'da) UUID adıyla kaydeder ve `/uploads/{ad}` yolunu
döner; bu yol `staticFiles("/uploads", ...)` ile doğrudan servis edilir. Azami
boyut 8 MB, istek başına en çok 20 dosya; yalnızca JPEG, PNG ve WebP kabul edilir.
`/uploads/**` **oturum istemez**: adresi bilen herkes görseli açabilir — bu basit bir sınır,
üretim sertleştirmesi değildir (virüs taraması, CDN, boyutlandırma yok).

Servis kaydındaki her kalem artık `photos: string[]` taşıyabilir
(`record_items.photos_json` — JSON dizisi olarak saklanır).

## Kaporta / boya durumu

`body_panels` tablosu araç başına panel durumunu tutar (13 panel × 4 durum:
`orijinal` · `lokal-boyali` · `boyali` · `degisen`). `(vehicle_plate, panel_id)`
üzerinde tekil indeks vardır; yazma bir **upsert**'tir. Kayıt bulunmayan panel
istemci tarafında `orijinal` sayılır — yani "hepsi orijinal" durumu sıfır satır
demektir.

Ekspertiz niteliğinde bir veri olduğu için `updated_at` / `updated_by` birlikte
saklanır: bir panelin ne zaman ve hangi kullanıcı tarafından işaretlendiği
sonradan tartışma konusu olabilir. Geçerli panel kimlikleri `BODY_PANEL_IDS`
ile sınırlıdır (frontend'deki `src/data/bodyPanels.ts` ile birebir eşleşir);
bilinmeyen kimlik veya geçersiz durum değeri `400` ile reddedilir.

## Bakım hatırlatmaları

`MaintenanceRules.kt` içindeki sabit kural listesi (11 kural: motor yağı, triger, balata,
fren hidroliği, amortisör, rot balans, lastik rotasyonu, akü, egzoz, klima gazı,
kabin filtresi — her biri km ve/veya ay aralığıyla; `excludeKeywords` "Amortisör
takozu" gibi benzer adlı kalemleri dışarıda bırakır) servis
geçmişiyle eşleştirilir: her kural için geçmişteki en yeni eşleşen kalem "son
yapılan" kabul edilir ve bir sonraki bakım km/tarihi hesaplanır. Eşleşme yoksa
durum `bilinmiyor` döner (araç için hiç kayıt yok demektir).

İşletme, aralıkları ve uyarı eşiklerini `PUT /api/service` ile değiştirebilir; yalnızca
varsayılandan farklı olanlar saklanır.

Durumlar: `guncel` · `yaklasiyor` (varsayılan: ≤1000 km veya ≤30 gün) · `gecikti` (aşıldı) ·
`bilinmiyor`. Bu kural seti frontend'deki `src/data/maintenanceRules.ts` ile
birebir eşleşmelidir — backend çevrimdışıyken tarayıcı aynı hesabı yerel olarak
yapar (bkz. `src/domain/reminders.ts`).

`{plate}` boşluk/duyarsız: `34ABC123` = `34 ABC 123`.

CORS, Vite dev sunucusuna (`localhost:5173`) açıktır. Frontend `VITE_API_BASE`
tanımlı değilse `http://localhost:8080/api` adresini kullanır ve backend
kapalıysa yerel tohum veriyle çevrimdışı çalışır.

## Yapı

```
src/main/kotlin/com/automob/
  Application.kt       — embeddedServer, eklentiler (JSON, CORS, Authentication/JWT, StatusPages, CallLogging)
  AuthConfig.kt         — JWT secret/issuer + token üretimi
  AuthRoutes.kt          — /api/auth/* (giriş, ad, şifre)
  Diagnostics.kt       — sorun kayıtları, donma/bellek gözcüsü, beklenmedik kapanma izi
  SettingsRoutes.kt    — PUT /api/service, /api/logs
  DatabaseFactory.kt   — SQLite bağlantısı, şema göçü (createMissingTablesAndColumns), boşsa demo veri ekleme
  Tables.kt            — Exposed tablo tanımları (vehicles, service_records, record_items, suggestions, users, body_panels, app_settings, incidents)
  Repository.kt        — veri erişimi (transaction { } içinde Exposed DSL) + reminders() hesabı
  Routing.kt           — uç nokta tanımları + JWT yetkilendirme kontrolleri + /api/uploads
  Models.kt            — @Serializable DTO'lar (frontend TS ile eşleşir) — DB tablolarından ayrı katman
  MaintenanceRules.kt  — bakım hatırlatma kuralları
```

Katalog (`Catalog`) bilinçli olarak veritabanına değil `Repository` içinde sabit değer olarak
tutulur. Servis bilgisi (`ServiceInfo`) `app_settings` tablosundadır; kayıt yoksa koddaki
varsayılan kullanılır.

## Sonraki adımlar

- Self-servis müşteri kaydı (şu an yalnızca 2 demo hesap var, register uç noktası yok).
- Fotoğraf silme/nesne depolama (S3 vb.) — şu an yerel diske yazılıyor.
- Gerçek ölçekte PostgreSQL'e geçiş (bkz. yukarıdaki not).
- Çoklu işletme (multi-tenant) — şu an tek işletme tüm araçları görür.
