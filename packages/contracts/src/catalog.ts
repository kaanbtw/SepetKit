import type { Product, DraftSummary } from "./editor-document";

export type ProductPage = Readonly<{
  items: readonly Product[];
  nextCursor: string | null;
  revision: number;
  siteRevision: number;
}>;
export type ProductCommandResponse = Readonly<{
  item: Product;
  revision: number;
  draftSummary: DraftSummary;
}>;
