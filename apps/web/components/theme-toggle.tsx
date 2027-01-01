"use client";

import { MoonIcon, SunIcon } from "lucide-react";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { followOtherTabs, toggleTheme } from "@/lib/theme";

export function ThemeToggle() {
  useEffect(followOtherTabs, []);

  return (
    <Button variant="ghost" size="icon" className="-my-2 -mr-2" onClick={toggleTheme}>
      {/* CSS shows one of each, so they are right before React has started. */}
      <MoonIcon aria-hidden className="dark:hidden" />
      <span className="sr-only dark:hidden">Use dark theme</span>
      <SunIcon aria-hidden className="hidden dark:block" />
      <span className="sr-only not-dark:hidden">Use light theme</span>
    </Button>
  );
}
