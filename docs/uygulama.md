# Ayrıntılı ürün ve geliştirme notları

Bu dosya, kök README'deki kısa özetin ayrıntılı teknik notlarını tutar. Güncel bakış için [README.md](../README.md) dosyasına bakın.

SepetKit mevcut bir web sitesine ürün eşleme ve sepet ekler; PayTR ödeme entegrasyonu kod tabanında korunur ancak bu sürümde ödemeler kullanım dışıdır. Merchant kendi ürünlerini tanımlar ve sitesinde **zaten bulunan** düğme veya bağlantıları ürün eklemeye ya da sepeti açmaya eşler. Entegrasyon merchant düğmesi oluşturmaz, eklemez veya yeniden stillendirmez. Bağımsız sepet açma düğmesi yoktur. Stok, kargo ve site oluşturma kapsam dışıdır.

React 19, Tailwind CSS 4, HeroUI 3, Cloudflare Workers/D1, Drizzle, Better Auth ve Alchemy korunur. Dashboard kontrolleri HeroUI kullanır; auth yerleşimi ve dekoratif PatternWaves ayrı görsel sınırdır. `data-sepet-*`, `sepet-theme` ve mevcut altyapı kaynak kimlikleri değişmez.

Dashboard menüsünde ürünler, siparişler ve site işlemleri role göre görünür. **Ekip**, mağaza sahibine üye listesi ve e-posta ile personel davet yönetimi sunar. **Activities**, seçili mağazanın gerçek işlem geçmişini kategori filtreleri, yenileme ve 25 kayıtlık sayfalarla gösterir; işlemler mağazanın saat diliminde günlere ayrılır. Doğrudan bağlantı, daraltılmış menü ve mobil gezinme desteklenir. **Site ve satış** grubu site düzenleme, **Bağlantı ve yayın** ve **Ödemeler** ekranlarını içerir ve yalnızca mağaza sahibine açıktır. Mağaza ayarları ve ekranlara geçiş sağlayan kurulum rehberi menünün altındadır. Tamamlanan kurulum listesi genel bakışta kapalı gelir; eksik adımlar varsa açık gösterilir. **Tamamlanmayı bekleyen** sayacı yalnızca ödenmiş, canlı ve tamamlanmamış siparişleri açar. API bu kuyruğu `status=awaiting_fulfillment` ile sayfalamadan önce süzer.

İşlem geçmişi mağaza oluşturma/bilgi değişikliği, site doğrulaması, ürün ekleme/düzenleme/arşivleme, düğme eşlemelerini kaydetme, katalog yayını ve geri almayı kaydeder. Kayıt, başarılı değişiklikle aynı D1 batch içinde yazılır; reddedilen veya eski sürümle yapılan işlemler başarı kaydı üretmez. Tekrarlanan doğrulama ve site heartbeat'i kayıt eklemez. Mevcut `commerce_audit` üzerinden ödeme ayarı değişiklikleri, doğrulanmış/başarısız ödemeler ve sipariş tamamlama da okunur; yeni ödeme başlatma kapalı kalır. Test siparişleri işaretlenir. `GET /api/merchants/:id/activities`, güncel sahip/personel yetkisi ve oturum kontrolü, kategoriye ve mağazaya bağlı cursor ile çalışır; yanıt `private, no-store` taşır. Personel yalnızca ürün, ödeme sonucu ve sipariş tamamlama olaylarını görür; sahip yönetim olayları sayfalamadan önce süzülür. Kayıtlarda işlem yapanın görünen adı, ürün/mağaza adı veya siparişin genel kimliği ve varsa sürüm bulunur; anahtar, parola, müşteri bilgisi veya istek gövdesi tutulmaz. Migration `0015_merchant_activities.sql` eklemelidir; geçmiş katalog işlemleri uydurulup doldurulmaz.

