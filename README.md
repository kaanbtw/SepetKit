# Sepet

Bun, React, Vite, TypeScript ve Tailwind CSS v4 ile başlayan Sepet, mevcut web sitelerine satış yeteneği eklemeyi hedefler. Bu aşamada kullanıcı adıyla hesap açılır, mağaza bilgileri kaydedilir ve siteye entegrasyon eklenir. Mağaza taslak başlar; boş sepet arayüzü yalnızca süreli önizlemede veya açıkça yayına alınmış mağazada görünür. Ürün eşleştirme, checkout ve ödeme henüz yoktur.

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

**Önizleme bağlantısı oluştur**, kayıtlı site adresine mağazaya özel bir `commerce_preview` token'ı ekler. Bağlantı 30 dakika geçerlidir; bağlantıya sahip herkes bu süre içinde mevcut boş sepet arayüzünü görebilir. Yalnızca güvendiğiniz kişilerle paylaşın. Script token'ı adres çubuğundan kaldırır ve süre dolunca önizleme arayüzünü kapatır. Geçersiz veya süresi dolmuş token, mağaza yayında olsa bile sepeti açmaz. Önizleme oluşturmak yayın durumunu değiştirmez.

Kurulumu doğruladıktan sonra **Yayına al** düğmesine basın. Sunucu mağazayı `live` durumuna geçirir; sayfayı açan veya yenileyen normal ziyaretçiler artık Sepet arayüzünü görür. Tekrarlanan yayın istekleri ilk yayın zamanını değiştirmez. Site adresinin origin'i değişirse mağaza yeniden taslak olur, kurulum doğrulaması sıfırlanır ve eski önizleme bağlantıları geçersiz kalır. Aynı origin'deki adres, ad veya para birimi değişiklikleri yayını korur. `0003_public_lady_mastermind.sql` migration'ı mevcut mağazaları da taslak durumuna geçirir; yayına almak için düğmeye ayrıca basılmalıdır.

Yerel deneme için site adresi olarak `http://127.0.0.1:8790/` girin. Verilen kodun `data-sepet-merchant` kimliğini ve `data-sepet-token` değerini kullanarak ayrı terminalde `bun run scripts/demo-merchant.ts <mağaza-kimliği> <data-sepet-token>` çalıştırın. **Siteyi aç** düğmesi bu örnek sayfayı açar. Yerel HTTP adresleri yalnızca geliştirme ortamında kabul edilir; canlı mağaza adresi HTTPS olmalıdır.

Kontrol, tarayıcıda son dönemde çalışan script'i gözlemler. Her mağazanın kurulum kodundaki doğrulama değeri, mağaza kimliği ve kayıtlı origin için üretilir; origin değişirse eski kod geçersiz kalır. Kod sayfada herkese açıktır, bu nedenle önceden yayımlanmış bir kod yeniden kullanılarak sahte sinyal gönderilebilir. Kontrol alan adı sahipliğini kanıtlamaz. Sitenin CSP kuralları script veya ağ isteğini engelliyorsa başarısız olur. `verifiedAt` son başarılı kontrolün zamanıdır; kesintisiz çalışmanın garantisi değildir. Aynı mağaza için dakikada 300 sinyal sınırı aşılırsa yeni sayfalarda sepet açılmaz.

`public/test-store.html` dosyasını ürünleri incelemek için tarayıcıda doğrudan açabilirsiniz. Üç statik ürünün **Sepete ekle** butonları hiçbir işlem yapmaz; dosyanın kendi sepeti veya ödeme sistemi yoktur. Sepet entegrasyonunu denemek için dosyayı bir HTTP adresinde yayınlayın ve mağazanın güncel kurulum kodunu kapanış `</body>` etiketinden önce ekleyin.

## Altyapı ve güvenlik

`alchemy.run.ts`, tek bir Cloudflare D1 veritabanı ve aynı origin'de çalışan Worker sitesi tanımlar. Worker, `/api/auth/*` yolunda Better Auth'a, `/api/register` yolunda kullanıcı adı kaydına hizmet eder. Better Auth oturumları D1 üzerinde tutar. Drizzle veritabanı erişimini sağlar. Kayıt için Better Auth'ın zorunlu tuttuğu e-posta, sunucuda `@accounts.invalid` adresi olarak üretilir. Bu hesaplarda e-posta doğrulaması ve e-postayla şifre kurtarma yoktur.

Wrangler için `wrangler login --use-keyring` ile Cloudflare oturumu açın. Alchemy dağıtımı kendi Cloudflare OAuth profilini kullanır. Üretim için en az 32 karakterlik `BETTER_AUTH_SECRET` değerini Git dışında kalan `.env` dosyasında tutun.

`bun run infra:plan` sabit `prod` aşamasındaki değişiklikleri gösterir. `bun run infra:deploy` D1 migration'larını ve Worker'ı bu aşamaya dağıtır. `wrangler.dev.jsonc` yalnızca yerel D1 içindir; üretim dağıtımında kullanmayın.

`test/test` hesabı yalnızca yerel geliştirmede oluşturulabilir. Alchemy 2 beta, Effect 4 beta ve Vite 8 sürümleri `bun.lock` ile sabitlenir.
