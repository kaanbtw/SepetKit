# Sepet

Bun ile çalışan minimal React + Vite + TypeScript projesi. Tailwind CSS v4 arayüzde, Effect ise Alchemy altyapı tanımında kullanılır. Alchemy, Vite çıktısını Cloudflare üzerinde statik varlık olarak sunacak tek bir site kaynağı tanımlar.

## Yerel geliştirme

```sh
bun install --frozen-lockfile
bun run dev
```

`http://localhost:5173` adresini açın. Üretim çıktısını kontrol etmek için `bun run typecheck`, `bun run build` ve `bun run preview` komutlarını çalıştırın.

## Altyapı

`alchemy.run.ts` içindeki `Sepet` Stack, `Cloudflare.Website.Vite("Website")` kaynağını oluşturur. Dağıtım için Cloudflare hesabı gerekir. Önce `bun alchemy profile edit --add Cloudflare` ile hesabı bağlayın, sonra `bun run infra:plan` ile değişiklikleri görün. Dağıtım yapmaya karar verirseniz `bun alchemy deploy` komutunu çalıştırın. Stack durumu Cloudflare üzerinde tutulur; yerel `.alchemy/` dosyaları Git dışında kalır.

Alchemy 2 beta, Effect 4 beta ve Vite 8 birlikte kullanılır. `bun.lock` sürümleri sabitler. Şimdilik API, veritabanı, yönlendirme veya başka bir Cloudflare kaynağı yoktur.