**Genel bakış**, [UIArc LineChart](https://uiarc.dev/components/line-chart) ile son 7/30 günlük gerçek ödeme gelirini, [UIArc DonutChart](https://uiarc.dev/components/donut-chart) ile tüm zamanlardaki ödenmiş canlı siparişlerin tamamlanma dağılımını gösterir. TRY/USD/EUR tutarları birbirine eklenmez; grafik para birimi seçimiyle ayrı okunur. Üstteki toplamlar tüm zamanları kapsar; bekleyen ödeme ve son beş sipariş bölümlerinde test kayıtları açıkça belirtilir. Grafikler klavye, dokunma ve hareket azaltma tercihini destekler. MIT kaynakları ve lisans `apps/web/src/components/arc/` altında, bu sayfaya özel token köprüsü ile tutulur; HeroUI'nin genel stillerini değiştirmez.

`GET /api/merchants/:id/overview/sales`, mağazanın IANA saat diliminde bugün dahil son 30 takvim gününü sıralı ve boş günler sıfır olacak şekilde döndürür. Tarih aralığı `from`/`through` dahil yerel ISO günleridir; gelir `paid_at` gününe göre, yalnızca doğrulanmış ödeme event'i bulunan gerçek ödenmiş siparişlerden hesaplanır. Saat dilimi/DST sınırları sunucuda hesaplanır, tutarlar D1 içinde para birimine göre toplanır. Seçim ve toplama sorgularının ikisi de güncel sahip/personel yetkisini ve oturumu kontrol eder. Grafik ayrı yüklenir; hata olursa özet ve siparişler kullanılabilir kalır, yerinde yeniden deneme sunulur.

Bu canlı/test ayrımı normal mağazalar içindir. Simülasyon ortamındaki sabit demo hesabının ödemeleri gelir, grafik ve tamamlanmayı bekleyen siparişlere birlikte dahil edilir. Demo paneli test rozeti veya ayrı ödeme modu filtresi göstermez; doğrulanmış demo siparişleri aynı onay ve audit akışıyla tamamlanabilir.

Üst barın sağındaki kullanıcı menüsü [Arc User Menu](https://uiarc.dev/components/user-menu) kaynak bileşeninden uyarlanmıştır. Copyright © 2026 Elia Kuratli. MIT lisansı `apps/web/src/ui/UserMenu.tsx` içinde korunur. Tetikleyicide yalnızca oturumun profil görseli gösterilir; görsel yoksa veya yüklenemezse baş harf avatarı kullanılır. İsim ve e-posta açılan menünün en üstündedir. Ayarlar mevcut hesap sayfasını açar; açık/koyu tema tercihi `sepet-theme` ile saklanır, Çıkış Yap mevcut onay akışını kullanır. Mobilde aynı menü alt panel olarak açılır.

Dashboard'ın görsel sistemi [Arc Button](https://uiarc.dev/components/button), [tema](https://uiarc.dev/docs/theming) ve [hareket](https://uiarc.dev/docs/motion) referansları ölçülerek uyarlanmıştır. Başlıklarda yerel Geist Variable, gövdede mevcut Inter kullanılır: sayfa başlığı masaüstünde 40/44 px, mobilde 30/33 px; düğmeler 14 px yazı, en az 44 px yükseklik ve 20 px squircle köşelere sahiptir. Sidebar masaüstünde 250 px, daraltıldığında 70 px genişliğindedir; gezinme satırları 34 px yükseklik, 14 px yazı ve 18 px ikonlarla orantılıdır. Mobil menü 296 px genişliğe kadar açılır, dar ekranlarda kenarda 40 px boşluk bırakır. Geist'in Latin ve Latin-ext dosyaları build'e dahil edilir; lisansı `apps/web/public/fonts/GEIST-OFL.txt` içindedir.

Sidebar seçimi, satırlar arasında 280 ms'de yukarı/aşağı kayan tek bir arka planla gösterilir; hover ikinci bir arka plan oluşturmaz. Aynı gösterge alt menü gruplarına ve mağaza ayarlarına da taşınır. Daraltma ve ekran boyutu değişimlerinde ölçüsü güncellenir; mobil menünün açılış animasyonu hizalamayı değiştirmez. Azaltılmış hareket tercihinde seçim anında güncellenir.

`apps/web/src/dashboard.css`, yönetim ekranlarının ortak stil sahibidir. Nötr açık ve koyu renkler, ölçüler ve HeroUI portal eşlemeleri burada tutulur; ürün, sipariş ve yönetim sayfalarının bölüme özel yerleşimleri kendi CSS dosyalarındadır. Auth, ilk kurulum ve bağımsız checkout temel stilleri `apps/web/src/style.css` içinde kalır. Ödemeler sayfası kullanım dışı durumunu gösterir; hesap/anahtar formu ve ödeme iframe'i yoktur. Mağaza seçici masaüstünde sidebar'ın altında, mobilde üst bardadır. **Yeni mağaza** işlemi seçicinin içindedir. Üst barda Demo/ödeme modu veya Yayında etiketi gösterilmez. Seçili mağazanın adının sağındaki 7 px nokta yayında yeşil, taslakta kırmızıdır; hover ve klavye odağındaki tooltip yayın durumunu ve bekleyen değişiklikleri açıklar. Daraltılmış sidebar'da nokta mağaza ikonunun yanında kalır. Mobil üst bar sabitlenmez; odak ve azaltılmış hareket desteği portal menülerinde de korunur.

Yönetim sayfalarının ortak `.merchant-workspace` kapsayıcısı, sidebar dışında kalan genişliğin tamamını kullanır; masaüstünde 48 px, 840 px ve altındaki ekranlarda 18 px yatay boşluk korunur. Başlıklar, tablolar, listeler ve kart grupları aynı içerik genişliğini paylaşır. Dar ekranlarda tablolar kendi kapsayıcılarında yatay kayar; form ve açıklama metinlerinin okunabilirlik sınırları korunur.

**Siteyi düzenle** ekranı mevcut siteyi, editör bağlantısını ve eşle/kaydet/yayınla akışını tek odaklı bir başlangıç alanında gösterir; ayrıntılı açıklamalar isteğe bağlı açılır. Ürün ekleme ve düzenleme ortalanmış HeroUI modalında, sipariş ayrıntıları sağ yan panelde açılır. Mobilde sipariş paneli tam genişliktedir; uzun içerik panel içinde kayar, başlık ve işlem alanı görünür kalır. Ürün modalının Escape, dış alan ve kapatma düğmesi aynı kaydedilmemiş değişiklik onayını kullanır. İptal edilen onay girdileri korur; kayıt sürerken kapatma engellenir.

Menüdeki **Siteyi düzenle** yalnızca hazırlık sayfasına gider. Site ayrı pencerede ancak bu sayfadaki **Siteyi aç ve düzenle** düğmesiyle açılır. Bağlantı kurulurken düğme devre dışıdır ve dönen yükleme simgesi gösterir; yayın sırasında da ilerleme metni ve simgesi görünür.

Site içindeki **Buton eşle** panelinde önce fiyatlı listeden ürün seçilir, ardından **Sayfadaki butonu seç** ile mevcut hedef işaretlenir. Arama ve sayfalama katalogdan gelir; **Sepet butonunu eşle** ürün seçimi gerektirmez. Hedef seçimi fareyle veya Tab/Enter ile yapılır; Escape seçimi iptal eder ve odağı başlatan kontrole döndürür. Masaüstünde sağ kenar paneli, mobilde sınırlandırılmış alt panel kullanılır. Mevcut eşlemeler ve teknik hedefler açılır ayrıntılardadır. Yerel değişiklikler ayrı kaydedilir; **Yayın onayı iste** mevcut dashboard onay akışını kullanır.

Eşlenmiş mevcut sepet düğmesinin üzerine fareyle gelmek, en fazla üç satırlık küçük bir önizleme açar; odak taşınmaz. Düğmeye veya önizlemedeki **Sepeti aç** işlemine tıklamak tam ekran yerel `dialog` açar. Dokunmatik cihazda önizleme olmadan doğrudan tam ekran sepet açılır. Escape/kapatma odağı özgün düğmeye döndürür ve arka plan kaydırmasını geri yükler. Adetler, toplam ve kalıcılık iki görünümde ortaktır; ödeme kullanım dışı kalır. Kaydedilmiş genişlik ayarı küçük önizlemeye uygulanır; tam ekran sepet her zaman görünüm alanını kaplar.

Sipariş panelinde ürünler, müşteri/adres ve kayıtlı ödeme durumu ayrı bölümlerdedir; teknik kayıtlar, geçmiş ödeme denemeleri ve e-posta teslimat geçmişi açılır ayrıntılardadır. Mağaza ayarları mağaza/site, bölgesel ayarlar ve hukuki bağlantılar olarak gruplanır. Bağlantı/yayın ekranı doğrulama, kurulum kodu ve katalog yayınını ayırır. Ödeme hesabı bağlama ve test siparişi oluşturma kontrolleri kaldırılmıştır. Yeni yüzeyler mevcut HeroUI erişilebilirlik temeli, Hugeicons ve dashboard renk/ölçü token'larını kullanır; ikinci bir bileşen sistemi eklenmez.

Auth, checkout ve mağaza çalışma alanı ayrı yüklenir. Giriş formu oturum sorgusunu beklemeden görünür; kod gönderimi oturum kontrolü tamamlanana kadar engellenir. Küçük `/workspace-request.js`, React ve stilleri beklemeden tek `GET /api/workspace` isteğini başlatır. Bu yanıt taze oturumu, hesap ve sahip olunan mağazaları, seçili mağazanın genel bakışını ve ödeme durumunu getirir; özel veriler tek yetki-korumalı D1 batch üzerinden okunur. OTP doğrulaması sayfayı yeniden yüklemez; dashboard kodu giriş sırasında önceden indirilir. Editör kodu ancak açıldığında indirilir.

Panel GET yanıtları yalnızca mevcut oturumun belleğinde 30 saniye yeniden kullanılabilir. Başarılı değişiklikler ilgili mağazanın kayıtlarını geçersiz kılar; açık yenileme yeniden ağ isteği yapar. Oturum kapandığında kayıtlar ve bekleyen okumalar temizlenir. API yanıtları CDN veya kalıcı tarayıcı deposunda önbelleklenmez. Hash içeren `/assets/*` ve `/landing/assets/*` dosyaları bir yıl immutable saklanır; HTML yeniden doğrulanır. Yeni parlak SepetKit logosunun beyaz sürümü koyu, siyah sürümü açık temada kullanılır; parlaklıkları korumak için renk ters çevirme uygulanmaz. Panel küçük, hash'li WebP dosyalarını; landing kendi PNG kopyalarını kullanır. Daraltılmış menü ve giriş başlığı aynı görsellerden kırpılmış maskotu gösterir.

Güncel marka görselleri `güncel siyah.png` ve `güncel beyaz.png` kaynaklarından üretilir; görsellerdeki maskot/yazı oranı korunur. Önceki logo içerikleri aynı dosya yollarında yenileriyle değiştirilir; eski `logo.png`, `logo_sm.png`, `basket.png` ve iki eski maskot dosyası public dizininden kaldırılmıştır. Giriş ekranı da panelin hash'li maskot görselini kullanır.

Cache boşken panel geçişi, ekran kodunu ve gerekli GET isteğini aynı anda başlatır; panel aynı bekleyen yanıtı kullanır. Menü üzerinde pointer/focus/touch niyeti yalnızca ilgili ekranın kodunu önden yükler, özel veri istemez. İlk modül yüklemesi panelin kendi yükleme durumuyla gösterilir; hazır modüller dış Suspense sınırında yeniden bekletilmez. Ürün listesi, ödeme ayarları ve genel bakış GET yollarındaki tekrarlanan mağaza sorguları kaldırılmıştır; taze oturum ve sahiplik kontrolleri korunur.

Yerel derlenmiş UI ve izole native Worker üzerinde, aynı 150 ms ağ gecikmesi, 200.000 bayt/sn indirme, 4 kat CPU yavaşlatma ve kapalı tarayıcı önbelleğiyle üçer koşu ölçüldü. Her geçiş öncesinde yeni dashboard belgesi açılarak panel cache'i temizlendi; önceden hover yapılmadı. İlk geçiş ortancaları Ürünler için 1.047 → 635 ms, Siparişler için 701 → 352 ms, Bağlantı ve yayın için 863 → 551 ms, Ödemeler için 1.022 → 706 ms, Mağaza ayarları için 723 → 576 ms oldu. Kod hover ile önceden yüklendiğinde fakat ürün verisi cache'de değilken tek örnekte ürün tablosu 210 ms'de açıldı. Bunlar yerel laboratuvar sonuçlarıdır; Cloudflare gecikmesini veya gerçek kullanıcı yüzdeliklerini temsil etmez.

Yalnızca izole Cloudflare demo Worker'ı, mevcut D1'in ENAM bölgesine yakın `aws:us-east-1` placement kullanır. Hash'li JS/CSS/font dosyaları Worker'a uğramadan edge üzerinden sunulur; API, geliştirme ve uygulama giriş rotaları Worker kontrolünde kalır. Asset güvenlik başlıkları `_headers` ile korunur. Production yapılandırması değişmez.

Cloudflare demo ölçümleri 150 ms gecikme, 200.000 bayt/sn indirme, 4 kat CPU yavaşlatma ve kapalı tarayıcı önbelleğiyle yapıldı. Son giriş karşılaştırmasında OTP doğrulama yanıtından dashboard metriklerinin görünmesine kadar süre 4,66 sn'den 0,65 sn'ye; demo giriş düğmesinden tüm akış 17,36 sn'den 2,10 sn'ye indi. Giriş aynı HTML belgesinde tamamlandı ve doğrulamadan sonra yalnızca `/api/workspace` istendi. Oturum açık tam sayfa yenilemesinde üç koşunun ortancası 3,17 sn'den 2,97 sn'ye indi; soğuk yüklemede JS indirme/çalıştırma maliyeti sürüyor. Önceki panel-geçiş ölçümünde genel bakış 38 ms, ürünler 81 ms sürdü. Bunlar tek istemcinin laboratuvar ölçümleridir; gerçek kullanıcı yüzdelikleri veya her bağlantı için garanti değildir.

Current implementation status, verified evidence, and the remaining staging/provider acceptance steps are recorded in the English [AI handoff report](docs/ai-handoff.md).

## Ajan hafızası

[OptMem](https://github.com/VictorTaelin/OptMem), kodlama ajanının proje kararlarını ve doğrulanmış sonuçları oturumlar arasında saklar. Uygulama, Worker ve müşteri veritabanıyla bağlantısı yoktur.

Ön koşullar Bun ve [uv](https://docs.astral.sh/uv/getting-started/installation/). `uv`, ilk çalıştırmada Python 3.12 bulunmuyorsa indirir; ek Python paketi gerekmez. Windows üzerinde WSL gerekmeden çalışır.

```sh
bun run memo init
bun run memo wake
bun run memo note "Kalıcı proje kararı veya doğrulanmış sonuç"
bun run memo recall "karar|sonuç"
```

`init` yeni clone için bir kez çalıştırılır; yeniden çalıştırmak mevcut kayıtları silmez. Ajan kullanım kuralları `AGENTS.md` içindedir. `note` sıkıştırma isterse yazdırdığı `bun run memo nap <lo>-<hi> "<özet>"` komutunu uygulayın. `zoom <lo>-<hi>` özetin alt kayıtlarını açar; `config` okuma bütçesini gösterir.

Araç `.optmem/memo` içinde upstream `1fb164cf39028047781f72ac3bb1e5a691c1dcb0` sürümüne sabitlenmiştir. `.optmem/run.py`, hafızayı her zaman bu checkout'un `.optmem/memory/` dizinine yönlendirir; dışarıdaki `MEMORY_DIR` değerini kullanmaz. Güncelleme için yeni upstream sürümünü inceleyip yalnızca araç dosyasını değiştirin; hafıza dizinini değiştirmeyin.

Hafıza Git dışında kalır, clone ile taşınmaz ve şifrelenmez. API anahtarı, parola, token veya müşteri bilgisi kaydetmeyin. Yedek alırken tüm ajan yazımlarını durdurup `.optmem/memory/` dizininin tamamını kopyalayın.

## Workspace sahipliği ve komutlar

Altı workspace vardır:

| Sahip | Sorumluluk |
| --- | --- |
| `apps/web` / `@sepetkit/web` | Dashboard, auth ve checkout tarayıcı arayüzü; `apps/web/vite.config.ts` ve `apps/web/public/` |
| `apps/landing` / `@sepetkit/landing` | Türkçe tanıtım sayfası; bağımsız React/Vite girişi, stiller, fontlar ve `/landing/` altında sunulan görseller |
| `apps/api` / `@sepetkit/api` | Worker HTTP sınırı, auth, katalog, ödeme, e-posta ve D1 schema |
| `packages/contracts` / `@sepetkit/contracts` | Sunucu ve tarayıcı arasında nötr DTO, protokol, tarih ve sepet görünümü kaynakları |
| `packages/embed` / `@sepetkit/embed` | Merchant embed betiği ve sepet renderer |
| `packages/integration` / `@sepetkit/integration` | Yerel demo host'u, native kabul araçları, workspace kontrolü ve asset birleştirme |

Root aynı-origin Worker deployment'ını, üretim D1 kimliklerini, `drizzle/` migration geçmişini ve altyapı yapılandırmasını korur. API ve web aynı Worker'da sunulur; kalıcı demo ayrı Worker ve D1 kullanır. Paketler yalnızca manifest'te tek tek belirtilen kaynak export'larını paylaşır; wildcard, barrel veya library `dist` export'u yoktur. API'nin dokuz `tooling/*` export'u tarayıcıda kapalı, Node için açıktır; web ve integration kaynak export etmez.

`bun install --frozen-lockfile`, Bun 1.4.2 ve `bunfig.toml` içindeki isolated linker ile mevcut lockfile'ı kullanır. Isolated kurulum bir güvenlik sınırı değildir. `bun run workspace:check`, workspace manifest'lerini, sonlu export'ları, doğrudan bağımlılık sahipliğini ve runtime/type-only import yönlerini denetler. `bun run typecheck` önce bu kontrolü çalıştırır; tüm workspace testleri için `bun run test` kullanın.

`bun run build`, web çıktısını `apps/web/dist/`, landing çıktısını `apps/landing/dist/`, embed çıktısını `packages/embed/dist/` içinde üretir. Root assembler bunları `dist/` altında birleştirir; landing dosyaları `dist/landing/` altında kalır. `/embed.js?v=2`, `/cart-appearance.js?v=2`, `/cart-view.js?v=2` ve `/fonts/*` adresleri değişmez. Source-only bağımlılıklar `topo` görevleriyle transitif olarak cache anahtarlarına dahil edilir.

Turbo strict environment kullanır; yerel cache `.turbo/cache` içindedir ve remote cache kapalıdır. Build görevleri yalnızca `NODE_ENV`, testler yalnızca `TZ` environment girdisini bildirir; framework inference kapalıdır. Secret'lar, D1, anahtarlar ve receipt state'i cache girdisi veya çıktısı değildir. Native Worker dry run/kabul ve demo bundle/kabul görevleri cache kullanmaz. Gerçek dev host'u Turbo dışında başlar ve `LOCAL_DEMO_PORT` değerini korur; manuel state, migration ve altyapı komutları da cache dışındadır.

Landing, dashboard paketini veya stillerini içe aktarmaz. `/landing` ve `/landing/` tanıtım sayfasını açar; oturumu kapalı ziyaretçiler `/` adresinden buraya yönlendirilir. Oturumu açık kullanıcılar `/` üzerinden dashboard'a devam eder. `bun run dev` iki Vite uygulamasını aynı host üzerinde ayrı HMR bağlantılarıyla sunar. Yalnızca landing üzerinde çalışmak için `bun run --cwd apps/landing vite` kullanın; giriş ve kayıt bağlantılarını doğrulamak için tam yerel host'u açın.

## Yerel geliştirme

```sh
bun install --frozen-lockfile
```

```sh
bun run dev
```

Normal startup clears the visible terminal and centers the original-size mascot ASCII art in a full-height layout, with “SepetKit · Local development” and the local URL centered underneath. Redirected output stays plain, without terminal-clearing escapes or screen padding. Successful build output and Vite informational logs are hidden; a failed build prints its captured diagnostics and exits without starting the host. Runtime warnings and errors remain visible. Run `bun run dev:bundle` separately for full build logs. Bun's `[run] silent` setting also hides script-command echoes without hiding command output.

`http://127.0.0.1:8787` üzerinde hazır yerel demo açılır: Sade vitrininin dört ürünü, mevcut `.add-button` eşlemeleri ve doğrulanmış yerel site. Ödeme bağlantısı kurulum şartı değildir. Otomatik giriş yapılmaz. Yalnızca `/login` sayfasındaki küçük demo kutusunda `melike@sepetkit.com` görünür; “Demoyu dene” e-postayı ve doğrulama kodunu adım adım doldurup normal OTP isteği/doğrulamasıyla gerçek Better Auth oturumu açar. Masaüstünde kutu sağ alttadır; dar veya kısa ekranlarda formun altında kalır. `/dev/store` gerçek embed betiğini, `/dev/inbox` simüle edilmiş e-postaları gösterir. Ödeme başlatma ve simülatör çerçeveleri kullanım dışıdır; eski siparişler korunur.

Yerel ve hosted simülatörler sabit demo kullanıcı kimliğini `DEMO_ACCOUNT_ID` olarak API'ye verir. Demo davranışı yalnızca mağaza sahibi bu kimlikle eşleştiğinde, ortam production olmadığında ve `ALLOW_LIVE_PAYMENTS=0` olduğunda açılır. Genel bakış, satış geçmişi, sipariş listesi ve ayrıntı yanıtlarındaki `demoMode` alanı geçmiş kayıtların panel görünümünü belirler. Siparişin `isTest` kaydı ve imzalı ödeme doğrulaması değişmez. Checkout ve sağlayıcı çerçeveleri yeni işlem başlatmaz.

Yerel demo, `localhost` üzerinden açılan sayfaları aynı porttaki `127.0.0.1` adresine yönlendirir. Böylece panel ve demo sitesi aynı origin üzerinde kalır; editör penceresi cross-site engeline takılmaz. API origin, capability ve cross-site kontrolleri korunur.

`/dev/store`, [Sade sitesinden](https://sade-ecommerce-demo.alsokaan.workers.dev/) 9 Ekim 2026 tarihinde alınan HTML görüntüsünü yerel SepetKit ile sunar; canlı senkronizasyon değildir. Özgün ürün düğmeleri ve düzeni korunur. Özgün CSS ve beş vitrin görseli `apps/web/public/demo-store/` altında saklanır ve aynı origin'deki `/demo-store/` yolundan sunulur; dış Sade servisi kapalı olsa da stil ve görseller yüklenir. Google Fonts erişilemezse sistem fontu kullanılır. Yerel Vite, production asset paketi ve hosted demo build'i aynı dosyaları içerir. Production SDK kurulumu ve dışarıdaki site değiştirilmez.

Eski yerel demo kurulumu ilk yeniden başlatmada Sade kataloğuna geçirilir. Eski ürünler, siparişler, profil, ödeme kimliği ve sepet görünümü korunur; geçerli sahip eşlemeleri yeni varsayılanlardan önce gelir. Arşivlenen ürünlerin geçersiz taslak eşlemeleri kaldırılır, ürün kayıtları ve canlı belge korunur. Önceden bekleyen taslak varsa otomatik yayın yapılmaz: ürün ve düğme eşlemelerini panelden yayınlayın. Geçiş tamamlandıktan sonraki yeniden başlatmalar yeniden tohumlama veya yayın yapmaz.

Demo vitrininin **Sepetim** düğmesini kullanmak için **Siteyi düzenle → Siteyi aç ve düzenle → Buton eşle → Sepet butonunu eşle** akışını tamamlayın, mevcut düğmeyi seçin, taslağı kaydedin ve yayın onayını tamamlayın. Mevcut demo mağazalarının sepet eşlemeleri kendiliğinden oluşturulmaz veya yayınlanmaz. Eski veri geçişi ve sonraki yeniden başlatmalar kaydedilmiş sepet butonu eşlemelerini korur.

Demo girişi önce e-postayı karakter başına 30–54 ms aralıklarla yazar, ardından e-postayı ve kodu normal OTP uçlarıyla doğrular. Buton yazım ve ağ işlemi boyunca meşguldür; sayfadan çıkıldığında yazım iptal edilir. Azaltılmış hareket tercihinde e-posta anında doldurulur ve doğrulama ekranının geçiş animasyonu çalışmaz.

Dashboard UI, aynı portta Vite geliştirme middleware'i üzerinden kaynak dosyalardan sunulur. CSS değişiklikleri HMR ile, TS/TSX değişiklikleri uygun component sınırlarında React Fast Refresh ile uygulanır; giriş modülü gibi sınırların dışında tarayıcı otomatik yenilenir. UI düzenlerken yeniden build veya sunucu restart gerekmez. Demo API, oturum ve veritabanı aynı çalışan Worker üzerinde korunur. Worker/backend kodu veya demo host betikleri değiştiğinde `bun run dev` sürecini yeniden başlatın; `dev:strict` derlenmiş frontend kullanmaya devam eder.

Etkileşimli demo host'u `/embed.js`, `/cart-appearance.js` ve `/cart-view.js` dosyalarını her istekte güncel `dist/` çıktısından okur. `bun run build` çalışırken eski Miniflare asset manifest'ine bağlı kalmaz; build tamamlandıktan sonra editör yeniden açılabilir. Bu üç public dosya için sınırlı GET/HEAD sunumu kullanılır; API, origin/yetki sınırları ve production Worker asset sunumu değişmez.

Demo `.dev.vars` okumaz; gerçek PayTR veya Resend çağrısı yapmaz. Node/tsx host'u yalnızca loopback üzerinde çalışır ve normal Worker paketinin dışındadır. Yerel yetki bellekte tutulur; hosted Worker üzerinde `APP_ENV=local` bile demo uçlarını açmaz. Checkout kart/alıcı bilgisi toplamaz ve sipariş oluşturmaz; sepet değişmeden kalır.

Veri ve üretilen yerel anahtarlar Git dışında kalan `.wrangler/local-demo/` içinde yeniden başlatmalar arasında korunur; mevcut `.wrangler/state/` verisi değiştirilmez. Aynı veri dizini aynı origin/port ile kullanılmalıdır. `LOCAL_DEMO_PORT` ilk başlatmada farklı port seçebilir. `bun run dev:check` ayrı, geçici veriyle oturum, origin/yetki sınırı, yayın, ödeme başlatma yasağı, e-posta ve yeniden başlatma kabulünü çalıştırır.

Development mode also supports custom HTTP/HTTPS hosts and reverse proxies such as ngrok. The login demo card is enabled by Vite development mode and the demo host's runtime capability, not a loopback browser hostname. The host uses `X-Forwarded-Host` / `X-Forwarded-Proto`, with browser Origin/Referer fallback, to return the public origin. After same-origin browser metadata checks, it normalizes private API Origin/Referer and the upstream URL to the internal `AUTH_ORIGIN`, so Better Auth accepts proxied demo login without widening production trusted origins. Capability checks, cross-site denial and disabled live payments remain in place. The listener stays on `127.0.0.1`; a public tunnel exposes the seeded demo and simulated inbox, so do not tunnel sensitive local data.

### Gerçek sağlayıcılı, manuel yerel geliştirme

Simüle edilmiş sağlayıcılar yerine gerçek sağlayıcılar ve manuel onay akışları için `bun run dev:strict` kullanın. Bu komut yerel D1 migration'larını uygular, frontend'i derler ve Wrangler Worker'ını `http://127.0.0.1:8787` üzerinde başlatır. Aynı porttaki demo sürecini önce durdurun.

`.dev.vars.example` dosyasını `.dev.vars` olarak kopyalayın ve yer tutucuları gerçek değerlerle değiştirin. Mevcut secret dosyalarının üzerine yazmayın. `BETTER_AUTH_SECRET` en az 32 karakter; `PAYMENT_CREDENTIALS_ENCRYPTION_KEY` base64 kodlu 32 rastgele byte olmalıdır. Secret üretirken terminale değer yazdırmak yerine doğrudan Git dışında kalan dosyaya kaydedin. `.dev.vars`, `.env`, `.wrangler/` ve derleme çıktıları Git dışında tutulur.

Yerel örnek `RESEND_FROM_EMAIL=onboarding@resend.dev` kullanır. Bu deneme göndericisi yalnızca Resend hesabınıza bağlı e-posta adresine gönderim yapabilir; diğer merchant ve müşteri adresleri için doğrulanmış gönderici domain'i gerekir. API anahtarının kaydedilmiş olması geçerlilik veya teslimat kanıtı değildir. Eksik veya reddedilen gönderim `503 DELIVERY_UNAVAILABLE` verir; başarılı HTTP yanıtı gelen kutusuna teslimat garantisi değildir. Bkz. [Resend deneme domain'i sınırı](https://resend.com/docs/knowledge-base/403-error-resend-dev-domain).

Manuel modda `/api/auth/get-session` isteği `503 configuration_error` döndürüyorsa `.dev.vars` içindeki auth secret'ını kontrol edin; dosya clone ile taşınmaz. Dosyayı hazırladıktan sonra `bun run dev:strict` sürecini yeniden başlatın. OTP göndermek için gerçek `RESEND_API_KEY` gerekir. Mevcut veritabanını taşıyorsanız önceki encryption key ve key-version değerlerini koruyun.

Yerel secret dosyasında `APP_ENV=local`, `AUTH_ORIGIN=http://127.0.0.1:8787` ve `ALLOW_LIVE_PAYMENTS=0` kullanın. Uygulama ödeme sınırı `apps/api/src/payment-policy.ts` içinde kapalıdır; `APP_ENV` veya `ALLOW_LIVE_PAYMENTS` değiştirmek bu sınırı açmaz. Alttaki sağlayıcı kodunun canlı ödeme opt-in denetimi ayrıca korunur.

Eski hesap taşımasını denemek için yalnızca manuel yerel modda `LOCAL_TEST_ACCOUNT=1` ve `bun run seed:local` kullanın. `test/test` hesabı normal parola girişinde değil, eski hesap taşıma akışında kullanılabilir. Üretimde flag `0` kalır; bu zayıf credential üretim verisine eklenmez.

## Giriş ve hesap

- Altı rakamlı OTP beş dakika geçerlidir; en fazla üç yanlış deneme ve 60 saniye yeniden gönderim beklemesi vardır. E-posta trim edilip küçük harfe çevrilir.
- Giriş ve kayıt tek `/login` ekranıdır; `/register` aynı ekrana yönlenir. Kullanıcı e-postasını ve altı haneli kodunu girer; mevcut hesap doğrudan giriş yapar. Yalnızca yeni kullanıcıya doğru kod doğrulandıktan sonra ad soyad sorulur. Hesap ve oturum yeni kullanıcının 2–80 karakterlik adıyla son kod doğrulamasında oluşturulur. Hesap varlığı, geçerli mailbox kodu kanıtlanmadan eksik-ad hatasıyla açığa çıkarılmaz; kodun süre ve deneme sınırları korunur.
- Süreli e-posta challenge'ı sessionStorage içinde saklanır; ad ve doğrulanmış kod yalnızca bellekte tutulur. Ad adımında sayfa yenilenirse kod yeniden girilir; süre dolarsa yeni kod istenir. Başarılı girişte challenge oturum yenilenmeden önce silinir.
- D1 oturumları yedi günlüktür. Cookie `HttpOnly`, `SameSite=Lax`, HTTPS üzerinde `Secure`; cookie cache kapalıdır. Oturum token'ı localStorage'a yazılmaz.
- Eski `@accounts.invalid` hesapları otomatik birleştirilmez. Eski kullanıcı adı/parolasıyla taze sahiplik kanıtı ve yeni mailbox OTP gerekir. Kullanıcı kimliği ve mağazaları korunur; başka hesaba ait e-posta devralınmaz.
- Ortak giriş ekranında eski kullanıcı adı hesabını taşıma seçeneği yoktur; yalnızca e-posta OTP akışı kullanılır. Hesap ayarlarındaki eski hesaba e-posta bağlama işlemi korunur.
- Normal e-posta değişikliği mevcut ve yeni adresin kodlarını gerektirir. Mevcut kod request adımından da yeniden gönderilebilir. Yeni enrollment eskisini geçersiz kılar; SQL admission aynı aktif grant'i atomik denetler. Başarılı değişiklik eski oturumları ve editör yetkilerini iptal eder.
- E-posta değişikliği isteği reddedildiğinde alanlar düzeltilebilir kalır, fakat yeniden gönderim 60 saniye bekler. Bu bekleme, hemen düzeltilen isteğin sunucu throttle'ına takılıp teslim edilmemiş bir kod adımına ilerlemesini engeller.
- Raw Better Auth HTTP yüzeyi yalnızca `get-session` ve `sign-out` ile sınırlıdır. Genel password login/register endpoint'i yoktur.

## Merchant akışı

Yeni hesap doğrulandıktan sonra `/` açılır. Bekleyen personel daveti varsa önce **Davetler** gösterilir. Davet kabul eden personel, mağaza kurmadan yetkili olduğu mağazanın operasyon ekranlarına geçer; hesabın `onboarding_completed_at` alanı değiştirilmez. Sahip olarak ilk mağazasını kuran kullanıcı için kurulum bitene kadar normal menü ve dashboard içeriği gösterilmez. Ortadaki iki adımlı ekran önce mağaza adı, web sitesi ve para birimini alır, ardından siteye eklenecek kodu ve bağlantı kontrolünü gösterir. Bağlantı doğrulandıktan sonra **Kurulumu tamamla** ile normal dashboard açılır. Sayfa yenilendiğinde kaydedilmiş mağazadan ikinci adıma devam edilir.

Site entegrasyonu adımındaki **Mağaza bilgilerine dön**, kayıtlı mağazanın bilgilerini doldurarak ilk adımı yeniden açar. **Kaydet ve devam et** aynı mağazayı günceller; ikinci mağaza oluşturmaz. Site kaynağı değişirse mevcut onay ekranı gösterilir, bağlantı doğrulaması sıfırlanır ve güncel yerleştirme koduyla entegrasyon yeniden doğrulanır. Her iki adımda **Çıkış yap** bulunur; kaydedilmemiş değişiklik varsa çıkış onayında uyarılır, vazgeçilirse girdiler korunur. Kaydetme veya bağlantı testi sürerken çıkış ve geri dönüş engellenir.

Tamamlanma kullanıcı hesabındaki `onboarding_completed_at` alanında saklanır. Site adresinin değiştirilmesi veya başka mağaza eklenmesi ilk kayıt kurulumunu yeniden açmaz. `0014_user_onboarding.sql`, mevcut owner mağazası olan kullanıcıları bu yeni kurulumdan muaf tutar. Bu muafiyet site bağlantısının doğrulandığı anlamına gelmez. Saat dilimi ve hukuki bağlantılar genel ayarlardan düzenlenir.

1. Mağaza adı, HTTPS website, TRY/USD/EUR para birimi ve IANA saat dilimini kaydedin. Varsayılan saat dilimi `Europe/Istanbul` olur. Sipariş kayıtları UTC, dashboard tarihleri ve gün filtreleri mağazanın saat dilimindedir. Bir hesap birden fazla mağazada sahip veya personel olabilir; yetki seçili mağazanın güncel üyeliği ve oturumdan türetilir.
2. Verilen sürümlü script'i sitenin kapanış `</body>` etiketinden önce ekleyin. Sitenizi açıp bağlantıyı doğrulayın. Eski script sinyali dashboard'da güncelleme uyarısı gösterir.
3. Dashboard'da ürün ekleyin; fiyatları integer küçük para biriminde saklayın. Liste sunucuda sayfalanır ve aranır; tüm katalog tarayıcıya yüklenmez.
4. Dashboard'da **Siteyi düzenle** seçeneğine basın. Kayıtlı mağaza siteniz ayrı pencerede açılır. Alttaki floating dock'tan **Butonları eşle** aracını açın. Ürün seçip **Ürün butonu seç** ile mevcut satın alma düğmesini eşleyin. **Sepet butonu seç** ile sitenizdeki mevcut sepet düğmesini eşleyin. Sepet eşlemesi için ürün gerekmez. Birden fazla sepet düğmesini ayrı ayrı eşleyebilirsiniz. Listedeki **Başka buton seç** ve **Eşlemeyi kaldır** eylemleri her iki eşleme türü için çalışır. Eşlemeler pathname ve tekil CSS seçicisine bağlıdır. iframe ve shadow-root içindeki merchant düğmeleri desteklenmez. Paneli kapatıp açmak kaydedilmemiş eşlemeleri silmez.

   Floating dock, [Arc Floating Button Group](https://uiarc.dev/components/floating-button-group) tasarım ve etkileşimlerinin bağımsız Shadow DOM uyarlamasıdır; merchant sitesine React yüklemez. Tab ile tek duraktan girilir; sol/sağ oklar araçlar arasında, Home/End ilk/son araca geçer. Enter/Space aracı çalıştırır; Escape açık aracı kapatır. Hareket azaltma tercihi desteklenir.

   Alt bardaki mavi **Değişiklikleri kaydet** düğmesi yalnızca kaydedilmemiş eşleme değişiklikleri varken görünür. Başarılı kayıttan sonra düğme ve yanındaki ayırıcı gizlenir; kayıt hatasında değişiklikler ve düğme korunur. Bu işlem taslağı kaydeder, canlıya yayınlamaz. Eşleme ekranını kapatmak için **Daralt** veya Escape kullanılır.
5. Taslak revizyonunu açıkça onaylayarak yayınlayın. Ürünler, eşlemeler ve mağaza metadata'sı aynı D1 batch ile atomik canlı sürüme geçer. Site yayın eylemi de tüm bu taslağı yayınlar; ayrı bir ürün-yayınlama garantisi vermez.
6. Sepeti ürün ekleme, adet değiştirme ve kaldırma işlemleriyle kontrol edin. Ödeme bağlantısı kurulum için gerekmez; katalog yayını ödemeleri açmaz.
7. Ödemeler ekranı ve checkout, “Ödemeler şu anda kullanım dışı” durumunu gösterir. Eski siparişlerin ayrıntıları ve kayıtlı ödeme durumları salt okunur ödeme geçmişi olarak korunur.

Ürün arşivleme eski siparişleri veya mevcut canlı snapshot'ı değiştirmez. Değişiklik sonraki yayınla görünür olur. Store/account silme işlemi sunulmaz; business kayıtlarını silen veya çalışmayan sahte bir kontrol yoktur. Para birimi değiştirmek döviz dönüşümü yapmaz; yayın öncesinde fiyatları gözden geçirin.

Genel ayarlarda kendi gizlilik, satış/kullanım ve iptal/iade metinlerinizin HTTPS bağlantılarını kaydedebilirsiniz. SepetKit hukuki metin üretmez. Checkout, bağlantıları installation token ve güncel yayın/site revizyonlarıyla korunan `POST /api/public/checkout/context` yanıtından alır. URL fragment'inden hukuki metin kabul etmez. Boş bağlantılar gösterilmez; müşteri veri işleme onayı her durumda zorunludur.

Sipariş listesinin `from` UTC millisecond alt sınırı dahil, `to` üst sınırı hariçtir. Dashboard her iki seçilmiş yerel günü kapsayacak sınırları hesaplar. Yaz saati geçişinde bir günü sabit 24 saat saymaz.

### Ekip ve personel davetleri

Mağaza sahibi **Ekip → Personel davet et** ile e-posta adresi girer. Davet yedi gün geçerlidir. Alıcı normal `/login` ekranından aynı e-postasını OTP ile doğrular ve **Davetler** bölümünde açıkça kabul eder veya reddeder. E-posta bağlantısı erişim anahtarı değildir; giriş yapmak tek başına mağaza erişimi vermez.

| İşlem | Sahip | Personel |
| --- | --- | --- |
| Genel bakış, satış özeti, ürün taslağı, sipariş okuma ve uygun siparişi tamamlama | Evet | Evet |
| Ekip, mağaza/site ayarları, eşleme, yayın, önizleme ve ödeme yönetimi | Evet | Hayır |
| İşlem geçmişi | Tam geçmiş | Ürün, ödeme sonucu ve sipariş tamamlama |

Sahip, bekleyen daveti iptal edebilir veya 60 saniye sonra yeniden gönderebilir. Süresi dolan davet için yeni davet gerekir. Gönderim durumu alıcının kabulünden ayrıdır; e-posta gönderilemese de davet eşleşen doğrulanmış hesabın gelen kutusunda kalır. Resend sağlayıcı kabulü gerçek inbox teslimi garantisi değildir.

**Erişimi kaldır**, yalnızca bu mağazanın personel üyeliğini siler. Sonraki API okumaları ve yazmaları aynı oturumda da reddedilir; diğer mağazalar ve kullanıcı hesabı etkilenmez. Eski kabul isteğini tekrarlamak erişimi geri getirmez. Sahip ekip ekranından çıkarılamaz. Personel ekranı ödeme yapılandırmasını ve gizli anahtar alanlarını almaz; menü, doğrudan bağlantı ve ön yükleme aynı sabit rol politikasını kullanır.

Sahip uçları `/api/merchants/:id/team`, `/team/invitations`, `/team/invitations/:invitationId/resend` ve `/team/members/:userId` altındadır. Alıcı `/api/account/invitations` listesini ve `/:invitationId/accept` veya `/:invitationId/decline` komutunu kullanır. Kabul komutunda rol, kullanıcı veya mağaza seçilemez; güncel doğrulanmış e-posta ve oturum SQL içinde yeniden kontrol edilir.

### Site güven sınırı

Yerel loopback HTTP yalnızca `APP_ENV=local` ve `LOCAL_TEST_ACCOUNT=1` birlikteyken kabul edilir. Origin değişikliği doğrulamayı/yayını sıfırlar, site revizyonunu artırır, eski preview/editör grant'lerini ve eşlemeleri geçersiz kılar; özel ürün kataloğu korunur. Eski origin'e dönmek eski yayını geri getirmez.

Bağlantı kontrolü son dönemdeki origin-bağlı script sinyalini gözlemler; **alan adı sahipliği kanıtı değildir**. Kurulum token'ı sayfada herkese açıktır ve owner/session/buyer yetkisi değildir. Merchant origin'indeki script'ler editöre teslim edilen taslak verisini görebilir; aynı origin bir güven sınırıdır. Popup/opener ve sitenin CSP/COOP kuralları editöre izin vermelidir.

## Entegrasyon, cache ve sepet

Kurulum kodunu dashboard'dan aynen kopyalayın. Script React yüklemez; arayüzü ShadowDOM içinde render eder. Mevcut düğmelerin görünümü korunur. SPA değişimleri sınırlı mutation/delegated-event işleme kullanır; eski istekler iptal edilir.

Canlı yapılandırma `GET /api/embed/read` ile alınır: `merchantId`, `token`, `pathname`, isteğe bağlı en fazla 50 `cartProducts` UUID'si. Yanıt exact-origin CORS ve kapsamlı güçlü ETag kullanır; `private, max-age=0, must-revalidate` cache politikası uygulanır. `If-None-Match` aynı kapsamda `304` alabilir. GET `last_seen_at` değiştirmez. Ayrı `POST /api/embed/seen` sayfa başına sinyal kaydeder ve küçük ACK döndürür; katalog/config okumaz. Yetkili preview POST'u `no-store` kullanır ve cache'e girmez.

Güncel embed sürümü `2` ve kurulum URL'si `/embed.js?v=2` olur. Public config `scriptVersion` ile desteklenen sürümü bildirir; uyumsuz açık sürümde config okunmaz. Heartbeat eski veya eksik sürümü yalnızca teşhis için kaydeder. Sürüm sinyali bağlantı, sahiplik veya ödeme yetkisi değildir. Query sürümü cache yenilemek içindir; geçmiş asset byte'larını sabitleme garantisi vermez.

Ürün adayları yalnızca path eşlemeleri ve sınırlı sepet kimliklerinden alınır; boş path okuması 10.000 ürünün tamamını taramaz. Taslak/live metadata bağımsızdır. Son üç yayın rollback için tutulur; rollback ürünleri, eşlemeleri, mağaza adı ve para birimini tutarlı bir yeni revizyona dönüştürür. Eski revizyonla kayıt/yayın `409` alır; sessiz overwrite yoktur.

`StoreDocument.bindings`, ürün için `{ kind: "existing", id, productId, target }`, sepet açmak için `{ kind: "cart", id, target }` taşır. `target`, `pathname` ve `selector` içerir. Kaydetme komutu iki türü aynı revizyonla, yalnızca geçerli sayfa için değiştirir. Ürün eşlemeleri `catalog_binding` içinde kalır. Sepet eşlemeleri `catalog_state.metadata_json.cartBindings` alanında saklanır. Mevcut metadata snapshot'ları bunları ürünlerle birlikte yayınlar ve geri alır. İlgisiz metadata ve diğer sayfaların eşlemeleri korunur. Site kaynağı değişince taslak düğme eşlemeleri geçersizleşir.

Ziyaretçi sepeti merchant/origin kapsamlı yerel kayıtta yalnızca ürün kimliği ve adedi tutar; owner veya ödeme credential'ı içermez. Ürünler yeniden doğrulanır; checkout fiyatı daima sunucudaki canlı katalogdan gelir. Başarısız/pending ödeme sepeti silmez. `postMessage` tek başına ödeme kanıtı değildir: backend'den paid doğrulanır ve yalnızca ödenmiş snapshot adetleri düşülür.

Sepet görünümü düzenleyicisi kaldırılmıştır. Site düzenleme dock'u **Butonları eşle** ve yalnızca kaydedilmemiş değişiklik varken **Değişiklikleri kaydet** eylemlerini içerir. Ziyaretçi veya taslak sepeti yalnızca sitedeki eşlenmiş sepet düğmesiyle açılır. Eşleme yoksa ya da hedef eksik, devre dışı, birden fazla öğeyle eşleşen veya başka eşlemeyle çakışan bir hedefse bağımsız açıcı gösterilmez. Geçersiz hedeflerde merchant tıklaması devralınmaz. Düğmenin metni, stili ve öznitelikleri değiştirilmez. Kapatma ve Escape, hâlâ kullanılabilir durumdaysa odağı sepeti açan gerçek düğmeye döndürür. Taslak önizlemesi ödeme almaz ve örnek ürün eklemez.

Mevcut mağazaların kayıtlı sepet görünümü ve revizyonu korunur. Ziyaretçi sepeti ve taslak sepeti bu ayarlarla çizilir. Yeni mağazalar varsayılan görünümü kullanır. Eski açıcıya ait alanlar saklı kalır, ancak sitedeki eşlenen düğmeye uygulanmaz. Görünüm düzenleme, kaydetme ve sıfırlama artık yoktur. `/api/merchants/:id/cart-appearance` ve `/api/merchants/:id/editor/appearance-save` uçları `404` döndürür. Görünüm verisi public config ve yetkili editör okumasında kalır. Bu değişiklik veritabanı migration'ı gerektirmez. Güncellemeden önce açılmış editörleri yeniden açın.

Manuel moda ait ayrı website örneği: `http://127.0.0.1:8790/`, ardından `bun run packages/integration/src/demo-merchant.ts <merchant-id> <installation-token>`. Ürünler kataloğa otomatik aktarılmaz. Varsayılan `bun run dev` demosu bu ek komutu gerektirmez.

## Checkout ve ödemeler

Ödemeler tüm çalışma ortamlarında kullanım dışıdır. Sepette ödeme düğmesi devre dışıdır; checkout kart/alıcı formu veya sağlayıcı iframe'i göstermez. Kullanıcıya “Ödemeler şu anda kullanım dışı” durumu sunulur. Ürün, eşleme, yayın, sepet ve geçmiş sipariş işlemleri kullanılabilir.

`paymentInitiationBoundary`, yeni checkout/context, yeniden deneme, ödeme ayarı değişikliği, test siparişi ve yerel/hosted ödeme çerçevesi yollarını gövde okumadan veya sağlayıcı/veritabanı işlemi yapmadan `503 payments_unavailable` ile durdurur. Public embed `checkoutEnabled=false` döndürür. Ödeme ayarları GET, sipariş/status GET ve imzalı callback mevcut kayıtlar için korunur.

PayTR sağlayıcısı, şifreli credential sürümleri, immutable sipariş snapshot'ı ve idempotent admission kodu korunur; yalnızca bağımlılık enjekte edilen alt-seviye test harness'i bu akışı çalıştırabilir. Runtime kapatma sınırı test/production/live flag'leriyle atlanamaz. Yeni ödeme erişimini açmak ayrı ve açık bir kod/ürün kararı gerektirir.

PayTR credential'ları mağaza başına AES-GCM ile şifrelenmiştir. Her mevcut attempt credential ve master-key sürümünü pinler. Geçmiş işlemlerin bildirim adresi platform origin'i + `/api/payments/paytr/callback` olarak korunur; arayüz yeni credential toplamaz.

Callback HMAC, tam `merchant_oid + merchant_salt + status + total_amount` metni üzerinde doğrulanır. Başarılı signed collected total, immutable goods tutarından az olamaz; resmi PayTR akışında surcharge nedeniyle daha yüksek olabilir. Collected total ödeme event'inde, goods tutarı sipariş/revenue hesabında ayrı kalır. `test_mode`, `payment_amount`, `currency` HMAC kapsamı dışındadır: tutarsızlık veto edilir, bu alanlar tek başına ödeme kanıtı değildir. Resmi test callback'i `test_mode=1` taşır; live callback bunu atlayabilir. Test/live mismatch canlı settlement olarak kaydedilmez. Unsigned alanı çıkarma/değiştirme HMAC ile tespit edilemez; pinlenmiş signed initiation mode'u ve provider'ın gerçek callback sözleşmesi birlikte güven sınırıdır.

Success/failure return URL siparişi paid yapmaz. Terminal callback transition, event, audit ve iki receipt işi atomik kaydedilir. Tekrarlanan/çelişkili callback mevcut terminal state'i yeniden açmaz. En fazla beş attempt vardır. Payment ve manuel fulfillment ayrı state'lerdir; demo hesabı dışındaki test siparişleri canlı gelir ve fulfillment dışında kalır.

Buyer status erişimi süreli, ayrı opaque capability gerektirir. Public DTO ödeme durumunu ve gerekli özetleri verir; müşteri PII'si/merchant secret'ı yoktur. Result ekranı mevcut siparişin backend durumunu gösterir; sağlayıcı adresi, iframe veya yeniden ödeme eylemi sunmaz.

## Resend ve operasyon

Resend platform secret'ıdır; PayTR credential'ı merchant'a aittir. Resend dashboard'da gönderici domain'ini doğrulayın, verilen SPF/DKIM DNS kayıtlarını ve domain'in DMARC politikasını uygulayın. Gönderici adı/mailbox doğrulaması gerçek inbox delivery garantisi değildir.

Webhook'u `/api/email/resend/webhook` adresine bağlayıp `RESEND_WEBHOOK_SECRET` değerini server secret olarak ekleyin. `email.sent`, `email.delivered`, `email.delivery_delayed`, `email.bounced`, `email.complained`, `email.failed`, `email.suppressed` event'lerini seçin. Native WebCrypto Svix HMAC'ı bounded ham body ve beş dakikalık timestamp toleransıyla doğrular. Eski/duplicate event receipt state'ini yeniden diriltemez; webhook finansal state'i değiştirmez.

Her doğrulanmış paid sipariş için customer ve merchant job'u vardır; test receipt'leri TEST olarak işaretlenir. Leased outbox aynı provider idempotency key'i ile retry yapar. Resend'in 24 saatlik deduplication penceresi bittikten sonra belirsiz teslimat otomatik tekrar gönderilmez; `held` olarak operatöre bırakılır. Order detail sağlayıcı kabulü, teslimat, bounce/suppression ve held durumlarını ayırır. Resend suppression listesi otomatik aşılmaz. Ham webhook PII'si saklanmaz; provider-id/state/time metadata'sı 30 gün sonra sınırlı batch ile temizlenir.

Beş dakikalık cron ödeme/abandoned-session bakımını ve outbox'ı çalıştırır. Yerel Wrangler cron'u otomatik tetiklemez; kontrollü fixture native `scheduled()` çalıştırır. Business order ve payment audit kayıtları otomatik silinmez.

## API ve güvenlik

- Private API, exact-origin oturum ve SQL yetki kontrolü kullanır. Sahip yönetim uçları `ownerGuard` ile korunur. Ürün, sipariş, genel bakış ve filtrelenmiş geçmiş okumaları ayrı sahip/personel kontrolü kullanır. Davet kabulü güncel doğrulanmış e-posta ve oturumla sınırlıdır.
- Public: embed read/seen ve checkout; exact-origin sınırlaması, payload sınırları, risk bazlı rate limit ve bağımsız buyer capability.
- Provider: PayTR callback ve Resend webhook; provider signature, bounded payload, idempotent state admission. Owner cookie veya browser redirect ödeme kanıtı değildir.

Worker safe error code ve request correlation ID verir; loglara raw body, e-posta, capability veya credential yazılmaz. HTML için CSP, no-referrer, nosniff, framing ve nonlocal HTTPS HSTS uygulanır. Merchant preview nedeniyle frame kaynakları geniştir; bu PayTR-only iframe allowlist olarak sunulmaz. Tema bootstrap'ı same-origin harici dosyadır; arbitrary inline script açılmaz.

## Migration ve deployment

Schema `apps/api/src/db/schema.ts`, migration SQL ve bağlı snapshot'lar `drizzle/` altındadır. `0007` normalized katalog/membership, `0008` commerce immutable trigger/outbox, `0009` unique verification issuance, `0010` privacy-minimized delivery metadata, `0011` merchant-time retry index, `0012` süreli OTP/rate-limit temizlik index'lerini ekler. `0013`, mevcut mağazaları koruyarak saat dilimi, hukuki bağlantı ve son script sürümü alanlarını ekler. Cron business identity/store/order verilerine dokunmadan batch başına en fazla 500 expired verification ve 500 eski temporary rate-limit kaydını temizler. `0009` yalnızca duplicate temporary verification namespace'lerini temizler.

`0016_merchant_staff.sql`, ayrı `merchant_staff_access` ve `merchant_staff_invitation` tablolarını ekler. Mevcut owner üyelik tablosu, sahip kayıtları ve `CHECK(role='owner')` değişmez. Uygulama yayınlanmadan önce bu eklemeli migration hedef D1 üzerinde uygulanmalıdır.

```sh
bun run db:generate
bun run typecheck
bun run test
bun run build
```

Custom SQL trigger'lar ve backfill'ler Drizzle snapshot'ında temsil edilmez. Gelecekte generated SQLite table rebuild'inde immutable trigger'ları ayrıca koruyup gerçek D1 üzerinde doğrulayın. Migration geçmişini değiştirmeyin; üretim öncesi backup/restore ve staging migration kabulü yapın.

### Kalıcı Cloudflare geliştirme demosunu yayınla

Demo adresi: https://sepet-dev.alsokaan.workers.dev. Ayrı `wrangler.hosted-dev.jsonc` dosyasındaki `dev` ortamı `sepet-dev` Worker'ını ve `sepet-dev-db` D1 veritabanını kullanır. Veritabanı kimliği `d6e97609-4a8c-4466-9bbb-a70b5622e8c0` değeridir. Üretim Alchemy yapılandırması ve yerel `wrangler.dev.jsonc` değiştirilmez.

Node 22 ve kilitli Bun bağımlılıkları gerekir. API token'ını güvenli bir environment dosyasından yükleyin; token değerini terminale yazdırmayın. Bu checkout için yeniden yayınlama komutu:

```sh
source /tmp/cf-dev.env
export CLOUDFLARE_ACCOUNT_ID=bb9a023338c336f22ea9e49e4f669c81
PATH="/tmp/sepet-node/node_modules/.bin:$PATH" bun run deploy:dev
```

Token, seçilen hesapta Account Read, Workers Scripts Edit ve D1 Edit yetkilerine sahip olmalıdır. Hesapta workers.dev subdomain'i yoksa Workers Subdomain Edit gerekir. Komut mevcut subdomain'i korur; yalnızca kayıt yoksa `kaanbtw` veya yakın bir varyant kaydeder.

`deploy:dev`, `bun run build:dev` ile ayrı `apps/web/dist-dev/` ve root `dist-dev/` çıktıları üretir. Uygulama migration'larını yalnızca demo D1'e uygular, özel demo entry'sini yayınlar ve auth/encryption secret'larını stdin üzerinden `wrangler secret put --env dev` ile yükler. Runtime hazır olduktan sonra ayrı HMAC ile korunan bootstrap normal merchant API'leri üzerinden yerel demo ile aynı kullanıcıyı, dört Sade ürününü ve mevcut düğme eşlemelerini oluşturur; ödeme ayarı oluşturmaz. Yeniden yayınlama mevcut mağazayı, ürünleri, siparişleri ve anahtarları korur.

`APP_ENV=staging`, `HOSTED_DEMO=1` ve `ALLOW_LIVE_PAYMENTS=0` birlikte zorunludur. `AUTH_ORIGIN` tam yayın adresidir; Better Auth aynı HTTPS origin'i ve secure session cookie'lerini kullanır. PayTR ve Resend yalnızca D1-backed simülatöre gider. `/login` ekranındaki “Demoyu dene” düğmesi normal OTP akışıyla giriş yapar. `/dev/store` mevcut Sade düğmelerini korur. `/dev/inbox` yalnızca sabit demo hesabına gönderilen OTP ve merchant makbuzlarını gösterir; diğer hesapların doğrulama kodlarını yayınlamaz.

Demo herkese açıktır ve sabit demo hesabı paylaşılır. Gerçek müşteri, ödeme veya özel merchant verisi kaydetmeyin. Vitrin CSS'i ve görselleri aynı origin'den yüklenir; Google Fonts isteğe bağlı dış ağ erişimi kullanır. Simülasyon gerçek sağlayıcı kabulü değildir.

Ödeme kapatma değişikliği mevcut `sepet-dev` Worker'ına `960f999e-03a2-4a02-836a-b50f7aaea661` sürümüyle yayınlandı; migration veya secret değişikliği yapılmadı. TypeScript kontrolleri, 111 API ve 10 sepet testi, derleme ve yerel/native/hosted kabulü geçti. Yayında ödeme sayfası masaüstü/mobilde, checkout, landing, embed'in kapalı ödeme durumu ve yedi ödeme yolundaki `503 payments_unavailable` yanıtları kontrol edildi.

Özel `.wrangler/hosted-dev/<account>/deployment-state.json` dosyası 0600 izniyle kalıcı anahtarları ve kaynak kimliklerini saklar. Güvenli yedekleyin; paylaşmayın veya commit etmeyin. Bu dosya kaybolursa komut mevcut uzak kaynakları sahiplenmez ve anahtarları yeniden üretmez. Cloudflare saklanan secret değerlerini geri vermez. Kesilen yayın veya bootstrap kilidi otomatik devralınmaz; kilit temizliği öncesinde eski işlemin durduğunu doğrulayın. Migration, upload ve secret adımları atomik değildir; hata sonrası tamamlanan adımlar korunur.

Native hosted kabulü:

```sh
bun run build:dev
wrangler deploy --config wrangler.hosted-dev.jsonc --env dev --dry-run --outdir .wrangler/hosted-dev-bundle
bun run dev:bundle
bun run check:hosted-dev .wrangler/hosted-dev-bundle/development-worker.js .wrangler/local-demo-bundle/worker.js dist-dev
```

Bu kabul gerçek workerd, D1 ve WebCrypto ile OTP/session, enrollment mail, bootstrap idempotence, origin/capability sınırları, ödeme başlatma/çerçeve yasağı ve üretim entry'sindeki hosted demo route yokluğunu doğrular. Sağlayıcı kodunun callback/snapshot/idempotency kapsamı ayrı enjekte edilen testlerde korunur. Test sağlayıcı ağını tamamen reddeder.


Alchemy için `.env.example` içindeki gerekli değerleri Git dışında `.env` dosyasına koyun. Örneğin güvenli varsayılanı `APP_ENV=local` olduğu için Alchemy kaynak oluşturmadan reddeder. Yalnızca ileride açıkça onaylanmış deployment için Cloudflare OAuth profilini ve ayrı staging ortamını yapılandırın. Alchemy kaynakları yalnızca `staging` veya `production` ortam adını kabul eder; staging'de `ALLOW_LIVE_PAYMENTS=0` kalır ve canlı ödemeler ayrıca sunucuda engellenir. Staging için üretimden ayrı Alchemy stage, D1 ve secret seti kullanın. `PAYMENT_CREDENTIALS_KEY_VERSION` initial default `1` olsa da rotasyonda açıkça artırılmalıdır. Eski anahtarları `PAYMENT_CREDENTIALS_PREVIOUS_KEYS` JSON keyring'inde onlara referans veren credential envelope'ları, pending attempt ve buyer capability'ler kaldığı sürece tutun. Bkz. [ödeme güvenliği](docs/payment-security.md).

`bun run infra:plan` ve `bun run infra:deploy` artık `dev` aşamasını seçer; aşama adı tek başına güvenlik veya deployment onayı değildir. Mevcut local ortam yapılandırması deployment'ı reddeder. Deploy migration ve Worker değişikliklerini uzak kaynaklara uygular; yalnızca ayrı açık onayla çalıştırın. Yerel `wrangler.dev.jsonc` ile üretim deploy yapmayın.

2026-10-05 tarihinde kullanıcı onayıyla mevcut [Sepet Worker](https://sepet-website-prod-mvzt4zuqqi26s3kg.alsokaan.workers.dev) güncellendi; sürüm `25125fee-857f-4d25-b51d-2fbc2209ee03`. Mevcut D1 ve Better Auth secret korundu. Remote SQL yedeği geri yüklenip 13 bekleyen migration yerelde denenerek mevcut hesap kayıtlarının korunduğu doğrulandı; uzak veritabanına tüm 15 migration uygulandı. Alchemy'nin `d1_migrations` tablosu timestamp default'u içermediğinden Wrangler migration komutu uyumsuzdur; kayıt geçmişini değiştirmeden Alchemy'nin mevcut `applyMigrationsWith` yürütücüsü kullanıldı.

Bu yayında `APP_ENV=production`, `ALLOW_LIVE_PAYMENTS=0`, `LOCAL_TEST_ACCOUNT=0`; gerçek para ödemeleri kapalıdır. Worker ve assets Wrangler ile mevcut kaynak üzerine yayınlandı; Alchemy kaynak etiketleri korundu, Alchemy state değiştirilmedi. Sonraki Alchemy güncellemesinde doğru `prod` stage ve uzak secret'larla planı inceleyin; yerel anahtarları uzak auth/encryption anahtarlarının üzerine yazmayın. Bu bilgisayardaki yayın yapılandırması `.wrangler/releases/sepet-release.json`, özel secret kaydı `.wrangler/releases/sepet-secrets.json`, yayın öncesi özel veritabanı yedeği `.wrangler/backups/sepet-before-2026-10-05.sql` içindedir. Secret ve SQL yedeğini paylaşmayın veya commit etmeyin; güvenli yedekleyin.

Yayında giriş ekranı, `get-session` 200 yanıtı ve mevcut build ile frontend/onboarding module hash eşleşmesi doğrulandı. Native Worker/provider-boundary kabulü geçti; gerçek OTP inbox, PayTR ve Resend webhook kabulü yapılmadı. Gönderici hâlâ `onboarding@resend.dev`; diğer alıcılar için doğrulanmış domain ve delivery webhook için gerçek `RESEND_WEBHOOK_SECRET` gerekir.

Aynı gün embed bağlantı sinyalindeki eksik `scriptVersion=2` düzeltildi; bu düzeltmenin Worker sürümü `2fd77989-499f-4506-9cad-296b6c848f1d`. Gerçek script ile izole D1 üzerinde eski sürüm kaydının 2'ye yükseldiği, uyarının kaybolduğu ve bağlantı testinin kurulumu etkinleştirdiği doğrulandı. Yayındaki merchant sitesi açıldığında da sürüm 2 heartbeat'i 200 döndü ve uzak D1 sürüm 2 kaydetti. Mevcut `embed.js?v=2` yerleştirme kodunu değiştirmek gerekmez; merchant sitesini yenileyip dashboard'da bağlantıyı yeniden test edin. Eksik sürüm gönderen gerçek eski script'ler hâlâ sürüm 1 olarak tanınır.

Aynı gün editörün geçerli oturumu küçük sunucu/tarayıcı saat farkıyla reddetmesi düzeltildi; bu düzeltmenin Worker sürümü `8bb5779d-3bf4-4843-bb27-5309f4026fb6`. Grant yanıtı sunucunun `issuedAt` zamanını içerir; relay en fazla 15 dakikalık süreyi bu zamandan doğrular, istek süresini düşer ve popup'a tarayıcı saatine uyarlanmış bitiş zamanı gönderir. İmzalı token'ın sunucudaki bitişi, owner/session ve origin kontrolleri değişmez. Gerçek tarayıcı ve izole Worker/D1 ile 500 ms gerideki saat, ±2 dakika saat farkı, mevcut buton eşleme/kaydetme ve 200 dönen periyodik yetki kontrolleri doğrulandı. Yayındaki frontend/editör/embed hash'leri build ile eşleşti; gerçek merchant popup'ının doğru origin/source ile `hello` göndermesi ve opener'ı koruması gözlendi. Kullanıcının canlı oturumuyla editör yetkilendirmesi otomasyon erişimi olmadığı için sınanmadı. Eski editör penceresini kapatıp dashboard'ı yenileyerek yeniden açın; embed kodu, migration veya secret değişikliği gerekmez.

Aynı gün Sepet görünümü önizlemesinden başka sayfaya geçerken oluşan ekran çökmesi düzeltildi; güncel Worker sürümü `c4568d1a-1e66-4a23-9cf2-29f532e84950`. Kaldırılan iframe belgesinin `defaultView` değeri `null` olur; cart controller artık listener'ı bağladığı pencereyi başlangıçta tutar ve temizliği aynı hedefte yapar. Regresyon testi düzeltme öncesinde aynı hatayla başarısız oldu; düzeltme sonrası tüm 99 test, typecheck ve build geçti. Gerçek tarayıcıda önizleme sepeti kullanılarak 9 sayfa arasında 27 geçiş konsol hatası olmadan tamamlandı. Yayındaki cart/önizleme/app dosyaları build ile eşleşti; canlı `cart-view.js` ile gerçek iframe kaldırıldıktan sonra temizlik, boşalan arayüz ve kapalı controller'ın yeniden ürün eklememesi ayrıca doğrulandı. Kullanıcının canlı hesabıyla gezinme sınanmadı; oturumlu gezinme kabulü izole D1 üzerinde yapıldı. Dashboard'ı yenileyin; migration, secret veya embed kodu değişikliği gerekmez.

Birleşik site editörü kullanıcı onayıyla mevcut Worker'a yayınlandı; güncel sürüm `8bd15ac0-9054-4359-a520-510ec571e143`. Yayın öncesinde typecheck, 99 test, build ve Wrangler dry run geçti. Canlı giriş ekranı tarayıcı hatası olmadan açıldı. HTML, uygulama JS/CSS, embed ve sepet renderer dosyaları yerel build ile SHA-256 eşleşti. Oturumsuz session okuması 200/null, merchant erişimi 401 döndü. Canlı hesaba giriş yapılarak dock düzenleme denenmedi; editör davranışı önceki yerel Worker/D1 tarayıcı kabulünde doğrulandı. D1, secret'lar ve kapalı canlı ödeme ayarı korundu; migration çalıştırılmadı. Kullanıcı bundan sonraki doğrulanmış uygulama değişikliklerinin mevcut canlı Worker'a yayınlanmasına da sürekli onay verdi.

## Gerçek runtime kabulü

Yerel Worker çalışırken:

```sh
bun run check:editor
bun run check:cart-appearance
```

Bu komutlar gerçek Wrangler/D1 signed oturumlarla tenant/session/CAS/draft-live/origin/logout/config cache davranışını çalıştırır. `check:cart-appearance`, korunmuş görünüm okumalarını, preview cache sınırlarını ve eşleme yayınını doğrular. Kaldırılmış görünüm yazmalarının `404` dönmesini ve mevcut kayıtları değiştirmemesini `check:worker` doğrular. Araçlar rastgele test kullanıcıları oluşturur; secret veya parola yazdırmaz.

Node 24 ve derlenmiş native Worker kabulü:

```sh
bun run check:worker
# Tarayıcı fixture'ı için, aynı dry-run bundle ile:
node --import tsx packages/integration/src/check-worker.ts .wrangler/smoke/worker.js --serve
```

`--dry-run` deployment değildir. Native kabul, runtime ödeme uçlarının `503 payments_unavailable` döndürdüğünü, sipariş/attempt/credential sayılarının değişmediğini ve sağlayıcı çağrılmadığını doğrular. Ayrı enjekte edilmiş commerce harness'i mevcut sağlayıcı, muhasebe, callback, fulfillment, retry ve immutable snapshot kapsamını aynı geçici D1 üzerinde çalıştırır; bu harness uygulamanın ödeme erişimini açmaz. Auth, katalog, sipariş okumaları, callback ve cron/outbox kontrolleri native Worker üzerinden devam eder. Resend ve PayTR ağ sınırları simüle edilir; beklenmeyen dış trafik reddedilir. Yerel secret dosyaları bu fixture'a aktarılmaz.

`--serve` seçeneği fixture'ı `http://127.0.0.1:8788` üzerinde tarayıcıya açar; bu mod local/test-only'dir ve runtime ödeme başlatma yasağını korur. D1 geçicidir; `.wrangler/smoke/` içindeki OTP/dummy-credential/callback fixture dosyalarını paylaşmayın veya commit etmeyin. Frontend yeniden derlendiyse assets manifest'i yenilemek için fixture'ı yeniden başlatın.

Ekip akışını ayrı geçici native Worker/D1 üzerinde çalıştırın:

```sh
bun run check:team
node --import tsx packages/integration/src/check-team.ts --serve
```

`check:team`, gerçek OTP/ad akışı, e-posta bildirimi, açık kabul, personel ürün/sipariş yetkileri, sahip uçlarının reddi, gönderim hatası/yeniden gönderim, davet son durumları ve aynı oturumda erişim kaldırmayı doğrular. Sağlayıcı ağı simüledir; gerçek e-posta göndermez. `--serve`, `http://127.0.0.1:8796` üzerinde izole tarayıcı fixture'ı açar. Sahip oturumu ve yakalanmış test e-postaları yalnızca Git dışındaki, `0600` izinli `.wrangler/team-browser-proof.json` dosyasındadır. Dosyayı paylaşmayın veya commit etmeyin. `Ctrl-C`, fixture'ın geçici verisini ve bu özel dosyayı temizler.

Tarayıcıda gerçek mapping-only entegrasyon için dashboard'dan mağaza ID'sini ve public `data-sepet-token` değerini alın:

```sh
bun run packages/integration/src/demo-merchant.ts <merchant-id> <data-sepet-token> http://127.0.0.1:8788
```

Demo `8790` üzerinde mevcut iki merchant düğmesi sunar; son argüman yalnızca loopback HTTP platform origin'idir, varsayılan `8787`dir. `--serve` fixture loopback merchant kurulumunu açar; normal native kabul bunu açmaz. Embed, WebCrypto ve `Promise.withResolvers` destekleyen güncel tarayıcı gerektirir; merchant düğmelerine stil veya yeni ürün düğmesi eklemez.

### Troubleshooting ve dış kabul sınırları

- OTP `503`: Resend key/from/domain, provider rejection ve suppression kayıtlarını kontrol edin; secret'ı loglamayın.
- `409` yanıtında eski taslak veya site revizyonunu kontrol edin. Girdileri koruyup taslağı açıkça yeniden yükleyin.
- Embed görünmüyor: origin/site revision/installation token, live publication ve merchant CSP'yi kontrol edin; GET config ile seen ACK'ını karıştırmayın.
- Editör bağlanmıyor: popup/opener, COOP, exact origin ve güncel oturumu kontrol edin.
- Ödeme pending: return URL değil signed callback, pinlenmiş credential/key version, amount/mode tutarlılığı ve provider callback panelini kontrol edin.
- Held e-posta: provider kabulü ile inbox teslimatını ayırın; 24 saat sonrası otomatik resend'i zorlamayın.

Simulated-provider kabulü gerçek PayTR iframe/3DS, merchant hesap aktivasyonu, callback internet erişimi veya gerçek Resend DNS/inbox/bounce teslimatını kanıtlamaz. Bunlar gerçek credential ve staging domain üzerinde ayrıca çalıştırılmalıdır; fixture sonucundan canlı ödeme kabulü iddia edilmez.

Resmi kaynaklar: [PayTR initiation](https://dev.paytr.com/en/iframe-api/iframe-api-1-adim), [PayTR callback](https://dev.paytr.com/en/iframe-api/iframe-api-2-adim), [Resend event'leri](https://resend.com/docs/webhooks/event-types), [Svix native doğrulama](https://docs.svix.com/receiving/verifying-payloads/how-manual).
