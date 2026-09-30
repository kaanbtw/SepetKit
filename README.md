# Sepet

Bun, React, Vite, TypeScript ve Tailwind CSS v4 ile başlayan Sepet, mevcut web sitelerine satış yeteneği eklemeyi hedefler. Bu aşamada kullanıcı adıyla hesap açılır, mağaza bilgileri kaydedilir ve merchant sitesinde boş sepet paneli açılır. Ürünler, checkout ve ödeme henüz yoktur.

## Yerel geliştirme

```sh
bun install --frozen-lockfile
bun -e "console.log('BETTER_AUTH_SECRET='+crypto.randomUUID()+crypto.randomUUID()+'\nLOCAL_TEST_ACCOUNT=1')" > .dev.vars
bun run dev
```

`http://127.0.0.1:8787` adresini açın. `bun run dev`, Drizzle SQL migration'larını yerel D1 veritabanına uygular, Vite çıktısını üretir ve Cloudflare Worker'ı Wrangler ile yerelde çalıştırır. `.dev.vars` ve `.wrangler/` Git dışında kalır. Başka bir terminalde `bun run seed:local` komutunu çalıştırarak yalnızca yerel D1 üzerinde `test` kullanıcısını `test` şifresiyle oluşturun. Komut tekrar çalıştırıldığında aynı kullanıcıyı çoğaltmaz. Normal kayıt en az sekiz karakterlik şifre ister.

`bun run typecheck` ve `bun run build` kaynakları kontrol eder. Veritabanı şeması değişince `bun run db:generate` ile yeni SQL migration dosyasını üretin. Geçerli şema `src/db/schema.ts` dosyasındadır.

## Mağazayı bağlama

Kayıttan sonra mağaza adını, web sitesi adresini ve TRY, USD veya EUR para birimini seçin. Sayfanın verdiği `<script>` etiketini mağaza HTML'inde kapanış `</body>` etiketinden önce ekleyin. Merchant sayfası açıldığında script boş sepet panelini yükler ve Sepet'e bir çalışma sinyali gönderir. **Bağlantıyı test et** son iki dakikadaki sinyali kontrol eder. Önce mağaza sayfasını açın veya yenileyin.

Yerel deneme için site adresi olarak `http://127.0.0.1:8790/` girin. Verilen kodun `data-sepet-merchant` kimliğini ve `data-sepet-token` değerini kullanarak ayrı terminalde `bun run scripts/demo-merchant.ts <mağaza-kimliği> <data-sepet-token>` çalıştırın. **Siteyi aç** düğmesi bu örnek sayfayı açar. Yerel HTTP adresleri yalnızca geliştirme ortamında kabul edilir; canlı mağaza adresi HTTPS olmalıdır.

Kontrol, tarayıcıda son dönemde çalışan script'i gözlemler. Her mağazanın kurulum kodundaki doğrulama değeri, mağaza kimliği ve kayıtlı origin için üretilir; origin değişirse eski kod geçersiz kalır. Kod sayfada herkese açıktır, bu nedenle önceden yayımlanmış bir kod yeniden kullanılarak sahte sinyal gönderilebilir. Kontrol alan adı sahipliğini kanıtlamaz. Sitenin CSP kuralları script veya ağ isteğini engelliyorsa başarısız olur. `verifiedAt` son başarılı kontrolün zamanıdır; kesintisiz çalışmanın garantisi değildir. Aynı mağaza için dakikada 300 sinyal sınırı aşılırsa yeni sayfalarda sepet açılmaz.

`public/test-store.html` dosyasını tarayıcıda doğrudan açın. Üç statik ürünün **Sepete ekle** butonları hiçbir işlem yapmaz. Dosya JavaScript, backend, sepet veya ödeme sistemi içermez. Sepet entegrasyonunu denemek için dosyayı bir HTTP adresinde yayınlayın ve mağazanın kurulum kodunu kapanış `</body>` etiketinden önce ekleyin.

## Altyapı ve güvenlik

`alchemy.run.ts`, tek bir Cloudflare D1 veritabanı ve aynı origin'de çalışan Worker sitesi tanımlar. Worker, `/api/auth/*` yolunda Better Auth'a, `/api/register` yolunda kullanıcı adı kaydına hizmet eder. Better Auth oturumları D1 üzerinde tutar. Drizzle veritabanı erişimini sağlar. Kayıt için Better Auth'ın zorunlu tuttuğu e-posta, sunucuda `@accounts.invalid` adresi olarak üretilir. Bu hesaplarda e-posta doğrulaması ve e-postayla şifre kurtarma yoktur.

Wrangler için `wrangler login --use-keyring` ile Cloudflare oturumu açın. Alchemy dağıtımı kendi Cloudflare OAuth profilini kullanır. Üretim için en az 32 karakterlik `BETTER_AUTH_SECRET` değerini Git dışında kalan `.env` dosyasında tutun.

`bun run infra:plan` sabit `prod` aşamasındaki değişiklikleri gösterir. `bun run infra:deploy` D1 migration'larını ve Worker'ı bu aşamaya dağıtır. `wrangler.dev.jsonc` yalnızca yerel D1 içindir; üretim dağıtımında kullanmayın.

`test/test` hesabı yalnızca yerel geliştirmede oluşturulabilir. Alchemy 2 beta, Effect 4 beta ve Vite 8 sürümleri `bun.lock` ile sabitlenir.
