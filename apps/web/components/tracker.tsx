"use client";

import { aircraftAt } from "@flight-tracker/contracts";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { createBookLoader } from "@/lib/book-loader";
import { type Flight, flightAt, indexOfAddress, toIcao24 } from "@/lib/flight-book";
import { type Point, pointAt } from "@/lib/great-circle";
import { createLiveFeed } from "@/lib/live-feed";
import { restOfRoute } from "@/lib/rest-of-route";
import type { Filter } from "@/lib/search";
import { FeedStatus } from "./feed-status";
import { FlightPanel } from "./flight-panel";
import { GlobeView } from "./globe-view";
import { useAircraftDetails } from "./use-aircraft-details";

/** Keeps the chosen aircraft in the address bar, so a reload or a shared link shows the same one. */
const LINK = "aircraft";
const linkedAircraft = () => {
  const icao24 = new URLSearchParams(location.search).get(LINK);
  return icao24 && /^[0-9a-f]{6}$/.test(icao24) ? Number.parseInt(icao24, 16) : null;
};
function link(address: number | null) {
  const url = new URL(location.href);
  if (address === null) url.searchParams.delete(LINK);
  else url.searchParams.set(LINK, toIcao24(address));
  history.replaceState(null, "", url);
}

/** Before the globe says what it shows: its opening view. */
const OPENING: Point = [0, 0.53, 0.85];

/** Shares one feed, one flight book and the visitor's choices between the globe and the panel. */
export function Tracker() {
  const [feed] = useState(() => createLiveFeed());
  const [books] = useState(() => createBookLoader(feed));
  useEffect(() => {
    const stops = [feed.start(), books.start()];
    return () => {
      for (const stop of stops) stop();
    };
  }, [feed, books]);
  const { latest } = useSyncExternalStore(feed.subscribe, feed.state, feed.state);
  const bookState = useSyncExternalStore(books.subscribe, books.state, books.state);
  const { book } = bookState;

  const [selected, setSelected] = useState<number | null>(null);
  const [filter, setFilter] = useState<Filter | null>(null);
  const [typed, setTyped] = useState("");
  const [middle, setMiddle] = useState<Point>(OPENING);
  const [target, setTarget] = useState<{ point: Point } | null>(null);

  // It took off after the book was made.
  const isNew =
    selected !== null &&
    book !== null &&
    latest !== null &&
    indexOfAddress(book.addresses, selected) < 0 &&
    indexOfAddress(latest.snapshot.columns.address, selected) >= 0;
  useEffect(() => books.keepFresh(typed !== "" || filter !== null || isNew), [books, typed, filter, isNew]);

  const select = useCallback((address: number | null) => {
    setSelected(address);
    setTyped("");
    link(address);
  }, []);

  /** Selects it and turns the globe to it, for those who chose it anywhere but on the globe. */
  const choose = useCallback(
    (address: number) => {
      select(address);
      const snapshot = feed.state().latest?.snapshot;
      const index = snapshot ? indexOfAddress(snapshot.columns.address, address) : -1;
      if (snapshot && index >= 0) setTarget({ point: pointAt(aircraftAt(snapshot, index)) });
    },
    [feed, select],
  );

  useEffect(() => {
    const address = linkedAircraft();
    if (address === null) return;
    const unsubscribe = feed.subscribe(() => {
      if (!feed.state().latest) return;
      unsubscribe();
      choose(address);
    });
    return () => void unsubscribe();
  }, [feed, choose]);

  const flight = useMemo((): Flight | null => {
    if (selected === null) return null;
    const index = book ? indexOfAddress(book.addresses, selected) : -1;
    if (book && index >= 0) return flightAt(book, index);
    return { address: selected, callsign: "", airline: null, flightNumber: null, from: null, to: null };
  }, [book, selected]);
  const details = useAircraftDetails(selected, latest?.live.version);
  const route = useMemo(
    () =>
      flight && {
        from: flight.from,
        to: flight.to,
        path: details?.path ?? [],
        rest: restOfRoute(details?.stops ?? [], flight.from, flight.to),
      },
    [flight, details],
  );

  return (
    <div className="grid h-dvh grid-rows-[auto_1fr]">
      <header className="flex flex-wrap items-baseline justify-between gap-x-6 px-8 py-5">
        <h1 className="text-xl font-medium tracking-tight">Flight tracker</h1>
        <FeedStatus feed={feed} />
      </header>
      <main className="grid min-h-0 grid-rows-[1fr_1fr] md:grid-cols-[26rem_1fr] md:grid-rows-1">
        <FlightPanel
          feed={feed}
          latest={latest}
          bookState={bookState}
          typed={typed}
          onType={setTyped}
          filter={filter}
          onFilter={(next) => {
            // A new airport, and not only another direction.
            if (next?.by === "airport" && !(filter?.by === "airport" && filter.airport === next.airport))
              setTarget({ point: pointAt(next.airport) });
            setFilter(next);
            setTyped("");
          }}
          flight={flight}
          details={details}
          middle={middle}
          onChoose={choose}
          onClose={() => select(null)}
        />
        <div className="min-h-0 min-w-0 max-md:order-first">
          <GlobeView
            feed={feed}
            choice={{ book, filter, selected, route, onSelect: select }}
            target={target}
            busy={selected !== null || filter !== null || typed !== ""}
            onMiddleChange={setMiddle}
          />
        </div>
      </main>
    </div>
  );
}
