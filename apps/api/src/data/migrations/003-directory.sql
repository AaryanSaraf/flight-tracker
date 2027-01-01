-- Who flies where, and in what. Replaced from downloaded files, see data/directory-store.ts.
create table airline (
  icao text primary key,
  iata text,
  name text not null
);
create table airport (
  icao text primary key,
  iata text,
  name text not null,
  city text not null,
  latitude double precision not null,
  longitude double precision not null
);
create table route (
  -- Without leading zeros in its number.
  callsign text primary key,
  -- Airports in the order they are flown to. Two, unless the flight has stops.
  stops text[] not null
);
create table aircraft (
  icao24 text primary key,
  registration text,
  type text
);
create table directory_import (
  name text primary key,
  finished_at timestamptz not null,
  rows integer not null
);
