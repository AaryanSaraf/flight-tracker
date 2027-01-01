-- What the poller had learned by the end of each poll, so a restart doesn't forget it.
alter table poll
  add column refill_at timestamptz,
  add column refused_until timestamptz;
