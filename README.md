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

## Arayüz

Giriş, kayıt, mağaza paneli, gömülü editör ve sepet Inter fontunu Regular 400 ve Medium 500 ağırlıklarıyla kullanır. Font zinciri `Inter, "Inter Fallback", ui-sans-serif, system-ui, sans-serif` şeklindedir. Düğmeler Medium 500, 16 px yazı boyutu, 20 px satır yüksekliği ve normal harf aralığı kullanır. Yalnızca koyu tema kullanılır: sayfa `#060607`, yüzey ve alanlar `#18181B`, ana metin `#FCFCFC`, ikincil düğmeler `#27272A`. Panelde ana eylemler `#C6FF00`, gömülü editör ve sepette `#0485F7` kullanır; başarı ve hata durumları kendi semantik renklerini kullanır. Alan yüzeyleri gölgesizdir. Kontrol, yüzey, rozet ve gezinme köşeleri ortak tokenlardan gelir. Adımlar masaüstü ve mobilde yatay yerleşir. Kısa giriş ve kontrol geçişleri `prefers-reduced-motion` tercihinde kapanır.

`src/components/ui/` içindeki Button, Input, NativeSelect, Skeleton, Badge, Field, Label, Separator ve Tabs, resmi [shadcn/ui](https://ui.shadcn.com/) registry’sinden shadcn CLI 4.21.0 ile alınmış `new-york` / Radix bileşenleridir. Stilleri Tailwind CSS 4 ve ortak tema tokenları yönetir. Kurulum, kontrollü ve manuel aktivasyonlu Tabs kullanır; ok tuşları odağı taşır, Enter veya Space adımı açar. Tamamlanma rozetleri seçili adımdan değil, kaydedilmiş mağaza ve bağlantı durumundan türetilir. Düğmeler bekleme sırasında devre dışı kalır ve `aria-busy` durumunu bildirir. İkonlar [Hugeicons](https://hugeicons.com/) paketlerinden gelir.

Onboarding paneli, adım çubuğu ve seçili adım arka plan dolgusu veya gölge kullanmaz; doğrudan sayfa üzerinde yerleşir.

Bileşen kaynakları projede tutulur; çalışma sırasında registry’ye istek yapılmaz. `Button`, standart `default`, `outline`, `ghost`, `link`, `secondary` ve `destructive` varyantlarını kullanır. Bağlantı düğmeleri `Button asChild` ile gerçek `<a>` kalır. Form kontrolleri ve ana eylemler en az 44 px yüksekliğindedir. Gömülü script host siteye React eklemez; aynı tipografi ve renk rollerini yalnızca Sepet’in shadow DOM’unda ve kendi eklediği düğmelerde uygular. Mağazanın mevcut tipografisini değiştirmez.

Paneldeki input odak çizgisi 220 ms `ease-out` ile accent rengine geçer ve odak çıkınca şeffaflaşır. `prefers-reduced-motion: reduce` durumunda geçiş anlıktır.

Inter Latin ve Latin-ext WOFF2 dosyaları `public/fonts/` altında Sepet’in kendi kaynağından sunulur; lisans `public/fonts/LICENSE` dosyasındadır. `public/_headers`, `/fonts/*` için cross-origin erişim sağlar. Gömülü arayüz aynı Inter font zincirini kullanır.

Giriş, kayıt, onboarding, dashboard, gömülü editör ve sepet yalnızca koyu tema kullanır; görünüm seçicisi bulunmaz. `index.html` koyu temayı ilk çizimden önce sabit olarak uygular. İşletim sisteminin renk tercihi ve eski `sepet-theme` tarayıcı kaydı dikkate alınmaz.

Kayıt tamamlanınca oturum açılır ve `/register` sayfasındaki auth yerleşimi korunur. Sağdaki kayıt formunun yerini **Mağaza bilgileri → Siteye bağla** kurulumu alır. İlk adımda yalnızca mağaza adı ve website adresi alınır; yeni mağazanın para birimi TRY olur, mevcut mağazanın para birimi korunur. Para birimi seçimi dashboard’daki mağaza ayarlarında kalır. Mağaza bilgileri kaydedilmeden bağlantı adımı açılmaz. Script bağlantısı doğrulanınca `/` ana sayfasındaki **Genel bakış** açılır; ürün, düğme eşlemesi veya yayın gerekmez. Ürün ekleme, düzenleme, düğme eşleştirme ve yayına alma yalnızca dashboard’da yapılır. Yarım kalan kurulum yenileme ve yeniden girişte `/register` üzerinde devam eder; kurulumu tamamlanmış kullanıcı ana sayfaya yönlendirilir.
Mağaza bilgileri formunda yalnızca **Devam et** bulunur; bu eylem bilgileri kaydeder ve **Siteye bağla** adımını açar. Kaydetme başarısızsa hata formda gösterilir ve adım değişmez. **Geri** düğmesi yalnızca **Siteye bağla** adımında gösterilir. Dashboard ayarları ayrı **Değişiklikleri kaydet** ve **Vazgeç** eylemlerini korur.
Kurulum adımları masaüstü ve mobilde yan yana, ikon ve başlıkları ortalanmış olarak gösterilir; adım numarası ve durum etiketleri bulunmaz. İki ikon arasındaki çizgi **Siteye bağla** adımına geçerken 600 ms boyunca soldan sağa vurgu rengiyle dolar; ilk adıma dönünce boşalır. Azaltılmış hareket tercihinde geçiş animasyonsuzdur. Klavyede sağ/sol ok ile odak, Enter veya Space ile adım seçimi yapılır.
Kurulum alanı doğrudan adımlarla başlar; üstte ayrı kurulum başlığı veya açıklaması yoktur. Bağlantı çizgisi 2px kalınlığındadır ve iki ikonla arasında 12px boşluk bırakır.
Adımlar tamamlandığında kendi mağaza/bağlantı ikonlarını korur; tik ikonuna dönüşmez.
Adım geçişinde yalnızca seçili form görünür; yeni form 220 ms boyunca saydamdan görünür hâle gelir ve 4px yukarı kayar. Kurulum alanı masaüstünde dikey ortalanır. İkon renkleri 300 ms'de geçiş yapar. Azaltılmış hareket tercihinde animasyonlar kapatılır.

Auth ekranı masaüstünde tam genişliği eşit iki alana böler; görünür ayırıcı veya panel kenarlığı yoktur. Sol panelde yalnızca logo ve dekoratif desen bulunur; pazarlama metni yoktur. Giriş, kayıt ve kurulum formları sağdadır. 840 px ve altında içerik tek kolona geçer; sol panel en az 420 px yüksekliğindedir.
Auth logosu masaüstünde üst ve sol kenardan 24px, mobilde soldan 16px ve üstten 20px içeride yer alır.
Kayıt formunun üstünde `public/basket.png` 96px dekoratif görsel olarak ortalanır. Altında 28px “Sepet’e Hoş Geldin” başlığı ve 15px “Başlamak için bilgilerini gir.” açıklaması yer alır; giriş ekranı bu görseli kullanmaz.

İkincil `outline` ve `ghost` butonlar, normal durumda da `secondary` renk token’larıyla dolgulu görünür; bağlantı türündeki `link` eylemleri metin olarak kalır.

Auth sol panelinde [React Bits PatternWaves](https://github.com/DavidHDev/react-bits/tree/main/src/content/Backgrounds/PatternWaves) bileşeninin JavaScript + CSS sürümü `ogl` ile çalışır. `silk` deseni şeffaf arka plan ve %35 opaklıkla açık izler kullanır. Dekoratiftir ve form etkileşimlerini engellemez. Azaltılmış hareket tercihinde sabit çizilir; WebGL2 yoksa auth içeriği desensiz çalışır. Bileşen ve lisansı `src/components/PatternWaves/` altındadır.
Desenin tamamı `--merchant-accent` yeşilini kullanır; noktalara ayrı renk serpiştirilmez.
Desen masaüstünde sol panelin sağ sınırını panel genişliğinin %12’si kadar aşar; panel tarafından kırpılmaz. Genişletilmiş desenin %40’ından itibaren kademeli CSS maskesiyle şeffaflaşır; %82’de opaklığı %4’e düşer ve %90’da tamamen kaybolur. Son %10 görünmez bırakılarak fiziksel sağ kenarın belirginleşmesi önlenir. Mobilde genişliği ekranla sınırlıdır.

Genel bakış, kayıtlı ürün ve düğme sayılarını, ürün yönetimi ve isteğe bağlı yayın kontrollerini gösterir. Ödeme, checkout veya ülke kurulumu yoktur. Kurulum ilerlemesi mevcut mağaza ve bağlantı doğrulamasından türetilir. Ayrı bir tamamlanma alanı veya migration kullanılmaz. Ürünleri ya da son eşleştirmeyi kaldırmak kurulumu yeniden açmaz. Site kaynağı değişince kaydetmeden önce uyarı gösterilir. Kayıt sonrası yeni kodla bağlantı adımına dönülür.

## Mağazayı bağlama

Kayıttan sonra mağaza adını, web sitesi adresini ve TRY, USD veya EUR para birimini seçin. Sayfanın verdiği `<script>` etiketini mağaza HTML'inde kapanış `</body>` etiketinden önce ekleyin. Yeni mağaza `draft` durumundadır. Script arka planda Sepet'e çalışma sinyali gönderir; normal ziyaretçiye sepet arayüzü göstermez. **Bağlantıyı test et** son iki dakikadaki sinyali kontrol eder. Önce mağaza sayfasını açın veya yenileyin. Bağlantıyı doğrulamak mağazayı yayına almaz.

**Önizleme bağlantısı oluştur**, kayıtlı site adresine mağazaya özel bir `commerce_preview` token'ı ekler. Bağlantı 30 dakika geçerlidir; bağlantıya sahip herkes mevcut yayın sürümünü görebilir. İlk ürün yayını öncesinde bu sürüm boş sepettir. Özel ürün ve buton taslağı bu bağlantıyla paylaşılmaz. Yalnızca güvendiğiniz kişilerle paylaşın. Script token'ı adres çubuğundan kaldırır ve süre dolunca önizleme arayüzünü kapatır. Geçersiz veya süresi dolmuş token, mağaza yayında olsa bile sepeti açmaz. Önizleme oluşturmak yayın durumunu değiştirmez.

Yayın kontrolleri kurulum bittikten sonra kullanılabilir; yönetim ekranına geçiş için yayın zorunlu değildir. **Mağaza ayarları → Yayına al** düğmesi yalnızca mağazayı `live` durumuna geçirir, ürün taslağını yayınlamaz. Sayfayı açan veya yenileyen normal ziyaretçiler mevcut yayın sürümünü görür. Tekrarlanan kurulum yayını ilk yayın zamanını değiştirmez. Ürün ve düğme taslağı aşağıdaki **Publish Changes** akışıyla ayrıca yayınlanır; onay genel bakış açıkken de görünür. Site origin'i değişirse kurulum doğrulaması sıfırlanır, mağaza yeniden taslak olur ve eski önizleme/editör oturumları geçersiz kalır. Özel ürün kataloğu korunur, buton eşlemeleri ve canlı yapılandırma sıfırlanır. Eski origin'e dönmek önceki yayını geri getirmez.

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

Dashboard butonları, metin inputları ve kurulum adımı göstergeleri kenarlıksızdır; buton ve inputlarda klavye odağı görünür bir outline ile korunur.
Arayüzün temel yazı boyutu 15px, ana başlıkları 28px'tir. Form butonları en az 48px, input ve seçim alanları en az 44px yüksekliğindedir; kurulum göstergeleri 40px'tir.
Panelin vurgu rengi `#C6FF00`, vurgu üzerindeki metin rengi `#18181b` olarak kullanılır.
Giriş ve kayıt ekranlarındaki auth kartları şeffaf, kenarlıksız ve gölgesizdir.

Yerel Worker çalışırken `bun run scripts/check-editor.ts` gerçek D1 üzerinde sahip/oturum kontrolünü, doğru imzalı süresi geçmiş token'ları, taslak/yayın ayrımını, eşzamanlı kayıt çakışmasını, yayın tekrarını, eski revizyonla geri alma engelini, origin değişimini ve çıkış sonrası iptali doğrular. Komut yalnızca `http://127.0.0.1:8787` adresini kullanır, rastgele test hesapları ve mağazalar oluşturur ve imza sınırlarını denemek için yerel `.dev.vars` secret'ını okur. Secret veya şifre yazdırmaz.


## Altyapı ve güvenlik

`alchemy.run.ts`, tek bir Cloudflare D1 veritabanı ve aynı origin'de çalışan Worker sitesi tanımlar. Worker, `/api/auth/*` yolunda Better Auth'a, `/api/register` yolunda kullanıcı adı kaydına hizmet eder. Better Auth oturumları D1 üzerinde tutar. Drizzle veritabanı erişimini sağlar. Kayıt için Better Auth'ın zorunlu tuttuğu e-posta, sunucuda `@accounts.invalid` adresi olarak üretilir. Bu hesaplarda e-posta doğrulaması ve e-postayla şifre kurtarma yoktur.

Wrangler için `wrangler login --use-keyring` ile Cloudflare oturumu açın. Alchemy dağıtımı kendi Cloudflare OAuth profilini kullanır. Üretim için en az 32 karakterlik `BETTER_AUTH_SECRET` değerini Git dışında kalan `.env` dosyasında tutun.

`bun run infra:plan` sabit `prod` aşamasındaki değişiklikleri gösterir. `bun run infra:deploy` D1 migration'larını ve Worker'ı bu aşamaya dağıtır. `wrangler.dev.jsonc` yalnızca yerel D1 içindir; üretim dağıtımında kullanmayın.

`test/test` hesabı yalnızca yerel geliştirmede oluşturulabilir. Alchemy 2 beta, Effect 4 beta ve Vite 8 sürümleri `bun.lock` ile sabitlenir.
