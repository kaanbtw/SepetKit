const platformUrl = new URL(Bun.argv[4] ?? "http://127.0.0.1:8787");
if (platformUrl.protocol !== "http:" || platformUrl.hostname !== "127.0.0.1" || platformUrl.username || platformUrl.password) throw new Error("Demo platform origin must be loopback HTTP without credentials");
const appOrigin = platformUrl.origin;
const merchantIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const defaultMerchantId = Bun.argv[2];
const token = Bun.argv[3];
Bun.serve({
  hostname: "127.0.0.1",
  port: 8790,
  fetch(request) {
    const merchantId = new URL(request.url).searchParams.get("merchant") ?? defaultMerchantId;
    if (!merchantId || !merchantIdPattern.test(merchantId) || !token || !/^[0-9a-f]{64}$/.test(token)) {
      return new Response("Run with <store ID> <data-sepet-token>", { status: 400 });
    }
    return new Response(`<!doctype html>
<html lang="tr">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Demo mağaza</title></head>
<body style="margin:0;padding:4rem;font:18px system-ui;background:#f2f0ea;color:#17221c">
  <h1>Demo mağaza</h1>
  <p>Bu sayfa SepetKit entegrasyonunu farklı bir origin üzerinde çalıştırır.</p>
  <button id="buy-button" type="button">Mevcut satın alma butonu</button>
  <button id="add-point" type="button">İkinci mevcut satın alma butonu</button>
  <button id="cart-button" type="button">Sepetim</button>
  <p>Editörde mevcut satın alma butonlarını ürünlerle, sepet butonunu sepeti açma eylemiyle eşleyin. SepetKit butonların yazısını veya görünümünü değiştirmez ve ürün butonu oluşturmaz.</p>
  <script src="${appOrigin}/embed.js" data-sepet-merchant="${merchantId}" data-sepet-token="${token}" defer></script>
</body>
</html>`, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
  },
});

console.log("Demo merchant ready on http://127.0.0.1:8790");
