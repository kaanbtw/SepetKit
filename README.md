# Sepet

Sepet, mevcut bir web sitesine ürün eşleme ve sepet ekler. Kullanıcı adıyla hesap açılır, mağaza bilgileri kaydedilir ve siteye küçük bir script eklenir. Mağaza sahibi kendi sitesinde ürünleri ve sepete ekleme noktalarını düzenler. Taslak değişiklikler yayınlanana kadar ziyaretçiler mevcut canlı sürümü görür. Checkout, ödeme, stok ve kargo henüz yoktur.

## Yerel geliştirme

```sh
bun install --frozen-lockfile
bun -e "console.log('BETTER_AUTH_SECRET='+crypto.randomUUID()+crypto.randomUUID()+'\nLOCAL_TEST_ACCOUNT=1')" > .dev.vars
bun run dev
```

`http://127.0.0.1:8787` adresini açın. `bun run dev`, Drizzle SQL migration'larını yerel D1 veritabanına uygular, Vite çıktısını üretir ve Cloudflare Worker'ı Wrangler ile yerelde çalıştırır. `.dev.vars` ve `.wrangler/` Git dışında kalır. Başka bir terminalde `bun run seed:local` komutunu çalıştırarak yalnızca yerel D1 üzerinde `test` kullanıcısını `test` şifresiyle oluşturun. Komut tekrar çalıştırıldığında aynı kullanıcıyı çoğaltmaz. Normal kayıt en az sekiz karakterlik şifre ister.

`bun run typecheck` ve `bun run build` kaynakları kontrol eder. Veritabanı şeması değişince `bun run db:generate` ile yeni SQL migration dosyasını üretin. Geçerli şema `src/db/schema.ts` dosyasındadır.

## Mağazayı bağlama

Kayıttan sonra mağaza adını, web sitesi adresini ve TRY, USD veya EUR para birimini seçin. Sayfanın verdiği `<script>` etiketini mağaza HTML'inde kapanış `</body>` etiketinden önce ekleyin. Yeni mağaza `draft` durumundadır. Script arka planda Sepet'e çalışma sinyali gönderir; normal ziyaretçiye sepet arayüzü göstermez. **Bağlantıyı test et** son iki dakikadaki sinyali kontrol eder. Önce mağaza sayfasını açın veya yenileyin. Bağlantıyı doğrulamak mağazayı yayına almaz.

**Önizleme bağlantısı oluştur**, kayıtlı site adresine mağazaya özel bir `commerce_preview` token'ı ekler. Bağlantı 30 dakika geçerlidir; bağlantıya sahip herkes mevcut yayın sürümünü görebilir. İlk ürün yayını öncesinde bu sürüm boş sepettir. Özel ürün ve buton taslağı bu bağlantıyla paylaşılmaz. Yalnızca güvendiğiniz kişilerle paylaşın. Script token'ı adres çubuğundan kaldırır ve süre dolunca önizleme arayüzünü kapatır. Geçersiz veya süresi dolmuş token, mağaza yayında olsa bile sepeti açmaz. Önizleme oluşturmak yayın durumunu değiştirmez.

Kurulumu doğruladıktan sonra **Yayına al** düğmesi mağazayı `live` durumuna geçirir; ürün taslağını yayınlamaz. Sayfayı açan veya yenileyen normal ziyaretçiler mevcut yayın sürümünü görür. Tekrarlanan kurulum yayını ilk yayın zamanını değiştirmez. Ürün taslağı aşağıdaki **Publish Changes** akışıyla ayrıca yayınlanır. Site origin'i değişirse kurulum doğrulaması sıfırlanır, mağaza yeniden taslak olur ve eski önizleme/editör oturumları geçersiz kalır. Özel ürün kataloğu korunur, buton eşlemeleri ve canlı yapılandırma sıfırlanır. Eski origin'e dönmek önceki yayını geri getirmez.

Yerel deneme için site adresi olarak `http://127.0.0.1:8790/` girin. Verilen kodun `data-sepet-merchant` kimliğini ve `data-sepet-token` değerini kullanarak ayrı terminalde `bun run scripts/demo-merchant.ts <mağaza-kimliği> <data-sepet-token>` çalıştırın. **Siteyi aç** düğmesi bu örnek sayfayı açar. Yerel HTTP adresleri yalnızca geliştirme ortamında kabul edilir; canlı mağaza adresi HTTPS olmalıdır.

