# Spec: 3D flight tracker

**Objective**: anyone can open a page, see the world's aircraft moving on a 3D globe, and inspect one, while our upstream usage stays the same whether 1 or 100,000 people are watching.

This is a learning and portfolio project. Performance work is a goal in itself, but each technique has to earn its place with a before-and-after measurement.

## What a visitor can do

1. See aircraft worldwide moving smoothly, not jumping at each update.
2. Rotate and zoom the globe without stutter. Closer in, callsigns appear beside the aircraft and the land gets finer.
3. Select an aircraft, on the globe or from a list, and see callsign, airline, type, altitude, speed, route and progress.
4. Search by callsign, flight number, airline or airport, in one box.
5. Tell how old the data is, and that it is stale if the source is down.
6. Watch the globe turn by itself, change its speed, or switch that off. It stops as soon as they interact.

### Search

Typing shows matches in three groups: flights, airlines and airports.

| Typed | Finds |
| --- | --- |
| `UAE412` | That callsign |
| `EK412` | The same flight, by the number on a ticket. Leading zeros don't matter |
| `EK` or `Emirates` | Every Emirates aircraft |
| `JFK`, `KJFK` or `New York` | Aircraft flying from or to there, with a choice of from, to or either |

- Picking a flight turns the globe to it and opens its card.
- Picking an airline or airport keeps the matching aircraft bright, fades the rest, and limits the list to the matches. Clearing the box brings everything back.
- Airport results are labelled "flights with a known route", because there may be others.
- **Flight numbers won't always work.** 38% of the callsigns in the route file contain a letter, such as VLG400A, and those usually differ from the number on the ticket. When nothing matches, the box suggests searching by airline or airport.

### The turning globe

- It turns on arrival, about once every 90 seconds at normal speed. One turn takes 3 minutes at slow and 30 seconds at fast.
- A control offers off, slow, normal and fast. It changes the globe's turning, never the aircraft.
- Any drag, zoom, click, arrow or zoom key on the globe or use of search stops it at once, and the globe follows the visitor.
- It starts again 10 seconds after the last input, but not while an aircraft is selected, a search is active, or the view is zoomed in closer than the opening view.
- For visitors whose device asks for reduced motion, it starts switched off.

## Where each field in the reference design comes from

OpenSky gives positions, not flights. The rest needs other sources:

| Field | Source | Certainty |
| --- | --- | --- |
| Position, altitude, ground speed, heading, callsign | OpenSky `/states/all` | Direct from the aircraft |
| Aircraft type, registration | adsb.lol lookup, stored in our database | Good, sometimes missing |
| Airline name and two-letter code | First three letters of the callsign and a static table | Good for airlines, empty for private flights |
| Origin and destination | adsb.lol's route file, by callsign. One download holds all 633,186 routes | Can be missing or wrong. The reference's EK412, BA117 and AF008 are all there, the last without its zeros, as AFR8 |
| Path flown | OpenSky `/tracks` | Marked experimental by OpenSky |
| Time remaining | Our estimate from distance and speed | Shown as an estimate |
| Scheduled departure and arrival times | No free source found | **Left out** |

## Limits

- **Upstream budget**: 4,000 OpenSky credits a day. A global snapshot costs 4, so at most 1,000 a day.
- **Licence**: OpenSky's API is for research and non-commercial use. Ads or paid features would need a licence. adsb.lol data is ODbL and needs attribution.

## Targets

Measured on the production build. "Today" is from 2027-01-01, on an M1 Mac in headless Chrome, with 10,000 aircraft. [PERF.md](PERF.md) has the details.

| What | Target | Today |
| --- | --- | --- |
| Upstream calls caused by one more viewer | 0 | 0, tested with 1 and 1,000 viewers |
| Credits used per day | 3,600 or less | 3,596 in a simulated day of constant viewing |
| Frame time with 10,000 aircraft, 95th percentile, on a mid-range laptop | 16.7 ms or less | 5.2 ms on an M1 |
| JavaScript run on the main thread per frame for aircraft movement | none | none |
| Longest main-thread block while loading | 50 ms or less | none over 50 ms in 5 first visits |
| Page download, compressed | 600 KB or less | 509 KB |
| One world update, compressed | 150 KB or less | 65 KB, with 5,094 real aircraft |
| One callsign lookup, compressed | 100 KB or less | 92 KB, estimated from 10,000 real callsigns and routes |
| Requests one API process handles | 1,000 per second, 95th percentile under 50 ms | not measured |

## Not in scope

Accounts, alerts, history playback, weather, airport pages, native apps, and any commercial use.

## Phase 0 contract

- **Scope**: the whole repository, which was empty.
- **Acceptance**: `pnpm typecheck`, `pnpm lint`, `pnpm boundaries`, `pnpm test`, `pnpm test:db`, `pnpm e2e`. All failed before, because nothing existed.
- **Criteria**: the globe matches the reference's palette, and a new contributor can start from the README alone.
- **Needs approval**: the first commit, creating a GitHub repository, any deploy, and starting unattended harness runs.
