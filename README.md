# Flight tracker

Live aircraft on a 3D globe, built so that upstream cost doesn't grow with the number of viewers.

**Status**: phase 0. The globe, API and database are connected. There are no aircraft yet.

## Run it

Needs Node 22.18 or newer, pnpm 11 and Docker.

```bash
pnpm install
pnpm db:up      # Postgres on port 5439
pnpm dev        # http://localhost:3000, API on port 4000
```

The page should say "API connected, database up".

## Check it

```bash
pnpm typecheck
pnpm lint         # pnpm lint:fix to fix formatting
pnpm boundaries   # layers and modules only call what they may
pnpm test         # needs nothing else running
pnpm test:db      # needs pnpm db:up
pnpm e2e          # needs pnpm db:up and Google Chrome
```

## Read more

- [Spec](docs/SPEC.md): what it does, targets and limits
- [Technical design](docs/TDD.md): architecture, data flow and every optimisation
- [Plan](docs/PLAN.md): phases, and how the Claude harness is used

Data sources: [The OpenSky Network](https://opensky-network.org) and [adsb.lol](https://adsb.lol) (ODbL). Globe adapted from [Aceternity UI](https://ui.aceternity.com).
