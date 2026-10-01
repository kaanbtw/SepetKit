import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useState, type PropsWithChildren } from "react";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";

export type ThemePreference = "system" | "light" | "dark";

const storageKey = "sepet-theme";
const systemQuery = "(prefers-color-scheme: dark)";

function parsePreference(value: string | null): ThemePreference {
  return value === "light" || value === "dark" ? value : "system";
}

function initialPreference(): ThemePreference {
  try {
    return parsePreference(window.localStorage.getItem(storageKey));
  } catch {
    return "system";
  }
}

const ThemeContext = createContext<{
  preference: ThemePreference;
  setPreference: (preference: ThemePreference) => void;
} | null>(null);

export function ThemeProvider({ children }: PropsWithChildren) {
  const [preference, updatePreference] = useState<ThemePreference>(initialPreference);

  const setPreference = useCallback((next: ThemePreference) => {
    updatePreference(next);
    try {
      window.localStorage.setItem(storageKey, next);
    } catch {
      // Browsers may deny storage while in-memory theme selection remains available.
    }
  }, []);

  useLayoutEffect(() => {
    const root = document.documentElement;
    const applyTheme = (dark: boolean) => {
      root.dataset.theme = dark ? "dark" : "light";
      root.classList.toggle("dark", dark);
      root.style.colorScheme = dark ? "dark" : "light";
    };

    if (preference !== "system") {
      applyTheme(preference === "dark");
      return;
    }

    const media = window.matchMedia(systemQuery);
    applyTheme(media.matches);
    const onChange = (event: MediaQueryListEvent) => applyTheme(event.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [preference]);

  useEffect(() => {
    let storage: Storage;
    try {
      storage = window.localStorage;
    } catch {
      return;
    }
    const onStorage = (event: StorageEvent) => {
      if (event.storageArea === storage && (event.key === storageKey || event.key === null)) {
        updatePreference(parsePreference(event.newValue));
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  return <ThemeContext.Provider value={{ preference, setPreference }}>{children}</ThemeContext.Provider>;
}

export function ThemeControl() {
  const theme = useContext(ThemeContext);
  if (!theme) throw new Error("ThemeControl requires ThemeProvider");

  return (
    <label className="theme-control">
      <span>Görünüm</span>
      <NativeSelect aria-label="Görünüm" value={theme.preference}
        onChange={(event) => theme.setPreference(parsePreference(event.target.value))}>
        <NativeSelectOption value="system">Sistem</NativeSelectOption>
        <NativeSelectOption value="light">Açık</NativeSelectOption>
        <NativeSelectOption value="dark">Koyu</NativeSelectOption>
      </NativeSelect>
    </label>
  );
}
