"use client";

import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { SPIN_MINUTES, type SpinSpeed } from "@/lib/spin";

const SPEEDS = Object.keys(SPIN_MINUTES) as SpinSpeed[];

export function SpinControl({ speed, onChange }: { speed: SpinSpeed; onChange: (speed: SpinSpeed) => void }) {
  return (
    <div className="flex items-center gap-2 rounded-md border border-input bg-background p-1 pl-3">
      <span id="spin" className="text-sm text-muted-foreground">
        Spin
      </span>
      <ToggleGroup
        type="single"
        size="sm"
        spacing={1}
        aria-labelledby="spin"
        value={speed}
        // Choosing the current speed again sends an empty value, and there is always a speed.
        onValueChange={(value) => value && onChange(value as SpinSpeed)}
      >
        {SPEEDS.map((name) => (
          <ToggleGroupItem key={name} value={name} className="capitalize">
            {name}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}
