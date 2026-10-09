let saved;
try {
  saved = localStorage.getItem("sepet-theme");
} catch {}
const theme = saved === "light" || saved === "dark"
  ? saved
  : matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
document.documentElement.dataset.theme = theme;
document.documentElement.classList.toggle("dark", theme === "dark");
document.documentElement.style.colorScheme = theme;
