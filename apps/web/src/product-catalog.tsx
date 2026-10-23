import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Add01Icon, Archive02Icon, FloppyDiskIcon, PackageIcon } from "@hugeicons/core-free-icons";
import { Tooltip } from "@heroui/react";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import { Field, FieldLabel } from "./components/ui/field";
import type { MerchantView } from "@sepetkit/contracts/merchant";
import type { Product, DraftSummary } from "@sepetkit/contracts/editor-document";
import type { ProductPage, ProductCommandResponse } from "@sepetkit/contracts/catalog";
import { Choice, Confirmation, money, useDirty } from "./ui/application";
import { ErrorNotice, Loading } from "./ui/loading";
import { api, ApiError, errorText, storePath, useRemote } from "./ui/remote";
import { parseMoneyInput } from "./ui/checkout-handoff";
import { productsPath } from "./panel-requests";
import { SurfaceDialog } from "./ui/surface-dialog";
import "./product-catalog.css";

type Action = { kind: "none" } | { kind: "edit"; product: Product | null; expectedDraftRevision: number } | { kind: "archive"; product: Product; expectedDraftRevision: number };
export function ProductCatalog({ merchant, disabled, onPendingChange, onSaved, role = "owner" }: { merchant: MerchantView; disabled: boolean; onPendingChange: (pending: boolean) => void; onSaved: (summary: DraftSummary) => void; role?: "owner" | "staff" }) {
  const [query, setQuery] = useState(""); const [search, setSearch] = useState(""); const [sort, setSort] = useState("name"); const [cursor, setCursor] = useState(""); const [history, setHistory] = useState<string[]>([]); const [reload, setReload] = useState(0);
  const [action, setAction] = useState<Action>({ kind: "none" }); const [name, setName] = useState(""); const [price, setPrice] = useState(""); const [imageUrl, setImageUrl] = useState(""); const [status, setStatus] = useState("active"); const [pending, setPending] = useState(false); const [error, setError] = useState(""); const [notice, setNotice] = useState(""); const [stale, setStale] = useState(false); const busy = useRef(false);
  const [discard, setDiscard] = useState<"cancel" | "reload" | null>(null);
  const reloadInFlight = useRef<number | null>(null);
  useEffect(() => { const timer = window.setTimeout(() => { setSearch(query); setCursor(""); setHistory([]); }, 300); return () => window.clearTimeout(timer); }, [query]);
  const page = useRemote<ProductPage>(productsPath(merchant.id, { search, sort, cursor }), reload);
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
      const result = await api<ProductCommandResponse>(storePath(merchant.id, `/products${current ? `/${encodeURIComponent(current.id)}` : ""}`), { method: archive ? "DELETE" : current ? "PATCH" : "POST", body: JSON.stringify({ expectedDraftRevision: action.expectedDraftRevision, ...(product ? { product } : {}) }) });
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
  return <section className="merchant-panel product-catalog dashboard-page" aria-label="Ürünler">
    <div className="merchant-section-heading"><p>Fiyat ve durum değişiklikleri, yayına alana kadar sitenizde görünmez.{role === "staff" && " Taslak değişikliklerini mağaza sahibi yayına almalıdır."}</p></div>
    <div className="ui-toolbar dashboard-product-toolbar">
      <Field><FieldLabel htmlFor="product-search">Ürün ara</FieldLabel><Input id="product-search" type="search" placeholder="Ürün adına göre ara" value={query} disabled={disabled || pending || discard !== null || action.kind === "archive"} onChange={event => setQuery(event.target.value)} /></Field>
      <Choice label="Sıralama" value={sort} disabled={disabled || pending || discard !== null || action.kind === "archive"} onChange={value => { setSort(value); setCursor(""); setHistory([]); }} options={[{ id: "name", label: "Ürün adı" }, { id: "price", label: "Fiyat" }, { id: "created", label: "Oluşturulma" }]} />
      <Button disabled={disabled || pending || editing || discard !== null || action.kind === "archive" || page.kind !== "ready"} onClick={() => begin(null)}><HugeiconsIcon icon={Add01Icon} size={18} strokeWidth={1.75} aria-hidden="true" />Ürün ekle</Button>
    </div>
    {action.kind === "none" && <ErrorNotice message={error} />}
    {notice && <p role="status">{notice}</p>}
    {page.kind === "loading" ? <Loading /> : page.kind === "error" ? <>
      <ErrorNotice message={page.message} />
      <Button disabled={disabled || pending || discard !== null} onClick={reloadCatalog}>Yeniden yükle</Button>
    </> : <>
      {page.data.items.length > 0 ? <div className="ui-table-wrap"><table className="ui-table">
        <caption className="sr-only">Taslak ürünler</caption>
        <thead><tr><th>Ürün</th><th>Fiyat</th><th>Durum</th><th className="dashboard-product-actions-column"><span className="dashboard-product-actions-heading">İşlemler</span></th></tr></thead>
        <tbody>{page.data.items.map(product => <tr key={product.id}>
          <th scope="row"><div className="dashboard-product-identity">
            {product.imageUrl ? <img className="dashboard-product-thumbnail" src={product.imageUrl} alt="" loading="lazy" width={40} height={40} /> : <span className="dashboard-product-thumbnail dashboard-product-thumbnail--empty" aria-hidden="true"><HugeiconsIcon icon={PackageIcon} size={20} strokeWidth={1.75} /></span>}
            <span>{product.name}</span>
          </div></th>
          <td className="dashboard-product-price">{money(product.priceMinor, merchant.currency)}</td>
          <td><span className="dashboard-product-status" data-status={product.status ?? "active"}>{product.status === "archived" ? "Arşiv" : product.status === "inactive" ? "Pasif" : "Aktif"}</span></td>
          <td className="dashboard-product-actions-column"><div className="dashboard-product-actions">
            <Button variant="ghost" className="dashboard-product-edit" disabled={disabled || pending || editing || stale || discard !== null || action.kind === "archive"} onClick={() => begin(product)} aria-label={`${product.name} düzenle`}>Düzenle</Button>
            <Tooltip><Button variant="ghost" size="icon" className="dashboard-product-archive" disabled={disabled || pending || editing || stale || discard !== null || action.kind === "archive" || product.status === "archived"} onClick={() => { if (!busy.current && !disabled && discard === null) setAction({ kind: "archive", product, expectedDraftRevision: page.data.revision }); }} aria-label={`${product.name} arşivle`}><HugeiconsIcon icon={Archive02Icon} size={18} strokeWidth={1.75} aria-hidden="true" /></Button><Tooltip.Content>Arşivle</Tooltip.Content></Tooltip>
          </div></td>
        </tr>)}</tbody>
      </table></div> : <div className="dashboard-product-empty">
        <span className="dashboard-product-empty-icon" aria-hidden="true"><HugeiconsIcon icon={PackageIcon} size={28} strokeWidth={1.5} /></span>
        <h2>{search ? "Eşleşen ürün bulunamadı" : "İlk ürününüzü ekleyin"}</h2>
        <p>{search ? "Başka bir ürün adı arayın veya aramanızı temizleyin." : "Ürün adı, fiyat ve görsel ekleyerek kataloğunuzu oluşturmaya başlayın. Ürünleriniz önce taslağa kaydedilir."}</p>
        {search && <Button variant="outline" disabled={disabled || pending || editing || discard !== null || action.kind === "archive"} onClick={() => { setQuery(""); setSearch(""); setCursor(""); setHistory([]); }}>Aramayı temizle</Button>}
      </div>}
      <nav className="merchant-actions dashboard-product-pagination" aria-label="Ürün sayfaları">
        <Button variant="outline" disabled={disabled || history.length === 0 || editing || pending || discard !== null || action.kind === "archive"} onClick={() => { const previous = history.at(-1) ?? ""; setHistory(values => values.slice(0, -1)); setCursor(previous); }}>Önceki</Button>
        <span>Sayfa {history.length + 1}</span>
        <Button variant="outline" disabled={disabled || !page.data.nextCursor || editing || pending || discard !== null || action.kind === "archive"} onClick={() => { if (!page.data.nextCursor) return; setHistory(values => [...values, cursor]); setCursor(page.data.nextCursor); }}>Sonraki</Button>
      </nav>
    </>}
    {editing && <SurfaceDialog
      open
      kind="modal"
      onClose={cancel}
      title={action.product ? "Ürünü düzenle" : "Yeni ürün"}
      description="Değişiklikler taslağa kaydedilir. Yayınlayana kadar sitenizdeki ürün değişmez."
      icon={<HugeiconsIcon icon={PackageIcon} size={22} strokeWidth={1.75} />}
      busy={pending || disabled || discard !== null}
      className="dashboard-product-dialog"
      footer={<>
        <Button variant="outline" disabled={pending || disabled} onClick={cancel}>Vazgeç</Button>
        <Button type="submit" form="product-form" disabled={pending || disabled || discard !== null || stale || !dirty}><HugeiconsIcon icon={FloppyDiskIcon} size={18} strokeWidth={1.75} aria-hidden="true" />{pending ? "Kaydediliyor…" : "Taslağa kaydet"}</Button>
      </>}
    >
      <div className="dashboard-product-feedback">
        <ErrorNotice message={error} />
        {stale && <Button variant="outline" disabled={pending || disabled || discard !== null} onClick={reloadCatalog}>Güncel kataloğu yükle</Button>}
        {pending && <p role="status">{reloadInFlight.current !== null ? "Güncel katalog yükleniyor…" : "Ürün taslağı kaydediliyor…"}</p>}
      </div>
      <form id="product-form" className="merchant-form dashboard-product-form" onSubmit={submit} aria-busy={pending}>
        <Field><FieldLabel htmlFor="product-name">Ürün adı</FieldLabel><Input id="product-name" autoFocus required maxLength={120} value={name} disabled={pending || disabled} onChange={event => setName(event.target.value)} /></Field>
        <Field><FieldLabel htmlFor="product-price">Fiyat · {merchant.currency}</FieldLabel><Input id="product-price" inputMode="decimal" required value={price} disabled={pending || disabled} onChange={event => setPrice(event.target.value)} /></Field>
        <Field><FieldLabel htmlFor="product-image">Ürün görseli URL (isteğe bağlı)</FieldLabel><Input id="product-image" type="url" value={imageUrl} disabled={pending || disabled} onChange={event => setImageUrl(event.target.value)} /></Field>
        <Choice label="Ürün durumu" value={status} disabled={pending || disabled} onChange={setStatus} options={[{ id: "active", label: "Aktif" }, { id: "inactive", label: "Pasif" }, { id: "archived", label: "Arşiv" }]} />
      </form>
      <Confirmation open={discard !== null} autoConfirm={false} title={discard === "reload" ? "Güncel katalog yüklensin mi?" : "Ürün değişikliklerinden vazgeçilsin mi?"} onClose={() => { if (!busy.current) setDiscard(null); }} onConfirm={() => { if (discard !== null) discardChanges(discard); }} busy={pending} confirmLabel={discard === "reload" ? "Vazgeç ve yeniden yükle" : "Değişikliklerden vazgeç"}>
        <p>{discard === "reload" ? "Güncel katalog yüklendiğinde kaydedilmemiş ürün girdilerinizden vazgeçilir." : "Kaydedilmemiş ürün değişiklikleriniz silinir. Kaydedilmiş ve yayındaki ürünler değişmez."}</p>
        <ErrorNotice message={error} />
      </Confirmation>
    </SurfaceDialog>}
    {stale && action.kind === "none" && <Button variant="outline" disabled={pending || disabled} onClick={reloadCatalog}>Güncel kataloğu yükle</Button>}
    <Confirmation open={action.kind === "archive"} autoConfirm={false} title="Ürün arşivlensin mi?" onClose={() => { if (!busy.current && !disabled) setAction({ kind: "none" }); }} onConfirm={() => void mutate(true)} busy={pending || disabled} confirmLabel="Arşivle">
      {action.kind === "archive" && <p>{action.product.name} taslakta arşivlenir; mevcut siparişler ve yayındaki sürüm değişmez.</p>}
      <ErrorNotice message={error} />
      {stale && <Button variant="outline" disabled={pending || disabled} onClick={reloadCatalog}>Güncel kataloğu yükle</Button>}
    </Confirmation>
  </section>;
}
