# Spec: 3D flight tracker

**Objective**: anyone can open a page, see the world's aircraft moving on a 3D globe, and inspect one, while our upstream usage stays the same whether 1 or 100,000 people are watching.

This is a learning and portfolio project. Performance work is a goal in itself, but each technique has to earn its place with a before-and-after measurement.

## What a visitor can do

1. See every flight that is in the air with a known route, worldwide, moving smoothly and not jumping at each update. Aircraft on the ground or without a known route are left out everywhere.
2. Rotate and zoom the globe without stutter. Closer in, callsigns appear beside the aircraft and the land gets finer.
3. Select an aircraft, on the globe or from a list, and see callsign, airline, type, altitude, speed, route and progress. The globe comes closer until the whole route is in view, if it fits, and the other aircraft step back. The route is a solid line for what it has flown and dashed for what is ahead, with a light that runs to the destination every few seconds. Stopovers are points on that line when we know them.
4. Search by callsign, flight number, airline or airport, in one box.
5. Tell how old the data is, and that it is stale if the source is down. [Most of the page keeps working](#when-something-is-down).
6. Watch the globe turn by itself, change its speed, or switch that off.
7. Use it in light or dark. It follows the device until they choose one with the button at the top.

### Search

Typing shows matches in three groups: flights, airlines and airports.

| Typed | Finds |
| --- | --- |
| `UAE412` | That callsign |
| `EK412` | The same flight, by the number on a ticket. Leading zeros don't matter |
| `EK` or `Emirates` | Every Emirates aircraft |
| `JFK`, `KJFK` or `New York` | Aircraft flying from or to there, with a choice of from, to or either |

- Picking a flight turns the globe to it, as above, and opens its card. Closing the card, or a click on the globe where no aircraft is, lets go of it. While it is open, the address bar names the aircraft, so a reload or a shared link shows the same one.
- Picking an airline or airport keeps the matching aircraft bright, fades the rest, and limits the list to the matches. Picking an airport also turns the globe to it. Clearing the choice brings everything back.
- The list for an airport says "with a known route", because there may be others.
- **Flight numbers won't always work.** 38% of the callsigns in the route file contain a letter, such as VLG400A, and those usually differ from the number on the ticket. When nothing matches, the box suggests searching by airline or airport.

### The turning globe

- It turns on arrival, about once every 90 seconds at normal speed. One turn takes 3 minutes at slow and 30 seconds at fast.
- A control offers off, slow, normal and fast. It changes the globe's turning, never the aircraft.
- It always turns, also while someone searches. It only stands still while the visitor drags, zooms or uses the arrow keys, and goes on a second later.
- It stops while a flight is selected, and turns again once the visitor lets go of it.
- Those are the defaults. A speed the visitor picks counts from then on, with or without a selected flight.
- Zoomed in, it turns more slowly, so the ground passes at about the same pace on the screen.
- For visitors whose device asks for reduced motion, it starts switched off, and there is no light on the route.

### When something is down

| What | What a visitor sees |
| --- | --- |
| The source of positions | The last picture, its age, and "Waiting for newer positions". Aircraft stop where they were last seen and turn faint. Search, list and routes work. The card says "Last seen 1 h ago", and no longer how much time is left |
| Our database | Nothing unusual, except that a card can lack the type and registration, and a flight that has just appeared its airline and route |
| Our API | The page as it was, for those who have it open. New visitors read that the flight data can't be reached. Both recover without a reload |

## Where each field in the reference design comes from

OpenSky gives positions, not flights. The rest comes from four public files, which we download at most once a day or week. Choosing a flight never causes a request to anybody else.

| Field | Source | Certainty |
| --- | --- | --- |
| Position, altitude, ground speed, heading, callsign | OpenSky `/states/all` | Direct from the aircraft |
| Aircraft type, registration | The aircraft database of Mictronics | Over 99% of airborne aircraft are in it, 95% with a type |
| Airline name and two-letter code | First three letters of the callsign, and the airline list of Virtual Radar Server | 89% of airborne aircraft. The rest are mostly private flights |
| Origin and destination | adsb.lol's route file, by callsign. One download holds all 633,186 routes | 62% to 75% of airborne aircraft have one that can be right for where they are. The others are not shown |
| Stopovers | The same file | 1 in 20 shown routes has one outside the leg being flown |
| Path flown | Our own updates, put together | Starts when we first saw the aircraft |
| Time remaining | Our estimate from distance and speed | Shown as an estimate |
| Scheduled departure and arrival times | No free source found | **Left out** |

## Limits

- **Upstream budget**: 4,000 OpenSky credits a day. A global snapshot costs 4, so at most 1,000 a day.
- **Licence**: OpenSky's API is for non-profit research and education. A live public site needs their written licence, even without ads or paid features. [LAUNCH.md](LAUNCH.md#before-the-public-can-see-real-aircraft) has the choices. adsb.lol's data is ODbL and Mictronics' is ODC-By, so the page names both. The aircraft file also holds private owners' names, which we never read.

## Targets

Measured on the production build. "Today" is from 2027-01-01, on an M1 Mac in headless Chrome, with 10,000 aircraft. [PERF.md](PERF.md) has the details.

| What | Target | Today |
| --- | --- | --- |
| Upstream calls caused by one more viewer | 0 | 0, tested with 1 and 1,000 viewers |
| Credits used per day | 3,600 or less | 3,596 in a simulated day of constant viewing |
| Frame time with 10,000 aircraft, 95th percentile, on a mid-range laptop | 16.7 ms or less | 5.7 ms on an M1 |
| JavaScript run on the main thread per frame for aircraft movement | none | none |
| Longest main-thread block while loading | 50 ms or less | none over 50 ms in 4 of 5 first visits, and 57 ms in the other |
| Page download, compressed | 600 KB or less | 460 KB |
| One world update, compressed | 150 KB or less | 89 KB, with 7,276 real aircraft in the air |
| Who everybody is, compressed | 100 KB or less | 82 KB, with 7,276 real aircraft in the air |
| Requests caused by typing in the search box | 0 | 0, tested in a browser |
| Longest main-thread block while searching or choosing | 50 ms or less | none over 50 ms |
| Requests one copy of the API handles, without a CDN | 1,000 per second, 95th percentile under 50 ms | 1,000 per second at 4.4 ms, and 8,000 at 6.9 ms |
| Polls caused by 50 copies of the API that find one due at the same moment | 1 | 1, tested on a real database |

## Not in scope

Accounts, alerts, history playback, weather, airport pages, native apps, and any commercial use.

## Phase 0 contract

- **Scope**: the whole repository, which was empty.
- **Acceptance**: `pnpm typecheck`, `pnpm lint`, `pnpm boundaries`, `pnpm test`, `pnpm test:db`, `pnpm e2e`. All failed before, because nothing existed.
- **Criteria**: the globe matches the reference's palette, and a new contributor can start from the README alone.
- **Needs approval**: the first commit, creating a GitHub repository, any deploy, and starting unattended harness runs.
