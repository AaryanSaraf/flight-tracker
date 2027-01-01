# flight-tracker

## Map

- `apps/web/`: Next.js frontend. The globe is `components/ui/globe.tsx`, and what is drawn on it is in `components/globe/`. `components/tracker.tsx` holds what the visitor chose
- `apps/web/lib/`: the feed, motion and spin rules, tested without a browser
- `apps/api/src/controller/`: HTTP only
- `apps/api/src/business/service/`: combines modules into use cases
- `apps/api/src/business/modules/`: `feed` (when to poll), `airspace` (versions and paths) and `flights` (airlines, routes and types)
- `apps/api/src/data/`: Postgres and provider clients
- `apps/api/load/`: the load test, with its own stand-in for the internet
- `packages/contracts/`: shapes shared by web and API
- `docs/`: `SPEC.md` (what), `TDD.md` (how and why), `PLAN.md` (order), `LAUNCH.md` (going online)

## Architecture rules

`pnpm boundaries` enforces the first two. Reasons are in `docs/TDD.md`.

- Calls go down only: controller, service, module, data. `main.ts` alone connects them.
- Import another module through its `index.ts`, never its other files.
- A viewer's request must never call a position provider. It may wake the poller, and the budget decides when to poll.
- Per-aircraft data stays in typed arrays, never in React state.
- Tests never use the internet. Use the simulated provider or a recorded response.
- An optimisation needs before and after numbers in `docs/PERF.md`, or it comes out.

## Good to know

- The API uses simulated aircraft unless `POSITION_PROVIDER=opensky`. Real polls cost credits: 4 each, 4,000 a day.
- With `opensky` or `adsblol`, the first start downloads about 15 MB of airlines, airports, routes and aircraft. Simulated aircraft have their own.
- Online, and in `pnpm e2e` and `pnpm perf`, the API serves the page that `pnpm build` leaves in `apps/web/out`. Only `pnpm dev` runs a Next.js server, so nothing may depend on one.
- The API runs TypeScript directly in Node, with no build step. Imports need the `.ts` ending, and enums and parameter properties don't work.
- `pnpm test:db`, `pnpm e2e` and `pnpm load` need `pnpm db:up`.
- `lib/motion.ts` and the shader in `components/globe/aircraft-pose.ts` do the same sums. Change both, and run `pnpm e2e`.
- `data/land.bin`, `data/land-tiles.json` and `public/land/` are made from `data/globe.json` by `pnpm --filter web land`.
- `pnpm perf` needs a real GPU, and `pnpm load` a computer with nothing else to do, so CI runs neither.
- Don't re-run `shadcn add @aceternity/globe-demo`: it overwrites our globe and installs an incompatible alpha.

<!-- harness:start (managed by `harness init`; edit harness.json instead) -->
## Checks

`harness verify` runs these in order and prints one line if they pass:

- typecheck: `pnpm run typecheck`
- lint: `pnpm run lint`
- boundaries: `pnpm run boundaries`
- test: `pnpm run test`

## Working rules

- Work is done when the checks pass. Say plainly what could not be checked.
- Match the patterns already in the code. Make the smallest change that does the job.
- Fix the cause of a failure. Never skip, delete or loosen a check to get past it.
<!-- harness:end -->

## Learned rules

<!-- Add a rule only after a real failure, and say what went wrong:
     - Never comment out a failing test; fix or delete it. (2026-01-05: hid a broken login)
     First try to make it a lint rule, test or hook. Delete rules that stop earning their place. -->
