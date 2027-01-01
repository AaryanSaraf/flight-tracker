# Flight tracker

Live aircraft on a 3D globe, built so that upstream cost doesn't grow with the number of viewers.

Watch the world's aircraft, search for a flight, airline or airport, and see where a flight comes from and goes to. **[Open it](https://flight-tracker-indol-nine.vercel.app).** The version on Vercel shows **simulated** aircraft. For real ones, run it on your own computer: showing them to the public needs OpenSky's permission, which this project doesn't have yet.

## Two architectures

The same site is built in two ways, on two branches. The page looks and works the same in both.

| | [`main`](https://github.com/AaryanSaraf/flight-tracker/tree/main), for Vercel | [`railway`](https://github.com/AaryanSaraf/flight-tracker/tree/railway), for Railway |
| --- | --- | --- |
| The server | Many short-lived copies, started when somebody asks | One process that never stops |
| When it asks for new positions | When a visitor asks and an update is due | On a timer, while somebody watches |
| Who may ask | Whichever copy claims it first, in one database update | There is only one |
| Credits, last pictures and paths flown | In Postgres, shared by all copies | In memory, with a copy in Postgres |
| The page's files | On Vercel's CDN | Sent by the same process |
| If the database is down | The CDN's last picture, or a spare copy. No new positions | New positions keep coming |
| In a crowd | More copies start, and the CDN answers nearly everybody | One process, tested up to 8,000 requests a second |
| Goes online as | Two Vercel services, from [vercel.json](vercel.json) | One container, from its `Dockerfile` |

One long-running process suits this site better, because its main job is to do something every 96 seconds. The Vercel version is here to show what changes when a server can't remember anything. [The design](docs/TDD.md#many-copies-and-no-memory) explains how.

## Run it on your computer

You need [Node](https://nodejs.org) 22.18 or newer, [Docker](https://www.docker.com/products/docker-desktop/) running, and pnpm 11 (`npm install -g pnpm@11`).

```bash
git clone https://github.com/AaryanSaraf/flight-tracker.git
cd flight-tracker
pnpm install
pnpm db:up      # Postgres in Docker, on port 5439
pnpm dev        # the page on port 3000, the API on port 4000
```

Open http://localhost:3000. You should see a turning globe and between 4,000 and 5,000 simulated aircraft. No account or key is needed.

Stop it with Ctrl+C, and the database with `pnpm db:down`. What it stored stays.

### With real aircraft

This is for your own computer only.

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
pnpm build        # the page as plain files
```

## Hosting

`main` goes online on Vercel, with simulated aircraft. [docs/LAUNCH.md](docs/LAUNCH.md) has the steps, the limits of the free plans, and what real aircraft would need. The steps for Railway are in the same file on the [`railway`](https://github.com/AaryanSaraf/flight-tracker/blob/railway/docs/LAUNCH.md) branch, which has never been put online.

## Read more

- [Spec](docs/SPEC.md): what it does, targets and limits
- [Technical design](docs/TDD.md): architecture, data flow and every optimisation
- [Plan](docs/PLAN.md): phases, and how the Claude harness is used

Data sources: [The OpenSky Network](https://opensky-network.org), [adsb.lol](https://adsb.lol) (ODbL), [Mictronics' aircraft database](https://github.com/Mictronics/aircraft-database) (ODC-By) and [Virtual Radar Server's standing data](https://github.com/vradarserver/standing-data) (CC0). Positions as described in Schäfer et al., "Bringing Up OpenSky: A Large-scale ADS-B Sensor Network for Research", IPSN 2014. Globe adapted from [Aceternity UI](https://ui.aceternity.com) and [three-globe](https://github.com/vasturiano/three-globe) (MIT). Aeroplane from [Maki](https://github.com/mapbox/maki) (CC0). Controls from [shadcn/ui](https://ui.shadcn.com).
