<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo-dark.png">
    <img src="docs/brand/logo-light.png" alt="SepetKit" width="260">
  </picture>
  <br>
  <strong>Mevcut bir web sitesine ürün eşleme ve sepet ekler.</strong>
</p>

<p align="center">
  <img alt="Yapım aşamasında" src="https://img.shields.io/badge/durum-yapım%20aşamasında-yellow?style=flat">
</p>

> Bu proje **yapım aşamasındadır.** Arayüz, API ve özellikler değişebilir.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/genel-bakis-dark.png">
    <img src="docs/screenshots/genel-bakis-light.png" alt="Genel bakış: satış grafiği ve sipariş özeti" width="1200">
  </picture>
</p>

## Ne yapar?

SepetKit, mevcut bir web sitesindeki **zaten bulunan** düğmeleri veya bağlantıları “sepete ekle” ya da “sepeti aç” olarak eşler. Yeni düğme oluşturmaz, eklemez veya stillendirmez. Stok, kargo ve site oluşturma kapsam dışıdır.

- **Ürünler:** Katalog yönetimi ve sitedeki düğme eşlemeleri
- **Siparişler:** Ödenmiş siparişleri görüntüleme ve tamamlama
- **Ekip:** E-posta ile personel daveti ve rol bazlı erişim
- **Activities:** Mağazanın gerçek işlem geçmişi
- **Genel bakış:** Satış grafikleri ve sipariş özeti

PayTR ödeme entegrasyonu kod tabanında durur, ancak bu sürümde ödemeler kullanım dışıdır.

## Teknolojiler

`React 19` · `Tailwind CSS 4` · `HeroUI 3` · `Cloudflare Workers + D1` · `Drizzle` · `Better Auth` · `Bun + Turbo` · `Alchemy`

## Yerel geliştirme

Ön koşul: [Bun](https://bun.sh) 1.4 veya üzeri.

```sh
bun install --frozen-lockfile
bun run dev
```

Uygulama [http://127.0.0.1:8787](http://127.0.0.1:8787) adresinde açılır.

Ayrıntılı ürün ve geliştirme notları [`docs/`](docs/) klasöründedir.
