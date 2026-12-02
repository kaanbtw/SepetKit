import type { Product, Target } from "@sepetkit/contracts/editor-document";

export const SADE_SOURCE_URL = "/demo-store/";

export const SADE_PRODUCTS: readonly Readonly<Pick<Product, "name" | "priceMinor"> & { imageUrl: string; selector: Target["selector"] }>[] = [
  { name: "Yalın sandalye", priceMinor: 249000, imageUrl: `${SADE_SOURCE_URL}images/chair.jpg`, selector: ".product-grid > .product-card:nth-child(1) .add-button" },
  { name: "Akşam masa lambası", priceMinor: 129000, imageUrl: `${SADE_SOURCE_URL}images/lamp.jpg`, selector: ".product-grid > .product-card:nth-child(2) .add-button" },
  { name: "Kıyı seramik tabak seti", priceMinor: 69000, imageUrl: `${SADE_SOURCE_URL}images/ceramics.jpg`, selector: ".product-grid > .product-card:nth-child(3) .add-button" },
  { name: "Mola seramik fincan", priceMinor: 32000, imageUrl: `${SADE_SOURCE_URL}images/cup.jpg`, selector: ".product-grid > .product-card:nth-child(4) .add-button" },
];
