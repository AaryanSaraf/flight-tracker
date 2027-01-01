"use client";

import { aircraftAt, type Snapshot } from "@flight-tracker/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { type FlightBook, flightAt, indexOfAddress, titleOf } from "@/lib/flight-book";

const FIRST = 6;
const MORE = 20;

/** Flights by address. Those that are new since the book was made have no name yet, so they are left out. */
export function FlightList({
  addresses,
  book,
  snapshot,
  selected,
  onSelect,
}: {
  addresses: readonly number[];
  book: FlightBook;
  snapshot: Snapshot;
  selected: number | null;
  onSelect: (address: number) => void;
}) {
  const [shown, setShown] = useState(FIRST);
  const rows = addresses.slice(0, shown).flatMap((address) => {
    const named = indexOfAddress(book.addresses, address);
    const index = indexOfAddress(snapshot.columns.address, address);
    return named < 0 || index < 0
      ? []
      : [{ flight: flightAt(book, named), aircraft: aircraftAt(snapshot, index) }];
  });

  return (
    <>
      <ul className="-mx-2 divide-y border-y">
        {rows.map(({ flight, aircraft }) => (
          <li key={flight.address}>
            <button
              type="button"
              aria-current={flight.address === selected}
              onClick={() => onSelect(flight.address)}
              className="flex w-full items-center justify-between gap-4 px-2 py-2.5 text-left outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-current:bg-accent"
            >
              <span className="min-w-0">
                <span className="block font-medium">{titleOf(flight)}</span>
                <span className="block truncate text-sm text-muted-foreground">
                  {flight.from && flight.to
                    ? `${flight.from.iata ?? flight.from.icao} to ${flight.to.iata ?? flight.to.icao}`
                    : (flight.airline?.name ?? "Route not known")}
                </span>
              </span>
              <span className="text-sm whitespace-nowrap text-muted-foreground tabular-nums">
                {aircraft.onGround
                  ? "On the ground"
                  : aircraft.altitudeFeet !== null && `${aircraft.altitudeFeet.toLocaleString("en")} ft`}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {addresses.length > shown && (
        <Button variant="ghost" size="sm" className="-ml-3 self-start" onClick={() => setShown(shown + MORE)}>
          Show more
        </Button>
      )}
    </>
  );
}
