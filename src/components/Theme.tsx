"use client";

import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { cx } from "@/lib/format";

const KEY = "lcp.theme";
type Theme = "light" | "dark";

/**
 * Runs in <head> before first paint (no flash of the wrong theme): an explicit choice in localStorage wins,
 * otherwise the OS preference. Kept as a plain string so it can be inlined by the root layout.
 */
export const themeScript = `(function(){try{var t=localStorage.getItem("${KEY}");var d=t?t==="dark":window.matchMedia("(prefers-color-scheme: dark)").matches;var r=document.documentElement;r.classList.toggle("dark",d);r.style.colorScheme=d?"dark":"light";}catch(e){}})();`;

function apply(t: Theme) {
  const root = document.documentElement;
  root.classList.toggle("dark", t === "dark");
  root.style.colorScheme = t;
}

function useTheme() {
  const [theme, setTheme] = useState<Theme | null>(null); // null until mounted: server can't know the theme
  useEffect(() => {
    setTheme(document.documentElement.classList.contains("dark") ? "dark" : "light");
    // enable colour transitions only after the first paint
    const id = requestAnimationFrame(() => document.documentElement.classList.add("theme-ready"));
    // follow OS changes until the user picks a theme explicitly
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onOs = (e: MediaQueryListEvent) => {
      try {
        if (localStorage.getItem(KEY)) return;
      } catch {
        /* storage unavailable */
      }
      const t: Theme = e.matches ? "dark" : "light";
      apply(t);
      setTheme(t);
    };
    // keep several open tabs / toggle instances in step
    const onSync = (e: Event) => setTheme((e as CustomEvent<Theme>).detail);
    const onStorage = (e: StorageEvent) => {
      if (e.key !== KEY || (e.newValue !== "dark" && e.newValue !== "light")) return;
      apply(e.newValue);
      setTheme(e.newValue);
    };
    mq.addEventListener("change", onOs);
    window.addEventListener("lcp-theme", onSync);
    window.addEventListener("storage", onStorage);
    return () => {
      cancelAnimationFrame(id);
      mq.removeEventListener("change", onOs);
      window.removeEventListener("lcp-theme", onSync);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const toggle = () => {
    const next: Theme = document.documentElement.classList.contains("dark") ? "light" : "dark";
    apply(next);
    try {
      localStorage.setItem(KEY, next);
    } catch {
      /* ignore */
    }
    window.dispatchEvent(new CustomEvent("lcp-theme", { detail: next }));
  };
  return { theme, toggle };
}

/** Sun / Moon appearance toggle (page header + sidebar). `withLabel` also shows the current mode as text. */
export function ThemeToggle({ className, withLabel }: { className?: string; withLabel?: boolean }) {
  const { theme, toggle } = useTheme();
  const dark = theme === "dark";
  const label = dark ? "Switch to light mode" : "Switch to dark mode";
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={label}
      title={label}
      className={cx(
        "press group inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md border border-line bg-surface text-muted transition-colors hover:border-line-strong hover:text-ink",
        withLabel ? "px-2.5 text-[12px]" : "w-8",
        className,
      )}
    >
      <span className="relative h-[15px] w-[15px]">
        <Sun size={15} strokeWidth={1.75} className={cx("absolute inset-0 transition-[opacity,transform] duration-300 ease-spring", dark ? "rotate-90 scale-50 opacity-0" : "rotate-0 scale-100 opacity-100")} />
        <Moon size={15} strokeWidth={1.75} className={cx("absolute inset-0 transition-[opacity,transform] duration-300 ease-spring", dark ? "rotate-0 scale-100 opacity-100" : "-rotate-90 scale-50 opacity-0")} />
      </span>
      {withLabel && <span suppressHydrationWarning>{theme === null ? "Appearance" : dark ? "Dark" : "Light"}</span>}
    </button>
  );
}
