# Plan

Each phase ends with something you can see working, and a gate that has to pass before the next one starts.

| Phase | You end up with | Gate |
| --- | --- | --- |
| **0. Setup** (done) | Globe on a page, connected through every layer to Postgres | All checks pass from a clean copy |
| **1. Live feed** (done) | An API serving the world's aircraft within budget | A simulated 24 hours stays within 3,600 credits. 1,000 viewers cause no more upstream calls than 1 |
| **2. Aircraft on the globe** (done) | 10,000 aircraft moving smoothly on a globe that turns by itself | 95% of frames within 16.7 ms on a real GPU. Longest block while loading 50 ms or less |
| **3. Detail where you look** (done) | Callsigns and finer land where you zoom in, loaded before you get there | Fast spins cancel old requests. Prefetch hit rate recorded |
| **4. Flight details** (done) | Selection panel, route, path, list and search, in the reference's design | Works with a keyboard. Unknown routes are handled. Typing in search sends no requests |
| **5. Under pressure** (done) | Load tests and failure drills | 1,000 requests a second per process. Provider down for an hour, and the page stays useful |
| **6. Launch** (done, on the `railway` branch) | A container that can go online | It builds, starts and answers in CI |
| **7. Vercel** (online) | The same site without a long-running process, online with simulated aircraft | 50 copies cause one poll. Two copies give the same answers. The public address shows aircraft |

## Phase 0: done

- [x] Workspace: `apps/web`, `apps/api`, `packages/contracts`
- [x] Three layers, first module, and enforced boundaries with a test for each rule
- [x] Postgres in Docker, on port 5439
- [x] Aceternity globe, adapted and themed
- [x] Tests: unit, real database, real browser
- [x] CI workflow
- [x] Harness configured, and its sandbox tested against this project

## Phase 1: done

- [x] Shared interface for position sources: `simulated`, `opensky` and `adsblol`, tested with recorded responses
- [x] Binary snapshot format in `packages/contracts`
- [x] Poller: paced by the credits left, stops when nobody watches, backs off after failures, survives restarts
- [x] `airspace` module, with `/v1/live` and `/v1/snapshots/:version/world`
- [x] `poll` and `snapshot` tables, and a warm start
- [x] Run against the real OpenSky, including a restart. [PERF.md](PERF.md) has the sizes

**Gate**: a simulated day of constant viewing uses 3,596 credits, and 1,000 viewers cause the same polls as 1. Both are tests, in `feed.test.ts` and `live.test.ts`.

**Not known yet**: when OpenSky refills credits, and how many aircraft fly at the busiest hour. The poller learns the first, and the `poll` table records the second.

## Phase 2: done

- [x] Repeatable measurement, `pnpm perf`
- [x] Instanced aircraft layer, moved by the GPU. Horizon culling was tried and taken out, because it made no measurable difference
- [x] Gliding corrections and server-time correction
- [x] Land dots prepared in advance, drawn as one object
- [x] The turning globe: speed control, stop on input, start again when idle. Same speed at any frame rate
- [x] Draw only on change, and pause in hidden tabs
- [x] Number of aircraft, source and age in the header
- [x] Run against the real OpenSky, with 7,528 aircraft on the globe

**Gate**: both halves pass on an M1 Mac. [PERF.md](PERF.md) has the numbers.

**Not checked**: a phone, a slower laptop, and Safari or Firefox.

**To judge by eye**: the spin speeds, the size and colour of the aircraft, and the opening view.

## Phase 3: done

- [x] Callsigns beside the aircraft when you zoom in, never overlapping. One file per version, because measuring showed that tiles would save nothing
- [x] Finer land in tiles, 7 times as many dots, and a closer zoom
- [x] Looking a second ahead, and cancelling what is no longer wanted
- [x] Turning that slows down close to the ground
- [x] Globe turns twice as fast as in phase 2

**Gate**: both halves pass. A browser test spins the globe and sees old requests cancelled. In a scripted session on a connection with 100 ms delay, 95% of the land tiles were there before they came into view, and none without looking ahead. [PERF.md](PERF.md) has the numbers.

**Not checked**: the same devices as in phase 2, and a real slow connection.

**To judge by eye**: how soon labels appear, and how many.

## Phase 4: done

- [x] Airlines, airports, routes and aircraft from four public files, kept in Postgres and refreshed every day or week
- [x] Which part of its route a flight is on, and no route where the listed one can't be right
- [x] The path flown, recorded from our own updates
- [x] One file per version that says who everybody is, and search in the browser from it
- [x] Card, list, search box, and the choice of from, to or either
- [x] Choosing an aircraft on the globe, and fading the others while filtering
- [x] Its route as a dotted line along the shortest way, with stopovers where they are known
- [x] Only aircraft in the air, everywhere
- [x] Links to an aircraft
- [x] Layout for phones

**Gate**: all three parts pass, as browser tests in `flights.test.ts`. One goes from searching to an open card with the keyboard alone and sees no request while typing. Another opens a flight whose route is unknown.

**Not checked**: the same devices as in phase 2, and a screen reader. The names and roles are there, but nobody has listened to them.

**To judge by eye**: how well the dotted route stands out from the dots of the land, how far the others fade, and how the list "In view" feels while the globe turns.

## Phase 5: done

