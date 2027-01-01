"use client";

import { type AircraftDetails, aircraftAt, type Live, read3, type Snapshot } from "@flight-tracker/contracts";
import { XIcon } from "lucide-react";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { BookState } from "@/lib/book-loader";
import { callsignAt, type Flight, type FlightBook, indexOfAddress } from "@/lib/flight-book";
import type { Point } from "@/lib/great-circle";
import type { LiveFeed } from "@/lib/live-feed";
import { nearestTo } from "@/lib/nearby";
import { type Direction, type Filter, passing } from "@/lib/search";
import { FlightCard } from "./flight-card";
import { FlightList } from "./flight-list";
import { SearchBox } from "./search-box";

const NEARBY = 100;
const DIRECTIONS: Record<Direction, string> = { either: "Either", from: "From", to: "To" };

function FilterHeading({
  filter,
  count,
  onChange,
}: {
  filter: Filter;
  count: number;
  onChange: (filter: Filter | null) => void;
}) {
  const aircraft = `${count.toLocaleString("en")} aircraft`;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="truncate font-medium">
            {filter.by === "airline" ? filter.airline.name : filter.airport.name}
          </h2>
          <p role="status" className="text-sm text-muted-foreground">
            {filter.by === "airline" ? aircraft : `${aircraft} with a known route`}
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="-mt-1.5 -mr-2"
          aria-label="Show all aircraft again"
          onClick={() => onChange(null)}
        >
          <XIcon />
        </Button>
      </div>
      {filter.by === "airport" && (
        <ToggleGroup
          type="single"
          size="sm"
          spacing={1}
          aria-label="Direction"
          value={filter.direction}
          onValueChange={(value) => value && onChange({ ...filter, direction: value as Direction })}
        >
          {Object.entries(DIRECTIONS).map(([direction, name]) => (
            <ToggleGroupItem key={direction} value={direction}>
              {name}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      )}
    </div>
  );
}

/** By name, so that the list stays as it is when the next version arrives. */
function addressesOf(book: FlightBook, filter: Filter): number[] {
  return passing(book, filter)
    .map((index) => ({ address: read3(book.addresses, index), name: callsignAt(book, index) }))
    .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }))
    .map(({ address }) => address);
}

export type FlightPanelProps = {
  feed: LiveFeed;
  latest: { live: Live; snapshot: Snapshot } | null;
  bookState: BookState;
  typed: string;
  onType: (typed: string) => void;
  filter: Filter | null;
  onFilter: (filter: Filter | null) => void;
  flight: Flight | null;
  details: AircraftDetails | null;
  /** The place in the middle of the view. */
  middle: Point;
  onChoose: (address: number) => void;
  onClose: () => void;
};

export function FlightPanel(props: FlightPanelProps) {
  const { latest, bookState, typed, onType, filter, onFilter, flight, details, middle, onChoose } = props;
  const { book } = bookState;
  const snapshot = latest?.snapshot;
  const addresses = useMemo(() => {
    if (!snapshot || !book) return [];
    return filter ? addressesOf(book, filter) : nearestTo(snapshot, middle, NEARBY);
  }, [snapshot, book, filter, middle]);
  const index = snapshot && flight ? indexOfAddress(snapshot.columns.address, flight.address) : -1;

  return (
    <section aria-label="Flights" className="flex min-h-0 flex-col gap-5 overflow-y-auto px-8 pt-1 pb-6">
      <SearchBox
        state={bookState}
        typed={typed}
        onType={onType}
        onFlight={({ address }) => onChoose(address)}
        onFilter={onFilter}
      />
      {flight && (
        <FlightCard
          feed={props.feed}
          flight={flight}
          aircraft={snapshot && index >= 0 ? aircraftAt(snapshot, index) : null}
          details={details}
          listed={book !== null && indexOfAddress(book.addresses, flight.address) >= 0}
          onClose={props.onClose}
        />
      )}
      {snapshot && book && (
        <div className="flex flex-col gap-3">
          {filter ? (
            <FilterHeading filter={filter} count={addresses.length} onChange={onFilter} />
          ) : (
            <h2 className="font-medium">In view</h2>
          )}
          <FlightList
            // A new search starts with a short list again.
            key={filter ? JSON.stringify(filter) : "in view"}
            addresses={addresses}
            book={book}
            snapshot={snapshot}
            selected={flight?.address ?? null}
            onSelect={onChoose}
          />
        </div>
      )}
      {latest && latest.live.source !== "simulated" && (
        <p className="mt-auto text-sm text-muted-foreground">
          Routes from{" "}
          <a href="https://www.adsb.lol" className="underline underline-offset-2 hover:text-foreground">
            adsb.lol
          </a>
          , aircraft types from{" "}
          <a
            href="https://github.com/Mictronics/aircraft-database"
            className="underline underline-offset-2 hover:text-foreground"
          >
            Mictronics
          </a>
        </p>
      )}
    </section>
  );
}
