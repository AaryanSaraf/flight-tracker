"use client";

import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import type { BookState } from "@/lib/book-loader";
import { type Flight, titleOf } from "@/lib/flight-book";
import { type Filter, search } from "@/lib/search";

const aircraft = (count: number) => `${count.toLocaleString("en")} aircraft`;

export function SearchBox({
  state,
  typed,
  onType,
  onFlight,
  onFilter,
}: {
  state: BookState;
  typed: string;
  onType: (typed: string) => void;
  onFlight: (flight: Flight) => void;
  onFilter: (filter: Filter) => void;
}) {
  const { book, failing } = state;
  const open = typed.trim() !== "";
  const matches = book && open ? search(book, typed) : null;

  return (
    <Command
      shouldFilter={false}
      label="Search"
      className="relative h-auto shrink-0 overflow-visible rounded-md border border-input bg-card *:data-[slot=command-input-wrapper]:border-0 has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-ring"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !typed) return;
        event.stopPropagation();
        onType("");
      }}
    >
      <CommandInput
        value={typed}
        onValueChange={onType}
        placeholder="Flight, airline or airport"
        className="h-10"
      />
      {open && (
        <CommandList className="absolute inset-x-0 top-full z-10 mt-2 max-h-[min(28rem,60dvh)] rounded-md border bg-popover shadow-md">
          <CommandEmpty className="px-4 py-3 text-left text-sm text-muted-foreground">
            {matches
              ? "Nothing in the air matches. Many flight numbers differ from the callsign, so try the airline or an airport."
              : failing
                ? "Search is unavailable right now. Trying again…"
                : "Getting the list of flights…"}
          </CommandEmpty>
          {matches && matches.flights.length > 0 && (
            <CommandGroup heading="Flights">
              {matches.flights.map((flight) => (
                <CommandItem
                  key={flight.address}
                  value={`flight ${flight.address}`}
                  onSelect={() => onFlight(flight)}
                >
                  <span className="font-medium">{titleOf(flight)}</span>
                  <span className="truncate text-muted-foreground">{flight.airline?.name}</span>
                  {flight.from && flight.to && (
                    <span className="ml-auto whitespace-nowrap text-muted-foreground">
                      {flight.from.iata ?? flight.from.icao} to {flight.to.iata ?? flight.to.icao}
                    </span>
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          {matches && matches.airlines.length > 0 && (
            <CommandGroup heading="Airlines">
              {matches.airlines.map(({ airline, count }) => (
                <CommandItem
                  key={airline.icao}
                  value={`airline ${airline.icao}`}
                  onSelect={() => onFilter({ by: "airline", airline })}
                >
                  <span className="truncate">{airline.name}</span>
                  <span className="ml-auto whitespace-nowrap text-muted-foreground">{aircraft(count)}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          {matches && matches.airports.length > 0 && (
            <CommandGroup heading="Airports">
              {matches.airports.map(({ airport, count }) => (
                <CommandItem
                  key={airport.icao}
                  value={`airport ${airport.icao}`}
                  onSelect={() => onFilter({ by: "airport", airport, direction: "either" })}
                >
                  <span className="font-medium">{airport.iata ?? airport.icao}</span>
                  <span className="truncate">{airport.city || airport.name}</span>
                  <span className="ml-auto whitespace-nowrap text-muted-foreground">{aircraft(count)}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
        </CommandList>
      )}
    </Command>
  );
}