- [x] Repeatable load test, `pnpm load`, against the real program with an invented OpenSky
- [x] Drills as tests: the source down for an hour, our own API gone and back, the database cut off and frozen
- [x] The flight list and the path of an aircraft no longer need the database once they are in memory
- [x] A picture that has lost most of its aircraft is refused
- [x] The card says when an old aircraft was last seen, and no longer how long it has left
- [x] Visitors never see an internal error message, and the log holds only what went wrong

**Gate**: both halves pass. One process answers 1,000 requests a second, 95% of them within 3.1 ms, and still does well at 8,000. An hour into an outage the page shows its age, and the globe, search, list and card work. That is a browser test, in `outage.test.ts`. [PERF.md](PERF.md#under-load-as-one-process) has the numbers.

**Not checked**: a real server and a real network. The visitors and the API shared one Mac.

**For phase 6**: at 1,000 requests a second the API sends 49 MB a second, so the connection fills up long before the processor. The files that never change belong on a CDN. Requests should also not pass through the web server, which failed at 8,000 a second.

**To judge by eye**: how faint the aircraft are during an outage.

## Phase 6: done, on the `railway` branch

It has never been put online. Everything below is about that branch, which stays as it is.

- [x] One container for everything: the API serves the page too, so there is no web server in between
- [x] Page compressed once, when it is built. 460 KB instead of 557
- [x] Cache headers that a CDN can follow, for the page as well
- [x] CI builds the container and starts it
- [x] Tried here with an empty database: it creates its tables, comes back with the same picture after a restart, and stops when asked
- [x] The steps, costs and risks, in its `docs/LAUNCH.md`

**Gate**: CI builds the container, starts it and gets the page and aircraft from it. Going online needs your approval, and real aircraft need it again.

**Found on the way**: with 10,000 aircraft, the arrival of new positions can block the page for a little over 50 ms on a busy computer. Phase 4 had that too. [PERF.md](PERF.md#the-globe) has the numbers.

## Phase 7: Vercel

- [x] The `railway` branch keeps the version for one process
- [x] Polls start with a visit, and copies of the API agree on who polls
- [x] Versions, credits and paths in Postgres, shared by all copies
- [x] Cache headers that let a CDN answer a crowd, and go on during an outage
- [x] A daily refresh of airlines and routes, and a spare picture outside the database
- [x] The page knows how old an answer is, and is patient when nothing new comes
- [x] CI builds what Vercel builds, and starts it
- [x] Online with simulated aircraft, at [flight-tracker-indol-nine.vercel.app](https://flight-tracker-indol-nine.vercel.app)
- [x] Checked there: the data, the caches, the secret, and the page in Chrome at the size of a desktop and a phone
- [ ] The spare picture, which needs a Blob store
- [ ] The first daily refresh
- [ ] Checked on a real phone, in Safari and in Firefox
- [ ] Real aircraft, with OpenSky's permission

## After phase 6: changes you asked for

- [x] Only flights with a known route, decided by the API
- [x] A selected flight: the camera frames its route, the others step back, and the globe stops
- [x] Route solid behind the aircraft and dashed ahead, in yellow, with a light that runs to the destination
- [x] Larger aircraft
- [x] The globe turns at all other times
- [x] Dark theme

**To judge by eye**: the size of the aircraft over Europe and North America, where they now overlap more at the opening view, and the yellow of the route.

## Using your harness

**It fits, and it is set up.** Tested on a throwaway copy, running each command in the harness's own sandbox:

| Check in the sandbox | Result |
| --- | --- |
| Types, boundaries, unit tests, build | pass |
| Database test, over localhost | pass |
| Browser test with WebGL | pass |
| Lint | failed on the sample task file's formatting. Task files are now excluded |
| Internet access | blocked, as intended |
| Queue check with a sample task (`harness run --dry-run`) | ready |

No unattended run was started, since that uses your Claude plan and pushes branches.

**Use it for** pieces with a clear right answer that a command can prove: the format, the scheduler, provider clients from recorded responses.

**Don't use it for** how the globe looks and feels, performance judged on a real GPU, or anything that needs credentials or the live internet.

**Before the first run**

1. Make the first commit on `main`, and create a GitHub repository if you want pull requests.
2. Start the database with `pnpm db:up`. It is shared by every checkout, so database tests must each use their own schema.
3. Run one browser test at a time, because it uses fixed ports.

A task that depends on another waits until you merge the first one, so expect to review between steps.

## Decisions I made that you can change

| Decision | Why | Alternative |
| --- | --- | --- |
| A separate API, not Next.js route handlers | It keeps its layers and tests, and runs the same here and on Vercel | One Next.js app |
| TypeScript on both sides | Web and API share the binary format and types | Go or Rust API |
| Postgres | Matches your diagram, and lets copies of the API agree on who polls | SQLite, for a single server |
| Search in the browser, not on the server | Instant results, and no request per keystroke | A search endpoint, if we add flights that aren't in the air |
| The globe always turns, except while a flight is selected or the visitor moves it | Your choice, after seeing it stop for every search and zoom | Stay still until the visitor turns it back on |
| Timed requests, not a live connection | Data changes every 16 to 96 s, and caches can serve it | Server-sent events |

## Open questions for you

1. **Which real aircraft, if any?** OpenSky asks for a written licence for a live site, even a non-profit one. adsb.lol allows it, but shows one region. See [LAUNCH.md](LAUNCH.md#before-the-public-can-see-real-aircraft).
