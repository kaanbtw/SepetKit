# Sepet

Bun, React, Vite, TypeScript ve Tailwind CSS v4 ile başlayan Sepet, mevcut web sitelerine satış yeteneği eklemeyi hedefler. Bu aşamada yalnızca kullanıcı adı ve şifreyle kayıt, giriş ve çıkış akışı vardır. Sepet, checkout ve ödeme henüz yoktur.

## Yerel geliştirme

```sh
bun install --frozen-lockfile
bun -e "console.log('BETTER_AUTH_SECRET='+crypto.randomUUID()+crypto.randomUUID()+'\nLOCAL_TEST_ACCOUNT=1')" > .dev.vars
bun run dev
```

`http://127.0.0.1:8787` adresini açın. `bun run dev`, Drizzle SQL migration'larını yerel D1 veritabanına uygular, Vite çıktısını üretir ve Cloudflare Worker'ı Wrangler ile yerelde çalıştırır. `.dev.vars` ve `.wrangler/` Git dışında kalır. Başka bir terminalde `bun run seed:local` komutunu çalıştırarak yalnızca yerel D1 üzerinde `test` kullanıcısını `test` şifresiyle oluşturun. Komut tekrar çalıştırıldığında aynı kullanıcıyı çoğaltmaz. Normal kayıt en az sekiz karakterlik şifre ister.

`bun run typecheck` ve `bun run build` kaynakları kontrol eder. Veritabanı şeması değişince `bun run db:generate` ile yeni SQL migration dosyasını üretin. Geçerli şema `src/db/schema.ts` dosyasındadır.

## Altyapı ve güvenlik

`alchemy.run.ts`, tek bir Cloudflare D1 veritabanı ve aynı origin'de çalışan Worker sitesi tanımlar. Worker, `/api/auth/*` yolunda Better Auth'a, `/api/register` yolunda kullanıcı adı kaydına hizmet eder. Better Auth oturumları D1 üzerinde tutar. Drizzle veritabanı erişimini sağlar. Kayıt için Better Auth'ın zorunlu tuttuğu e-posta, sunucuda `@accounts.invalid` adresi olarak üretilir. Bu hesaplarda e-posta doğrulaması ve e-postayla şifre kurtarma yoktur.

Üretim dağıtımı için Cloudflare hesabını `bun alchemy profile edit --add Cloudflare` ile bağlayın ve en az 32 karakterlik `BETTER_AUTH_SECRET` ortam değişkenini güvenli bir yerde ayarlayın. `bun run infra:plan` değişiklikleri gösterir. `bun alchemy deploy` uzaktaki kaynakları oluşturur; bu komutu açık bir dağıtım kararı olmadan çalıştırmayın. `test/test` hesabı yalnızca yerel geliştirme yolunda oluşturulabilir. Alchemy 2 beta, Effect 4 beta ve Vite 8 sürümleri `bun.lock` ile sabitlenir.
