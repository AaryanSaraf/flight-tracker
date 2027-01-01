# Plan

Each phase ends with something you can see working, and a gate that has to pass before the next one starts.

| Phase | You end up with | Gate |
| --- | --- | --- |
| **0. Setup** (done) | Globe on a page, connected through every layer to Postgres | All checks pass from a clean copy |
| **1. Live feed** (done) | An API serving the world's aircraft within budget | A simulated 24 hours stays within 3,600 credits. 1,000 viewers cause no more upstream calls than 1 |
| **2. Aircraft on the globe** (done) | 10,000 aircraft moving smoothly on a globe that turns by itself | 95% of frames within 16.7 ms on a real GPU. Longest block while loading 50 ms or less |
| **3. Detail where you look** (done) | Callsigns and finer land where you zoom in, loaded before you get there | Fast spins cancel old requests. Prefetch hit rate recorded |
| **4. Flight details** | Selection panel, route, path, list and search, in the reference's design | Works with a keyboard. Unknown routes are handled. Typing in search sends no requests |
| **5. Under pressure** | Load tests and failure drills | 1,000 requests a second per process. Provider down for an hour, and the page stays useful |
| **6. Launch** | A public URL | Your approval |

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

**Gate**: a simulated day of constant viewing uses 3,596 credits, and 1,000 viewers cause the same polls as 1. Both are tests, in `poller.test.ts` and `live.test.ts`.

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

## Phase 4: what is known already

The rest is planned when phase 3 is finished. Search needs these, in order. **H** suits an unattended harness run, **you + Claude** needs a decision or an eye:

1. **H** Daily import of adsb.lol's route and airport files, and an airline table. Tested with a small recorded sample
2. **H** Turning typed text into matches: callsigns, flight numbers, airlines, airports. Tested with shared airline codes and leading zeros
3. **H** Routes, airports and airlines added to the callsign lookup, which exists since phase 3
4. **you + Claude** Search box, fading, and the from, to or either choice

## Later phases

Planned in detail when the phase before is finished, since its measurements will change them. The techniques for each are in the [design document](TDD.md#the-optimisation-catalogue).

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
| Separate API process, not Next.js route handlers | The poller has to run continuously, exactly once | One Next.js app on a permanent server |
| TypeScript on both sides | Web and API share the binary format and types | Go or Rust API |
| Postgres | Matches your diagram; also provides the lock for a single poller | SQLite for a single server |
| Search in the browser, not on the server | Instant results, and no request per keystroke | A search endpoint, if we add flights that aren't in the air |
| The globe starts turning again after 10 idle seconds, unless you selected, searched or zoomed in | It never pulls you away from what you are looking at | Stay still until the visitor turns it back on |
| Timed requests, not a live connection | Data changes every 16 to 96 s, and caches can serve it | Server-sent events |

## Open questions for you

1. **Where will it run?** Decide after testing OpenSky from the provider, since it may refuse some networks.
