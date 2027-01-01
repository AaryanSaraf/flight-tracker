"use client";

import type { AircraftDetails, Airport, SnapshotAircraft } from "@flight-tracker/contracts";
import { PlaneIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ageInWords, isStale } from "@/lib/age";
import { type Flight, titleOf } from "@/lib/flight-book";
import type { LiveFeed } from "@/lib/live-feed";
import { inHours, progressOf } from "@/lib/progress";
import { restOfRoute } from "@/lib/rest-of-route";
import { useAge } from "./use-age";

/** "BOEING 777-300ER" shouts. Words with digits, and short ones such as ATR, are names and stay. */
const calmly = (type: string) =>
  type.replace(/\b[A-Z]{4,}\b/g, (word) => word.charAt(0) + word.slice(1).toLowerCase());

function Stop({ airport, end }: { airport: Airport; end?: boolean }) {
  return (
    <div className={end ? "min-w-0 text-right" : "min-w-0"}>
      <p className="text-3xl font-medium tracking-tight">{airport.iata ?? airport.icao}</p>
      <p className="truncate text-sm text-muted-foreground" title={airport.name}>
        {airport.city || airport.name}
      </p>
    </div>
  );
}

const inWords = new Intl.ListFormat("en");
const named = (airports: readonly Airport[]) =>
  inWords.format(airports.map(({ city, name, iata, icao }) => `${city || name} (${iata ?? icao})`));

function Way({
  aircraft,
  from,
  to,
  stops,
  old,
}: {
  aircraft: SnapshotAircraft;
  from: Airport;
  to: Airport;
  stops: readonly Airport[];
  /** Its position is too old to say how much time is left. */
  old: boolean;
}) {
  const { share, minutesLeft } = progressOf(aircraft, from, to);
  const { before, after } = restOfRoute(stops, from, to);
  const percent = Math.round(share * 100);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex justify-between gap-4">
        <Stop airport={from} />
        <Stop airport={to} end />
      </div>
      <div
        role="progressbar"
        aria-label="Way flown"
        aria-valuenow={percent}
        aria-valuetext={`${percent}% of the way`}
        className="relative mx-2 h-4"
      >
        <div className="absolute inset-x-0 top-1/2 -mx-2 border-t border-dashed border-muted-foreground/50" />
        <div
          className="absolute top-1/2 left-0 -ml-2 h-0.5 -translate-y-1/2 bg-route"
          style={{ width: `calc(${percent}% + 8px)` }}
        />
        <PlaneIcon
          aria-hidden
          className="absolute top-0 size-4 -translate-x-1/2 rotate-45 fill-route text-route"
          style={{ left: `${percent}%` }}
        />
      </div>
      <div className="text-sm text-muted-foreground empty:hidden">
        {minutesLeft !== null && !old && <p>About {inHours(minutesLeft)} left</p>}
        {before.length > 0 && <p>Came from {named(before.slice(0, -1))}</p>}
        {after.length > 0 && <p>Continues to {named(after.slice(1))}</p>}
      </div>
    </div>
  );
}

function Fact({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-muted-foreground">{name}</dt>
      <dd className="tabular-nums">{children}</dd>
    </div>
  );
}

export function FlightCard({
  feed,
  flight,
  aircraft,
  details,
  listed,
  onClose,
}: {
  feed: LiveFeed;
  flight: Flight;
  /** Null once it is no longer in the picture. */
  aircraft: SnapshotAircraft | null;
  details: AircraftDetails | null;
  /** False until the list of flights has arrived. Before that, nobody can say that its route isn't known. */
  listed: boolean;
  onClose: () => void;
}) {
  const title = titleOf(flight);
  // Its position was already this old when the picture was taken.
  const age = (useAge(feed) ?? 0) + (aircraft?.positionAgeSeconds ?? 0);
  const old = isStale(age);
  return (
    <Card role="region" aria-label={`Flight ${title}`} className="gap-5 rounded-lg p-5 shadow-none">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-xl font-medium">{title}</h2>
          {flight.airline && <p className="text-sm text-muted-foreground">{flight.airline.name}</p>}
        </div>
        <Button variant="ghost" size="icon" className="-mt-2 -mr-2" aria-label="Close" onClick={onClose}>
          <XIcon />
        </Button>
      </div>

      {!aircraft && (
        <p className="text-sm">
          This aircraft is no longer in the picture. It may have landed, left the area with receivers, or have
          no known route.
        </p>
      )}
      {aircraft && old && <p className="text-sm">Last seen {ageInWords(age)}</p>}
      {aircraft && flight.from && flight.to && (
        <Way aircraft={aircraft} from={flight.from} to={flight.to} stops={details?.stops ?? []} old={old} />
      )}
      {aircraft && listed && !(flight.from && flight.to) && (
        <p className="text-sm text-muted-foreground">Its route isn’t known.</p>
      )}

      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-t pt-4 empty:hidden">
        {aircraft && (
          <>
            <Fact name="Altitude">
              {aircraft.altitudeFeet === null
                ? "Not reported"
                : `${aircraft.altitudeFeet.toLocaleString("en")} ft`}
            </Fact>
            <Fact name="Ground speed">{aircraft.groundSpeedKnots} knots</Fact>
          </>
        )}
        {details?.type && <Fact name="Aircraft">{calmly(details.type)}</Fact>}
        {details?.registration && <Fact name="Registration">{details.registration}</Fact>}
        {flight.callsign && flight.callsign !== title && <Fact name="Callsign">{flight.callsign}</Fact>}
      </dl>
    </Card>
  );
}
