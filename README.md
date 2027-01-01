# Flight tracker

Live aircraft on a 3D globe, built so that upstream cost doesn't grow with the number of viewers.

Watch the world's aircraft, live or simulated, search for a flight, airline or airport, and see where a flight comes from and goes to.

**This branch is one of two architectures.** Here the whole site is one process that never stops, ready for Railway. On [`main`](https://github.com/AaryanSaraf/flight-tracker/tree/main) it runs on Vercel, as many short-lived copies that share a database. The README there [compares them](https://github.com/AaryanSaraf/flight-tracker/blob/main/README.md#two-architectures).

## Run it on your computer

You need [Node](https://nodejs.org) 22.18 or newer, [Docker](https://www.docker.com/products/docker-desktop/) running, and pnpm 11 (`npm install -g pnpm@11`).

```bash
git clone --branch railway https://github.com/AaryanSaraf/flight-tracker.git
cd flight-tracker
pnpm install
pnpm db:up      # Postgres in Docker, on port 5439
pnpm dev        # the page on port 3000, the API on port 4000
```

Open http://localhost:3000. You should see a turning globe and between 4,000 and 5,000 simulated aircraft. No account or key is needed.

Stop it with Ctrl+C, and the database with `pnpm db:down`. What it stored stays.

### With real aircraft

1. Make a free account at [OpenSky](https://opensky-network.org) and create an API client on [your account page](https://opensky-network.org/my-opensky/account).
2. Copy `.env.example` to `.env`. It is never committed.
3. In `.env`, set `POSITION_PROVIDER=opensky`, `OPENSKY_CLIENT_ID` and `OPENSKY_CLIENT_SECRET`.
4. Run `pnpm dev` again.

The first start downloads about 15 MB of airlines, airports, routes and aircraft types. Search works once that is done, after about half a minute. From then on only flights with a known route are shown, which is about two in three. OpenSky gives 4,000 credits a day and each update costs 4. The API spreads them over the day, and stops asking when nobody has the page open.

### If something is wrong

| What you see | What to do |
| --- | --- |
| `Cannot connect to the Docker daemon` | Start Docker, then run `pnpm db:up` again |
| `EADDRINUSE` | Another program uses port 3000 or 4000. Stop it first |
| "Can’t reach the flight data" | The API isn't running. Its error is in the terminal where you ran `pnpm dev` |
| "The globe couldn’t load" | Turn on hardware acceleration in the browser's settings |
| No real aircraft appear | OpenSky refuses some networks. Turn off your VPN |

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

## Hosting

This version isn't online, by choice. It is ready to be: the whole site is one container, and CI builds and starts it on every change.

```bash
docker build -t flight-tracker .
docker run --rm -p 8080:8080 -e PORT=8080 flight-tracker   # http://localhost:8080
```

That runs with simulated aircraft and no database. To keep data, or to show real aircraft, give it a Postgres through `DATABASE_URL`. A public site needs OpenSky's written licence, even if it earns nothing. [docs/LAUNCH.md](docs/LAUNCH.md) has the choices, the costs and the steps for Railway.

## Read more

- [Spec](docs/SPEC.md): what it does, targets and limits
- [Technical design](docs/TDD.md): architecture, data flow and every optimisation
- [Plan](docs/PLAN.md): phases, and how the Claude harness is used

Data sources: [The OpenSky Network](https://opensky-network.org), [adsb.lol](https://adsb.lol) (ODbL), [Mictronics' aircraft database](https://github.com/Mictronics/aircraft-database) (ODC-By) and [Virtual Radar Server's standing data](https://github.com/vradarserver/standing-data) (CC0). Positions as described in Schäfer et al., "Bringing Up OpenSky: A Large-scale ADS-B Sensor Network for Research", IPSN 2014. Globe adapted from [Aceternity UI](https://ui.aceternity.com) and [three-globe](https://github.com/vasturiano/three-globe) (MIT). Aeroplane from [Maki](https://github.com/mapbox/maki) (CC0). Controls from [shadcn/ui](https://ui.shadcn.com).
