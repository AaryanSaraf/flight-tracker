/** In localStorage, and on the root element as `data-theme`. Nothing there means the device decides. */
const STORED = "theme";
type Theme = "light" | "dark";

/** Runs before the first paint, so a stored choice doesn't flash the other theme. Storage can be blocked. */
export const applyStoredTheme = `try { const theme = localStorage.getItem("${STORED}"); if (theme) document.documentElement.dataset.theme = theme } catch {}`;

function apply(theme: string | null) {
  if (theme) document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
}

/** The opposite of what is on the screen. If the device wants that too, it decides again from now on. */
export function toggleTheme() {
  const device: Theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  const shown = document.documentElement.dataset.theme ?? device;
  const wanted: Theme = shown === "dark" ? "light" : "dark";
  apply(wanted === device ? null : wanted);
  try {
    if (wanted === device) localStorage.removeItem(STORED);
    else localStorage.setItem(STORED, wanted);
  } catch {
    // Storage is blocked, so the choice lasts as long as the page.
  }
}

/** Keeps up with a choice made in another tab. Returns a function that stops it. */
export function followOtherTabs(): () => void {
  const listening = new AbortController();
  addEventListener("storage", ({ key, newValue }) => key === STORED && apply(newValue), {
    signal: listening.signal,
  });
  return () => listening.abort();
}
