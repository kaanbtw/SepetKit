import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { LandingPage } from "./landing-page";

const root = document.getElementById("root");
if (!root) throw new Error("Sayfanın kök öğesi bulunamadı.");

createRoot(root).render(<StrictMode><LandingPage /></StrictMode>);
