# Plan

Each phase ends with something you can see working, and a gate that has to pass before the next one starts.

| Phase | You end up with | Gate |
| --- | --- | --- |
| **0. Setup** (done) | Globe on a page, connected through every layer to Postgres | All checks pass from a clean copy |
| **1. Live feed** | An API serving the world's aircraft within budget | A simulated 24 hours stays within 3,600 credits. 1,000 viewers cause no more upstream calls than 1 |
| **2. Aircraft on the globe** | 10,000 aircraft moving smoothly on a globe that turns by itself | 95% of frames within 16.7 ms on a real GPU. Longest block while loading 50 ms or less |
| **3. Detail where you look** | Extra detail for the visible area, loaded before you get there | Fast spins cancel old requests. Prefetch hit rate recorded |
| **4. Flight details** | Selection panel, route, path, list and search, in the reference's design | Works with a keyboard. Unknown routes are handled. Typing in search sends no requests |
| **5. Under pressure** | Load tests and failure drills | 1,000 requests a second per process. Provider down for an hour, and the page stays useful |
| **6. Launch** | A public URL | Your approval |

## Phase 0: done

- [x] Workspace: `apps/web`, `apps/api`, `packages/contracts`
- [x] Three layers, first module, and enforced boundaries with a test for each rule
- [x] Postgres in Docker, on port 5439
- [x] Aceternity globe, adapted and themed
- [x] Tests: unit, real database, real browser
- [x] CI workflow, which has not run yet because there is no GitHub repository
- [x] Harness configured, and its sandbox tested against this project

## Phase 1: live feed

In order. **H** suits an unattended harness run, **you + Claude** needs credentials or a decision.

1. **H** `simulated` provider: same seed and time, same aircraft, with callsigns
2. **H** Binary snapshot format in `packages/contracts`, tested by encoding and decoding random aircraft
3. **H** Poll scheduler: budget, waiting longer after failures, stopping when nobody watches. Tested with a fake clock
4. **you + Claude** `opensky` client: sign-in, credit headers, error handling. Recorded responses for tests
5. **H** `adsblol` client, from a recorded response
6. **you + Claude** `airspace` module and the `/v1/live` and `/v1/snapshots` endpoints. Keep each version's callsigns, which phase 4 needs
7. **H** `poll` and `snapshot` tables, and a warm start after a restart, callsigns included
8. **you + Claude** Record real aircraft counts and sizes, and correct the design's assumptions

1, 2 and 3 don't depend on each other. 4 needs an OpenSky account.

## Phase 2: aircraft on the globe

1. Start `docs/PERF.md` with a repeatable frame-time measurement
2. Instanced aircraft layer, moved by the GPU, with horizon culling
3. Gliding corrections and server-time correction
4. Land dots prepared in advance and merged into one object
5. The turning globe: speed control, stop on input, start again when idle. Same speed on 60 Hz and 120 Hz screens
6. Draw only on change, and pause in hidden tabs

Do this one together: the results have to be judged by eye and on a real GPU.

## Phase 4: what is known already

The rest is planned when phase 3 is finished. Search needs these, in order:

1. **H** Daily import of adsb.lol's route and airport files, and an airline table. Tested with a small recorded sample
2. **H** Turning typed text into matches: callsigns, flight numbers, airlines, airports. Tested with shared airline codes and leading zeros
3. **H** Callsign lookup format in `packages/contracts`, and its endpoint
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

1. **Can you reach OpenSky?** Open https://opensky-network.org on another network, such as a phone hotspot. This Mac couldn't connect.
2. **Do you have an OpenSky account?** Phase 1 step 4 needs an API client from your account page. Without one the budget is 400 credits a day, or one update every 16 minutes.
3. **Where will it run?** Decide after testing OpenSky from the provider.
