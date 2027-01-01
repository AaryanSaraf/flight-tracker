# Flight tracker

Live aircraft on a 3D globe, built so that upstream cost doesn't grow with the number of viewers.

**Status**: phase 6. Watch the world's aircraft, live or simulated, search for a flight, airline or airport, and see where a flight comes from and goes to. It is ready to go online, and isn't there yet.

## Run it

Needs Node 22.18 or newer, pnpm 11 and Docker.

```bash
pnpm install
pnpm db:up      # Postgres on port 5439
pnpm dev        # http://localhost:3000, API on port 4000
```

The page should show a turning globe and say how many simulated aircraft are in the air, between 4,000 and 5,000.

Aircraft are simulated by default. For real ones, copy `.env.example` to `.env`, add your OpenSky credentials and set `POSITION_PROVIDER=opensky`. The first start then downloads about 15 MB of airlines, airports, routes and aircraft types, and search works once that is done. See what the API serves at http://localhost:4000/v1/live.

## Check it

```bash
pnpm typecheck
pnpm lint         # pnpm lint:fix to fix formatting
pnpm boundaries   # layers and modules only call what they may
pnpm test         # needs nothing else running
pnpm test:db      # needs pnpm db:up
pnpm e2e          # needs pnpm db:up and Google Chrome
pnpm perf         # measures the globe on this computer's GPU, for docs/PERF.md
pnpm load         # measures the API under load, needs pnpm db:up
pnpm build        # the page as plain files, which the API serves online
```

## Read more

- [Spec](docs/SPEC.md): what it does, targets and limits
- [Technical design](docs/TDD.md): architecture, data flow and every optimisation
- [Plan](docs/PLAN.md): phases, and how the Claude harness is used
- [Launch](docs/LAUNCH.md): how it goes online, what it costs and what to check first

Data sources: [The OpenSky Network](https://opensky-network.org), [adsb.lol](https://adsb.lol) (ODbL), [Mictronics' aircraft database](https://github.com/Mictronics/aircraft-database) (ODC-By) and [Virtual Radar Server's standing data](https://github.com/vradarserver/standing-data) (CC0). Positions as described in Schäfer et al., "Bringing Up OpenSky: A Large-scale ADS-B Sensor Network for Research", IPSN 2014. Globe adapted from [Aceternity UI](https://ui.aceternity.com) and [three-globe](https://github.com/vasturiano/three-globe) (MIT). Aeroplane from [Maki](https://github.com/mapbox/maki) (CC0). Controls from [shadcn/ui](https://ui.shadcn.com).
