-- What one process kept in memory. On Vercel many copies of the API run at once and each can vanish at any
-- moment, so what they must agree on lives here. `snapshot` stays for the `railway` branch, which uses it.

-- The credits of each source, and who is spending them. A copy changes a row only if `revision` is still what
-- it read, so of many that try at the same moment one succeeds.
create table poll_state (
  source text primary key,
  revision integer not null,
  last_poll_at timestamptz,
  credits_left integer not null,
  refill_at timestamptz not null,
  failures integer not null,
  retry_at timestamptz,
  refused_until timestamptz,
  -- A poll is under way until this moment at the latest.
  busy_until timestamptz,
  spare_saved_at timestamptz
);

-- The last few pictures, compressed and ready to send.
create table version (
  source text not null,
  observed_at timestamptz not null,
  -- How many were in the air, shown or not.
  flying integer not null,
  world bytea not null,
  callsigns bytea not null,
  -- Null if there were no routes yet.
  flights bytea,
  primary key (source, observed_at)
);

-- Where each aircraft has been on its current flight.
create table track (
  source text not null,
  icao24 text not null,
  -- Latitude and longitude, oldest first.
  points real[] not null,
  -- When the last point was added, and the heading then.
  kept_at timestamptz not null,
  heading real not null,
  primary key (source, icao24)
);
