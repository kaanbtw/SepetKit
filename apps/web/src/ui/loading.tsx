export function Loading() { return <div role="status" className="ui-loading"><span className="ui-loading-indicator" aria-hidden="true" /><span>Yükleniyor…</span></div>; }
export function ErrorNotice({ message }: { message: string }) { return message ? <p role="alert" className="merchant-error">{message}</p> : null; }