Kontrol, tarayıcıda son dönemde çalışan script'i gözlemler. Her mağazanın kurulum kodundaki doğrulama değeri, mağaza kimliği ve kayıtlı origin için üretilir; origin değişirse eski kod geçersiz kalır. Kod sayfada herkese açıktır, bu nedenle önceden yayımlanmış bir kod yeniden kullanılarak sahte sinyal gönderilebilir. Kontrol alan adı sahipliğini kanıtlamaz. Sitenin CSP kuralları script veya ağ isteğini engelliyorsa başarısız olur. `verifiedAt` son başarılı kontrolün zamanıdır; kesintisiz çalışmanın garantisi değildir. Aynı mağaza için dakikada 300 sinyal sınırı aşılırsa yeni sayfalarda sepet açılmaz.

`public/test-store.html` statik örnek ürünler gösterir; bu ürünler Sepet kataloğuna otomatik aktarılmaz. Yerel HTTP sunucusunda `?merchant=<mağaza-kimliği>&embedToken=<data-sepet-token>&embedOrigin=http%3A%2F%2F127.0.0.1%3A8787` parametreleriyle kendi kurulumunuzu seçebilirsiniz. Demo script'i yalnızca localhost üzerinde çalışır ve yalnızca sabit yerel Sepet origin'ini yükler. `#buy-button` mevcut buton, `#add-point` yeni buton alanıdır. Dosyayı doğrudan açmak entegrasyonu çalıştırmaz. `scripts/demo-merchant.ts` de aynı iki hedefi sunar.

## Siteyi düzenleme ve ürün yayını

1. Dashboard'u doğrudan ayrı bir sekmede açıp **Siteyi düzenle** düğmesine basın. Başka bir sayfanın iframe'i içindeki dashboard düzenleme başlatamaz veya ürün yayını onaylayamaz. Kayıtlı site yeni pencerede açılır; dashboard'u açık tutun.
2. Sitedeki özel editörde ürün adı ve TRY, USD veya EUR fiyatını girin. Fiyat en fazla iki ondalık basamak içerir ve pozitif olmalıdır.
3. **Mevcut butonu seç** ile bir buton veya bağlantıyı ürüne eşleyin. **Yeni buton için yer seç** ile bir hedefin önüne, arkasına veya içine yeni bir Sepete ekle butonu yerleştirin. Seçim sırasında büyük panel kapanır; küçük seçim araçları görünür. Tab ile hedefe odaklanıp Enter ile de seçebilirsiniz. Escape seçimi iptal eder.
4. **Taslağı kaydet** yalnızca özel taslağı kaydeder. Editördeki sepet taslağı gösterir; normal ziyaretçilerin ürünleri, fiyatları ve düğmeleri değişmez.
5. **Publish Changes** son yerel değişiklikleri kaydeder ve dashboard'da ilgili revizyon için onay açar. Ürünleri, fiyatları ve eşleme sayısını inceleyip **Publish Changes · Sürüm N yayınla** ile onaylayın. Site penceresindeki istek tek başına yayın yapmaz. İlk ürün yayını doğrulanmış kurulumu da yayına alabilir.

Yayın tek D1 işlemiyle kaydedilmiş revizyonun tamamını canlı sürüme kopyalar. Ürünler ve eşlemeler birlikte değişir. Aynı revizyonun tekrar yayını idempotenttir. Başka bir editör taslağı değiştirdiyse eski kayıt/yayın isteği `409` alır; yerel çalışma otomatik ezilmez. Sunucu taslağını yeniden yüklemek kaydedilmemiş yerel değişikliklerden açıkça vazgeçer. Ziyaretçi yeni yayını sonraki sayfa yüklemesinde görür; zaten açık bir sepet eski snapshot'ını kullanır.

Düzenleme oturumu en fazla 15 dakika sürer ve mevcut Better Auth oturumuna, mağazaya ve site revizyonuna bağlıdır. İmzalı token yalnızca dashboard belleğinde kalır; site URL'sine, siteye gönderilen mesajlara veya tarayıcı depolamasına yazılmaz. Kopyalanmış bir editör bağlantısı düzenleme yetkisi vermez. Her özel istek güncel kullanıcı oturumunu ve token'ı birlikte doğrular. Çıkış yapmak, oturumu değiştirmek, süreyi doldurmak veya dashboard'u kapatmak editörü durdurur. Başka sekmedeki çıkış periyodik oturum kontrolüyle algılanır; arayüz 30 saniyelik yetki kira süresi kullanır. Arka plan timer'ları gecikebilir, yeniden odaklanmada yetki denetlenir. Sunucu özel istekleri oturum silinir silinmez reddeder.

