import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import { Field, FieldLabel } from "./components/ui/field";
import type { MerchantView } from "./merchant";
import type { Product, DraftSummary } from "./editor-document";
import { api, ApiError, Choice, Confirmation, ErrorNotice, Loading, errorText, money, storePath, useDirty, useRemote } from "./ui/application";
import { parseMoneyInput } from "./ui/checkout-handoff";

type Page = { items: Product[]; nextCursor: string | null; revision: number; siteRevision: number };
type ProductMutation = { item: Product; revision: number; draftSummary: DraftSummary };
type Action = { kind: "none" } | { kind: "edit"; product: Product | null; expectedDraftRevision: number } | { kind: "archive"; product: Product; expectedDraftRevision: number };
export function ProductCatalog({ merchant, disabled, onPendingChange, onSaved }: { merchant: MerchantView; disabled: boolean; onPendingChange: (pending: boolean) => void; onSaved: (summary: DraftSummary) => void }) {
  const [query, setQuery] = useState(""); const [search, setSearch] = useState(""); const [sort, setSort] = useState("name"); const [cursor, setCursor] = useState(""); const [history, setHistory] = useState<string[]>([]); const [reload, setReload] = useState(0);
  const [action, setAction] = useState<Action>({ kind: "none" }); const [name, setName] = useState(""); const [price, setPrice] = useState(""); const [imageUrl, setImageUrl] = useState(""); const [status, setStatus] = useState("active"); const [pending, setPending] = useState(false); const [error, setError] = useState(""); const [notice, setNotice] = useState(""); const [stale, setStale] = useState(false); const busy = useRef(false);
  const [discard, setDiscard] = useState<"cancel" | "reload" | null>(null);
  const reloadInFlight = useRef<number | null>(null);
  useEffect(() => { const timer = window.setTimeout(() => { setSearch(query); setCursor(""); setHistory([]); }, 300); return () => window.clearTimeout(timer); }, [query]);
  const params = new URLSearchParams({ channel: "draft", limit: "25", q: search, sort, cursor });
  const page = useRemote<Page>(storePath(merchant.id, `/products?${params}`), reload);
  const editing = action.kind === "edit";
  const dirty = editing && (action.product ? name !== action.product.name || price !== (action.product.priceMinor / 100).toFixed(2) || imageUrl !== (action.product.imageUrl ?? "") || status !== (action.product.status ?? "active") : Boolean(name || price || imageUrl || status !== "active"));
  useDirty(dirty, pending);
  useEffect(() => {
    if (reloadInFlight.current === null) return;
    if (page.kind === "ready" && page.requestRevision === reloadInFlight.current) {
      setAction({ kind: "none" }); setDiscard(null); setStale(false); setError("");
    } else if (page.kind === "error") {
      setError(page.message);
    } else return;
    reloadInFlight.current = null; busy.current = false; setPending(false); onPendingChange(false);
  }, [page, onPendingChange]);
  function begin(product: Product | null) { if (busy.current || disabled || discard !== null || page.kind !== "ready") return; setAction({ kind: "edit", product, expectedDraftRevision: page.data.revision }); setName(product?.name ?? ""); setPrice(product ? (product.priceMinor / 100).toFixed(2) : ""); setImageUrl(product?.imageUrl ?? ""); setStatus(product?.status ?? "active"); setError(""); }
  async function mutate(archive = false) {
    if (busy.current || disabled || discard !== null || stale || page.kind !== "ready" || action.kind === "none") return;
    let product: { name: string; priceMinor: number; imageUrl: string | null; status: string } | undefined;
    try { if (!archive) product = { name: name.trim(), priceMinor: parseMoneyInput(price), imageUrl: imageUrl.trim() || null, status }; } catch (error) { setError(errorText(error)); return; }
    busy.current = true; setPending(true); onPendingChange(true); setError("");
    const current = action.product;
    try {
      const result = await api<ProductMutation>(storePath(merchant.id, `/products${current ? `/${encodeURIComponent(current.id)}` : ""}`), { method: archive ? "DELETE" : current ? "PATCH" : "POST", body: JSON.stringify({ expectedDraftRevision: action.expectedDraftRevision, ...(product ? { product } : {}) }) });
      onSaved(result.draftSummary); setAction({ kind: "none" }); setNotice(archive ? "Ürün arşivlendi. Yayındaki sürüm yayınlayana kadar değişmez." : "Ürün taslağı kaydedildi. Yayındaki sürüm değişmedi."); setReload(value => value + 1);
    } catch (error) { setError(errorText(error)); if (error instanceof ApiError && error.status === 409) setStale(true); }
    finally { busy.current = false; setPending(false); onPendingChange(false); }
  }
  function submit(event: FormEvent) { event.preventDefault(); void mutate(); }
  function discardChanges(kind: "cancel" | "reload") {
    if (busy.current || disabled) return;
    if (kind === "cancel") { setAction({ kind: "none" }); setDiscard(null); setError(""); return; }
    busy.current = true; setPending(true); onPendingChange(true); setError("");
    const revision = reload + 1;
    reloadInFlight.current = revision; setCursor(""); setHistory([]); setReload(revision);
  }
  function cancel() { if (busy.current || disabled || discard !== null) return; if (dirty) { setDiscard("cancel"); return; } discardChanges("cancel"); }
  function reloadCatalog() { if (busy.current || disabled || discard !== null) return; if (dirty) { setDiscard("reload"); return; } discardChanges("reload"); }
  return <section className="merchant-panel product-catalog dashboard-page" aria-labelledby="products-title"><div className="merchant-section-heading"><h2 id="products-title">Ürün kataloğu</h2><p>Fiyat ve durum değişiklikleri taslakta kalır. Yayınlamak ziyaretçi kataloğunu atomik olarak günceller.</p></div>
    <div className="ui-toolbar"><Field><FieldLabel htmlFor="product-search">Ürün ara</FieldLabel><Input id="product-search" type="search" value={query} disabled={disabled || pending || discard !== null || action.kind === "archive"} onChange={event => setQuery(event.target.value)} /></Field><Choice label="Sıralama" value={sort} disabled={disabled || pending || discard !== null || action.kind === "archive"} onChange={value => { setSort(value); setCursor(""); setHistory([]); }} options={[{ id: "name", label: "Ürün adı" }, { id: "price", label: "Fiyat" }, { id: "created", label: "Oluşturulma" }]} /><Button disabled={disabled || pending || editing || discard !== null || action.kind === "archive"} onClick={() => begin(null)}>Ürün ekle</Button></div>
    <ErrorNotice message={error} /><p role="status">{notice}</p>
    {page.kind === "loading" ? <Loading /> : page.kind === "error" ? <><ErrorNotice message={page.message} /><Button disabled={disabled || pending || discard !== null} onClick={reloadCatalog}>Yeniden yükle</Button></> : <><div className="ui-table-wrap"><table className="ui-table"><caption className="sr-only">Sunucudaki ürün taslağı</caption><thead><tr><th>Ürün</th><th>Fiyat</th><th>Durum</th><th>İşlemler</th></tr></thead><tbody>{page.data.items.map(product => <tr key={product.id}><th scope="row">{product.imageUrl && <img className="ui-product-image" src={product.imageUrl} alt="" loading="lazy" />}{product.name}</th><td>{money(product.priceMinor, merchant.currency)}</td><td>{product.status === "archived" ? "Arşiv" : product.status === "inactive" ? "Pasif" : "Aktif"}</td><td><div className="merchant-actions"><Button variant="ghost" disabled={disabled || pending || editing || stale || discard !== null || action.kind === "archive"} onClick={() => begin(product)} aria-label={`${product.name} düzenle`}>Düzenle</Button><Button variant="ghost" disabled={disabled || pending || editing || stale || discard !== null || action.kind === "archive" || product.status === "archived"} onClick={() => { if (!busy.current && !disabled && discard === null) setAction({ kind: "archive", product, expectedDraftRevision: page.data.revision }); }} aria-label={`${product.name} arşivle`}>Arşivle</Button></div></td></tr>)}</tbody></table></div>{page.data.items.length === 0 && <p className="ui-empty">{search ? "Aramanızla eşleşen ürün yok." : "Henüz ürün eklenmedi. İlk ürününüzü ekleyin."}</p>}<nav className="merchant-actions" aria-label="Ürün sayfaları"><Button variant="outline" disabled={disabled || history.length === 0 || editing || pending || discard !== null || action.kind === "archive"} onClick={() => { const previous = history.at(-1) ?? ""; setHistory(values => values.slice(0, -1)); setCursor(previous); }}>Önceki</Button><span>Sayfa {history.length + 1}</span><Button variant="outline" disabled={disabled || !page.data.nextCursor || editing || pending || discard !== null || action.kind === "archive"} onClick={() => { if (!page.data.nextCursor) return; setHistory(values => [...values, cursor]); setCursor(page.data.nextCursor); }}>Sonraki</Button></nav></>}
    {editing && <form className="merchant-form ui-edit-form" onSubmit={submit}><h3>{action.product ? "Ürünü düzenle" : "Yeni ürün"}</h3><Field><FieldLabel htmlFor="product-name">Ürün adı</FieldLabel><Input id="product-name" autoFocus required maxLength={120} value={name} disabled={pending || disabled || discard !== null} onChange={event => setName(event.target.value)} /></Field><Field><FieldLabel htmlFor="product-price">Fiyat · {merchant.currency}</FieldLabel><Input id="product-price" inputMode="decimal" required value={price} disabled={pending || disabled || discard !== null} onChange={event => setPrice(event.target.value)} /></Field><Field><FieldLabel htmlFor="product-image">Ürün görseli URL (isteğe bağlı)</FieldLabel><Input id="product-image" type="url" value={imageUrl} disabled={pending || disabled || discard !== null} onChange={event => setImageUrl(event.target.value)} /></Field><Choice label="Ürün durumu" value={status} disabled={pending || disabled || discard !== null} onChange={setStatus} options={[{ id: "active", label: "Aktif" }, { id: "inactive", label: "Pasif" }, { id: "archived", label: "Arşiv" }]} /><div className="merchant-actions"><Button type="submit" disabled={pending || disabled || discard !== null || stale || !dirty}>{pending ? "Kaydediliyor…" : "Taslağa kaydet"}</Button><Button variant="outline" disabled={pending || disabled} onClick={cancel}>Vazgeç</Button></div></form>}
    {stale && <Button variant="outline" disabled={pending || disabled} onClick={reloadCatalog}>Güncel kataloğu yükle</Button>}
    <Confirmation open={action.kind === "archive"} title="Ürün arşivlensin mi?" onClose={() => setAction({ kind: "none" })} onConfirm={() => void mutate(true)} busy={pending} confirmLabel="Arşivle">{action.kind === "archive" && <p>{action.product.name} taslakta arşivlenir; mevcut siparişler ve yayındaki sürüm değişmez.</p>}</Confirmation>
    <Confirmation open={discard !== null} title={discard === "reload" ? "Güncel katalog yüklensin mi?" : "Ürün değişikliklerinden vazgeçilsin mi?"} onClose={() => { if (!busy.current) setDiscard(null); }} onConfirm={() => { if (discard !== null) discardChanges(discard); }} busy={pending} confirmLabel={discard === "reload" ? "Vazgeç ve yeniden yükle" : "Değişikliklerden vazgeç"}><p>{discard === "reload" ? "Güncel katalog yüklendiğinde kaydedilmemiş ürün girdilerinizden vazgeçilir." : "Kaydedilmemiş ürün değişiklikleriniz silinir. Kaydedilmiş ve yayındaki ürünler değişmez."}</p><ErrorNotice message={error} /></Confirmation>
  </section>;
}
