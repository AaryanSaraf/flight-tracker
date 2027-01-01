-- Every time we asked a provider for positions, and what it cost.
create table poll (
  id bigint generated always as identity primary key,
  source text not null,
  started_at timestamptz not null,
  duration_ms integer not null,
  credits_left integer not null,
  aircraft integer,
  error text,
  check ((aircraft is null) <> (error is null))
);
create index poll_latest on poll (source, started_at desc);

-- The latest picture from each source, so a restart has something to show without spending credits.
create table snapshot (
  source text primary key,
  observed_at timestamptz not null,
  world bytea not null,
  callsigns text[] not null
);
