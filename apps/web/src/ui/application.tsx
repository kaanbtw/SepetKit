import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Label, ListBox, Modal, Select, TextArea } from "@heroui/react";
import type { ChangeEvent, PropsWithChildren } from "react";
import { Button } from "../components/ui/button";
import { Skeleton } from "../components/ui/skeleton";
import { Input } from "../components/ui/input";
import { Field, FieldLabel } from "../components/ui/field";
import type { CheckoutCustomer } from "@sepetkit/contracts/commerce";
import { localDevelopment } from "../development";

export class ApiError extends Error { constructor(public status: number, message: string, public code?: string) { super(message); } }
export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { ...options, credentials: "same-origin", cache: "no-store", headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...options.headers } });
  if (!response.ok) {
    let code: string | undefined;
    try {
      const body: unknown = await response.json();
      if (body && typeof body === "object" && "error" in body && typeof body.error === "string" && /^[a-z_]{1,80}$/.test(body.error)) code = body.error;
    } catch {}
    throw new ApiError(response.status, code === "live_payments_disabled" ? "Bu geliştirme ortamında yalnızca test ödemesi yapılabilir. Mağazanın ödeme modunu Test olarak kaydedin." : response.status === 409 ? "Bilgiler başka bir oturumda değişti. Girdileriniz korundu; güncel bilgileri yükleyin." : response.status === 401 ? "Oturumunuz sona erdi. Yeniden giriş yapın." : response.status === 403 ? "Bu mağazada işlem yapma yetkiniz yok." : response.status === 400 ? "Girdiğiniz bilgileri kontrol edin." : "İşlem tamamlanamadı. Bağlantınızı kontrol edip tekrar deneyin.", code);
  }
  return response.json();
}
export function storePath(id: string, suffix = ""): string { return `/api/merchants/${encodeURIComponent(id)}${suffix}`; }
export function errorText(error: unknown): string { return error instanceof Error ? error.message : "İşlem tamamlanamadı."; }
export type Remote<T> = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; data: T; requestRevision: number };
export function useRemote<T>(path: string | null, revision = 0) {
  const [state, setState] = useState<Remote<T>>({ kind: "loading" });
  const previousPath = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const controller = new AbortController();
    if (previousPath.current !== path) {
      setState({ kind: "loading" });
    }
    previousPath.current = path;
    if (path !== null) {
      void api<T>(path, { signal: controller.signal })
        .then(data => {
          if (!controller.signal.aborted) {
            setState({ kind: "ready", data, requestRevision: revision });
          }
        })
        .catch(error => {
          if (!controller.signal.aborted) {
            setState({ kind: "error", message: errorText(error) });
          }
        });
    }
    return () => controller.abort();
  }, [path, revision]);
  return previousPath.current === path
    ? state
    : { kind: "loading" } satisfies Remote<T>;
}
export function Loading() { return <div role="status" className="ui-loading"><Skeleton className="h-8 w-48" /><Skeleton className="h-40 w-full" /><span className="sr-only">Yükleniyor…</span></div>; }
export function ErrorNotice({ message }: { message: string }) { return message ? <p role="alert" className="merchant-error">{message}</p> : null; }
export type CustomerErrors = Partial<Record<keyof CheckoutCustomer, string>>;
const customerFields = [
  { key: "name", label: "Ad soyad", minLength: 2, maxLength: 60, autoComplete: "name", type: "text", message: "Ad soyad 2–60 karakter olmalı; kontrol karakteri içermemeli." },
  { key: "email", label: "E-posta", minLength: 1, maxLength: 100, autoComplete: "email", type: "email", message: "En fazla 100 karakterlik geçerli bir e-posta girin; yalnızca ASCII karakterleri kullanın." },
  { key: "phone", label: "Telefon", minLength: 7, maxLength: 20, autoComplete: "tel", type: "tel", message: "Telefon 7–20 karakter olmalı; rakam, boşluk ve + ( ) . - kullanabilirsiniz." },
  { key: "address", label: "Fatura / teslimat adresi", minLength: 5, maxLength: 400, autoComplete: "street-address", type: "text", message: "Adres 5–400 karakter olmalı; kontrol karakteri içermemeli." },
] as const;
export function checkoutCustomerErrors(customer: CheckoutCustomer, rejection?: ApiError): CustomerErrors {
  const normalized = { name: customer.name.trim().normalize("NFC"), email: customer.email.trim().toLowerCase(), phone: customer.phone.trim(), address: customer.address.trim().normalize("NFC") };
  const errors: CustomerErrors = {};
  for (const field of customerFields) {
    const value = normalized[field.key];
    if (value.length < field.minLength || value.length > field.maxLength || /[\u0000-\u001f\u007f]/.test(value) || rejection?.code === `invalid_customer_${field.key}`) errors[field.key] = field.message;
  }
  if (!/^[\x21-\x7e]+$/.test(normalized.email) || !/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(normalized.email) || /@(?:accounts\.)?invalid$/.test(normalized.email)) errors.email = customerFields[1].message;
  if (!/^[+0-9() .-]{7,20}$/.test(normalized.phone)) errors.phone = customerFields[2].message;
  return errors;
}
export function isCheckoutValidationRejection(error: unknown): error is ApiError {
  return error instanceof ApiError && error.status === 400 && ["invalid_customer", "invalid_customer_name", "invalid_customer_email", "invalid_customer_phone", "invalid_customer_address", "invalid_checkout", "invalid_items", "invalid_amount"].includes(error.code ?? "");
}
export function CheckoutCustomerFields({ customer, errors, disabled, prefix, onChange }: { customer: CheckoutCustomer; errors: CustomerErrors; disabled: boolean; prefix: string; onChange: (field: keyof CheckoutCustomer, value: string) => void }) {
  return <>{customerFields.map(field => {
    const id = `${prefix}-${field.key}`;
    const props = { id, autoComplete: field.autoComplete, required: true, minLength: field.minLength, maxLength: field.maxLength, value: customer[field.key], disabled, "aria-invalid": Boolean(errors[field.key]), "aria-describedby": errors[field.key] ? `${id}-error` : undefined, onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange(field.key, event.target.value) };
    return <Field key={field.key}><FieldLabel htmlFor={id}>{field.label}</FieldLabel>{field.key === "address" ? <TextArea {...props} /> : <Input {...props} type={field.type} />}{errors[field.key] && <p id={`${id}-error`} className="merchant-error" role="alert">{errors[field.key]}</p>}</Field>;
  })}</>;
}
export function Choice({ label, value, options, onChange, disabled, id }: { label: string; value: string; options: readonly { id: string; label: string }[]; onChange: (value: string) => void; disabled?: boolean; id?: string }) {
  return (
    <Select
      id={id}
      value={value}
      placeholder={options.length === 0 ? "Seçenek yok" : "Seçin"}
      onChange={key => { if (key !== null) onChange(String(key)); }}
      isDisabled={disabled || options.length === 0}
      className="ui-choice"
    >
      <Label>{label}</Label>
      <Select.Trigger><Select.Value /><Select.Indicator /></Select.Trigger>
      <Select.Popover>
        <ListBox>
          {options.map(option => (
            <ListBox.Item key={option.id} id={option.id} textValue={option.label}>
              {option.label}
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  );
}
export function Confirmation({ open, title, children, onClose, onConfirm, busy, autoConfirm = true, confirmLabel = "Onayla" }: PropsWithChildren<{ open: boolean; title: string; onClose: () => void; onConfirm: () => void; busy?: boolean; autoConfirm?: boolean; confirmLabel?: string }>) {
  const attempted = useRef(false);
  useEffect(() => {
    if (!open) { attempted.current = false; return; }
    if (busy || attempted.current || !autoConfirm || !localDevelopment()) return;
    attempted.current = true;
    onConfirm();
  }, [open, busy, autoConfirm, onConfirm]);
  return <Modal isOpen={open} onOpenChange={value => { if (!value && !busy) onClose(); }}><Modal.Backdrop isDismissable={!busy} isKeyboardDismissDisabled={busy}><Modal.Container><Modal.Dialog><Modal.Header><Modal.Heading>{title}</Modal.Heading></Modal.Header><Modal.Body style={{ color: "var(--merchant-muted)" }}>{children}</Modal.Body><Modal.Footer style={{ flexWrap: "wrap" }}><Button autoFocus variant="outline" style={{ maxWidth: "100%", whiteSpace: "normal", overflowWrap: "anywhere" }} disabled={busy} onClick={() => { if (!busy) onClose(); }}>Vazgeç</Button><Button style={{ maxWidth: "100%", whiteSpace: "normal", overflowWrap: "anywhere" }} disabled={busy} onClick={() => { if (!busy) onConfirm(); }}>{busy ? "İşleniyor…" : confirmLabel}</Button></Modal.Footer></Modal.Dialog></Modal.Container></Modal.Backdrop></Modal>;
}
const dirtyOwners = new Set<symbol>();
const pendingOwners = new Set<symbol>();
const pendingListeners = new Set<() => void>();
export function hasPendingChanges(): boolean { return pendingOwners.size > 0; }
function subscribePendingChanges(listener: () => void): () => void { pendingListeners.add(listener); return () => { pendingListeners.delete(listener); }; }
export function usePendingChanges(): boolean { return useSyncExternalStore(subscribePendingChanges, hasPendingChanges, hasPendingChanges); }
export function clearDirtyChanges(): void { dirtyOwners.clear(); delete document.documentElement.dataset.unsaved; }
export function useDirty(dirty: boolean, pending = false) {
  const [owner] = useState(() => Symbol());
  useEffect(() => {
    const id = owner;
    if (dirty) dirtyOwners.add(id);
    if (pending) pendingOwners.add(id);
    for (const listener of pendingListeners) listener();
    const node = document.documentElement;
    if (dirtyOwners.size > 0) node.dataset.unsaved = "true";
    const handler = (event: BeforeUnloadEvent) => { if (localDevelopment() ? hasPendingChanges() : dirtyOwners.has(id)) { event.preventDefault(); event.returnValue = ""; } };
    if (dirty || pending) window.addEventListener("beforeunload", handler);
    return () => {
      window.removeEventListener("beforeunload", handler);
      dirtyOwners.delete(id); pendingOwners.delete(id);
      for (const listener of pendingListeners) listener();
      if (dirtyOwners.size === 0) delete node.dataset.unsaved;
    };
  }, [dirty, pending, owner]);
}
export function money(amount: number, currency: string): string { return new Intl.NumberFormat("tr-TR", { style: "currency", currency }).format(amount / 100); }