Editör açık bir `window.opener` bağlantısı gerektirir. Tarayıcı popup izni ve sitenin Cross-Origin-Opener-Policy ayarı buna izin vermelidir. Üçüncü taraf cookie'lerine bağımlı değildir. Site script'leri, siteye zaten teslim edilmiş taslak verisini görebilir; aynı merchant origin'i bir güven sınırıdır. Opener'ı korumak siteye dashboard penceresini yönlendirme imkânı verir. Böyle bir yönlendirme düzenleme bağlantısını keser; token siteye aktarılmaz.

Eşlemeler tam `pathname` ve tekil CSS seçicisine bağlıdır; sorgu ve hash ürün varyantı ayırmaz. Benzersiz bir HTML `id` tercih edin. Yapısal seçiciler DOM değişince bozulabilir. Eksik, belirsiz, iç içe etkileşimli veya güvenli olmayan hedefler çalıştırılmaz. iframe ve gölge DOM içindeki öğeler desteklenmez. Eşlemelerde kullanılan ürün silinmeden önce eşlemeleri kaldırılmalıdır. Sepet ürünleri, 1–99 adet ve toplam tutarı gösterir; sayfa belleğinde tutulur ve tam sayfa yenilemesinde sıfırlanır. Ödeme veya sipariş oluşturmaz.

Mağaza adı ve para birimi ayarları yalnızca taslağın metadata'sını değiştirir; canlı sürüm **Publish Changes** yapılana kadar korunur. Para birimi değiştirmek fiyatları dönüştürmez, mevcut kuruş değerlerinin birimini değiştirir. Yayından önce fiyatları kontrol edin. `0004_secret_cobalt_man.sql` mevcut mağazalara adları ve para birimleriyle boş ürün/eşleme snapshot'ları ekler; kurulum yayın durumunu değiştirmez.

Yerel Worker çalışırken `bun run scripts/check-editor.ts` gerçek D1 üzerinde sahip/oturum kontrolünü, doğru imzalı süresi geçmiş token'ları, taslak/yayın ayrımını, eşzamanlı kayıt çakışmasını, yayın tekrarını, eski revizyonla geri alma engelini, origin değişimini ve çıkış sonrası iptali doğrular. Komut yalnızca `http://127.0.0.1:8787` adresini kullanır, rastgele test hesapları ve mağazalar oluşturur ve imza sınırlarını denemek için yerel `.dev.vars` secret'ını okur. Secret veya şifre yazdırmaz.


## Altyapı ve güvenlik

`alchemy.run.ts`, tek bir Cloudflare D1 veritabanı ve aynı origin'de çalışan Worker sitesi tanımlar. Worker, `/api/auth/*` yolunda Better Auth'a, `/api/register` yolunda kullanıcı adı kaydına hizmet eder. Better Auth oturumları D1 üzerinde tutar. Drizzle veritabanı erişimini sağlar. Kayıt için Better Auth'ın zorunlu tuttuğu e-posta, sunucuda `@accounts.invalid` adresi olarak üretilir. Bu hesaplarda e-posta doğrulaması ve e-postayla şifre kurtarma yoktur.

Wrangler için `wrangler login --use-keyring` ile Cloudflare oturumu açın. Alchemy dağıtımı kendi Cloudflare OAuth profilini kullanır. Üretim için en az 32 karakterlik `BETTER_AUTH_SECRET` değerini Git dışında kalan `.env` dosyasında tutun.

`bun run infra:plan` sabit `prod` aşamasındaki değişiklikleri gösterir. `bun run infra:deploy` D1 migration'larını ve Worker'ı bu aşamaya dağıtır. `wrangler.dev.jsonc` yalnızca yerel D1 içindir; üretim dağıtımında kullanmayın.

`test/test` hesabı yalnızca yerel geliştirmede oluşturulabilir. Alchemy 2 beta, Effect 4 beta ve Vite 8 sürümleri `bun.lock` ile sabitlenir.
