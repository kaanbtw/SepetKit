import { createRoot } from "react-dom/client";
import "./style.css";

const root = document.getElementById("root");
if (!root) throw new Error("Root element not found");

createRoot(root).render(
  <main className="grid min-h-screen place-items-center bg-neutral-950 px-6 text-neutral-100">
    <div className="space-y-3 text-center">
      <h1 className="text-4xl font-semibold tracking-tight">Sepet</h1>
      <p className="text-sm text-neutral-400">Proje başlangıcı hazır.</p>
    </div>
  </main>,
);
