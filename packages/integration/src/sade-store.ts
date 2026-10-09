import type { Product, Target } from "@sepetkit/contracts/editor-document";

export const SADE_SOURCE_URL = "https://sade-ecommerce-demo.alsokaan.workers.dev/";

export const SADE_PRODUCTS: readonly Readonly<Pick<Product, "name" | "priceMinor"> & { imageUrl: string; selector: Target["selector"] }>[] = [
  { name: "Yalın sandalye", priceMinor: 249000, imageUrl: new URL("images/chair.jpg", SADE_SOURCE_URL).href, selector: ".product-grid > .product-card:nth-child(1) .add-button" },
  { name: "Akşam masa lambası", priceMinor: 129000, imageUrl: new URL("images/lamp.jpg", SADE_SOURCE_URL).href, selector: ".product-grid > .product-card:nth-child(2) .add-button" },
  { name: "Kıyı seramik tabak seti", priceMinor: 69000, imageUrl: new URL("images/ceramics.jpg", SADE_SOURCE_URL).href, selector: ".product-grid > .product-card:nth-child(3) .add-button" },
  { name: "Mola seramik fincan", priceMinor: 32000, imageUrl: new URL("images/cup.jpg", SADE_SOURCE_URL).href, selector: ".product-grid > .product-card:nth-child(4) .add-button" },
];
