import { Skeleton } from "../components/ui/skeleton";

export function Loading() { return <div role="status" className="ui-loading"><Skeleton className="h-8 w-48" /><Skeleton className="h-40 w-full" /><span className="sr-only">Yükleniyor…</span></div>; }
export function ErrorNotice({ message }: { message: string }) { return message ? <p role="alert" className="merchant-error">{message}</p> : null; }
