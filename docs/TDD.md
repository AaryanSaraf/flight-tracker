# Technical design

Read [SPEC.md](SPEC.md) first for what we are building. [PLAN.md](PLAN.md) has the order of work.

## The main idea

The obvious design is that each browser asks our server, and our server asks OpenSky. A global snapshot costs 4 credits and we get 4,000 a day, so 1,000 viewers refreshing once a second would spend **the whole day's budget in one second**.

So the two sides are cut apart:

```
 OpenSky ──(one poll, ~96 s apart)────▶ API ──(immutable files)──▶ CDN ──▶ browsers
            cost set by the budget             cost set by the            each one moves the
            never by viewers                   number of updates          aircraft itself, 60x a second
```

- **Upstream**: one poll at a time, paced by the credits left. Viewers can start one that is due, but never make them come faster.
- **Delivery**: each update becomes a file that never changes, so caches serve it, not us.
- **Motion**: the browser works out where each aircraft is between updates from its speed and heading.

This is the design for Vercel, where the API has no process that keeps running. The [`railway`](https://github.com/AaryanSaraf/flight-tracker/blob/railway/docs/TDD.md) branch has the one for a single process that never stops. [Many copies and no memory](#many-copies-and-no-memory) explains the difference.

Why 96 seconds is fine: 4,000 credits less 400 held back buys 900 polls a day. An airliner at 480 knots covers 24 km in 96 s, which is about 1 pixel on the default view (the globe is 622 px across). Zoomed in, it is many pixels, which is why motion is predicted in the browser.

## Layers and modules

```
apps/web                    frontend
apps/api/src
  controller/               HTTP only: parse, call a service, set cache headers
  business/
    service/                combines modules to answer one use case
    modules/feed/           getting data: which provider, when to poll, what we can afford
    modules/airspace/       the live picture: versions and encoding
    modules/flights/        who an aircraft is: airline, route, type
  data/                     Postgres and provider clients: read, create, update, delete
  main.ts                   builds every part and connects them
packages/contracts          shapes the web app and API share
```

This is your second diagram, top to bottom. For the third, I read `service` as the layer that combines modules, `DB` as data access, and `harness` and `docker` as that example app's own modules. Ours are `feed`, `airspace` and `flights`.

**How modules plug together**

- A module's `index.ts` is its front door. Everything else in its folder is private.
- To **ask** something, import the other module's `index.ts`.
- To **announce** something, the module takes a callback when it is created, such as `onSnapshot`, and a service or `main.ts` connects it. `feed` never knows that `airspace` exists.
- Modules receive their data clients when they are created, so tests pass in simple fakes.

**The rules are enforced, not just written down.** `pnpm boundaries` fails if a controller skips the service layer, a module reaches into another's files, SQL appears outside `data/`, or anything forms a cycle. A test breaks each rule on purpose to prove the check catches it.

## How data flows

### 1. Polling upstream (`feed`)

`pollDelaySeconds` spreads the credits left over the time left. It corrects itself: if nobody watched for 20 hours, the remaining 4 hours can poll every 16 s instead of 96. The pace is in [poll-delay.ts](../apps/api/src/business/modules/feed/poll-delay.ts), and the rules below are in [budget.ts](../apps/api/src/business/modules/feed/budget.ts). They only work out the next state, so a whole day is tested in a second.

- **Nobody watching, no polls.** There is no timer. Somebody who asks for the current version while an update is due starts it, after their own answer is sent. So after a quiet night the first visitor gets the last picture with its age, and a new one moments later.
- **Trust the provider's count.** `X-Rate-Limit-Remaining` replaces our own estimate after every response.
- **Hold back a fixed 400 credits**, not a share of what is left. A share shrinks with every poll, and a simulated day spent 3,992 credits that way.
- **Learn when credits come back.** OpenSky says "daily" but not when. We assume midnight UTC until the count jumps up or a 429 tells us, and look once an hour even with nothing to spare.
- **One poll at a time**, however many copies of the API there are. [How they agree](#many-copies-and-no-memory).
- **On failure**: wait 10 s, then twice as long each time up to 10 minutes, with random variation. Never sooner than the budget allows. A 429 waits exactly as long as `X-Rate-Limit-Retry-After-Seconds` says. Viewers keep the last snapshot and see its age.
- **Tokens** last 30 minutes. Refresh shortly before expiry, and share one refresh between callers.

**Providers** share one interface:

| Provider | Use | Limits |
| --- | --- | --- |
| `simulated` | Tests, offline work, unattended runs. Same seed, same flights | none |
| `opensky` | Live, worldwide | 4,000 credits a day |
| `adsblol` | Live, one region at a time (250 nautical mile circle) | 500 requests a day without a key |

adsb.lol can't replace OpenSky worldwide: covering the Earth in circles that size takes over 750 requests per update.

### 2. Building an update (`airspace`)

Each poll produces a version, encoded once in a compact binary format: 16 bytes per aircraft. Its number is the time of observation, because a counter would start again after a restart and caches would serve the wrong picture. Those of the last 5 minutes stay available, and always the last 5.

Aircraft whose position is over 255 seconds old are left out. In one real snapshot that was 190 of 5,201, the oldest by 4 hours. So are those on the ground, 901 of 8,177 in another. They are dropped after the recorded paths have seen them, because a landing is where a path ends.

**Only flights with a known route are shown.** The service that publishes a picture first asks `flights` for the route of everybody in the air, and passes on who has one. In one real picture that was 5,332 of 8,665. [updates.ts](../apps/api/src/business/service/updates.ts)

- **It is decided once, on the server**, so the globe, the list, the search and the count can't disagree, and nobody downloads aircraft they won't see.
- **It looks at the rounded position**, the one visitors get. A route that fits only the exact one would otherwise be missing from the card.
- **Without any routes, everybody is shown.** That is so until the first import is done. An empty globe would be worse.
- **Whether a picture is complete** is judged by all aircraft in it, and not by those shown. Otherwise the first picture with routes could look like a source in trouble.

| Field | Bytes | Precision |
| --- | --- | --- |
| Aircraft address | 3 | exact |
| Latitude, longitude | 3 + 3 | about 2 m |
| Altitude | 2 | 25 ft |
| Heading | 1 | 1.4° |
| Ground speed | 1 | 4 knots |
| Climb rate | 1 | 128 ft/min |
| Age of the position | 1 | 1 s |
| Flags. The one for "on the ground" is never set now | 1 | |

10,000 aircraft make 160 KB before compression. As a comparison, adsb.lol's JSON measured 604 bytes per aircraft, or about 6 MB. Values are stored column by column (all latitudes, then all longitudes), because similar neighbours compress better and the GPU can read the columns directly.

**Callsigns are not in this format.** The whole Earth is drawn without them, and they would add 8 bytes to the 16. Each version keeps its callsigns beside it, in the same order, as a file of its own: 8 letters each, which [the labels](#7-detail-where-you-look) and [search](#5-who-is-flying-where-flights) use.

### 3. Delivery

| Request | Caching | Why |
| --- | --- | --- |
| `GET /v1/live` returns `{ version, observedAt, nextUpdateAt, answeredAt, source }` | A CDN keeps it until `nextUpdateAt`, for a minute at most. Then it sends the old one for another minute while it asks again, and for a day if we stop answering. Browsers always ask | The only thing that changes |
| `GET /v1/snapshots/:version/world` | One year, `immutable` | A version never changes, so there is nothing to invalidate |
| `GET /v1/snapshots/:version/callsigns` | One year, `immutable` | Labels, search and the list |
| `GET /v1/snapshots/:version/flights` | One year, `immutable`. 503 and not cached before the first import | Airlines, airports and routes, for search and the list |
| `GET /v1/spare`, an older picture | 10 minutes | The only answer that needs no database |
| `GET /`, the page | Vercel's CDN has the files, and no function runs | A new version is seen at once |
| `GET /_next/static/…`, its scripts and styles | One year, `immutable` | Their names change with their content |
| `GET /land/:version/:tile.bin` | One year, `immutable` | Finer land for the area in view |
| `GET /v1/aircraft/:icao24` returns type, registration, path and stops | A minute, then serve stale for 10 while refreshing. The same for "not found" | Asked only for the chosen aircraft |

`nextUpdateAt` tells the browser when to ask again, so it makes one well-timed request per update instead of guessing. It adds a random 0 to 3 seconds, or every viewer would ask at the same moment.

**Nearly nobody reaches the API.** With an update every 96 seconds, each region of the CDN asks about 7 times per update: 4 times for the current version and once for each of its 3 files. That is about 1.4 requests a second if all 19 regions are busy, whether 100 or 100,000 people watch. Only clicks on aircraft add to it, because each has its own address. These numbers are worked out, not measured.

**The browser has to know how old an answer is**, or aircraft are drawn where they were. The obvious way is to add the `Age` header to the `Date` header. On two sites behind Vercel's CDN that gave two results: one had the time of the answer in `Date`, the other the current time. With the second, an aircraft would be up to 30 km too far ahead. So the answer itself says when it was made, and the browser adds `Age` to that.

In development, and in `pnpm e2e`, there is no CDN. `pnpm dev` runs Next.js by itself, which passes `/api` on. The tests let the API serve the built page. [page.ts](../apps/api/src/controller/page.ts)

### 4. Drawing 10,000 aircraft

- **One draw call.** All aircraft share one shape, drawn with GPU instancing. The shape is the aeroplane from Maki, Mapbox's public domain icons for maps.
- **The GPU does the moving.** Position, heading, speed and time are uploaded once per update. The vertex shader moves each aircraft along its path every frame, so JavaScript does no work per aircraft per frame.
- **No teleporting.** When an update arrives, each aircraft glides from its predicted position to the real one over about a second. JavaScript works out the corrections once per update, in [motion.ts](../apps/web/lib/motion.ts), and the GPU shrinks them to nothing. A correction of over 130 km is a wrong prediction, so that aircraft jumps.
- **Old news fades.** After 4 minutes without a new position an aircraft starts to fade, and after 10 it stops.
- **One frame a second is enough when nothing else happens.** Even at the closest zoom, an airliner moves a sixth of a pixel in a second. Dragging, turning and gliding draw every frame.
- **React stays out of it.** Aircraft live in typed arrays, never in component state.

The sums exist twice, in the shader and in `motion.ts`. A browser test flies one aircraft east and north and checks that the GPU draws it where it should be.

### 5. Who is flying where (`flights`)

**Everything comes from files we download ahead of time.** The first plan was to look up an aircraft when somebody clicks it. That is a request to somebody else for every new click, a wait for the visitor, and a limit we could run into. Four files hold the same facts for everybody:

| File | From | Rows | Again after |
| --- | --- | --- | --- |
| Airlines | Virtual Radar Server's standing data | 5,911 | 7 days |
| Airports | adsb.lol | 34,131 | 7 days |
| Routes | adsb.lol | 633,186 | 1 day |
| Aircraft | Mictronics' database, as published by tar1090 | 601,816 | 7 days |

- **Importing** streams each file into a new table in batches and then swaps it in, so a failed download leaves the old one in place. The next daily run tries again. [directory-store.ts](../apps/api/src/data/directory-store.ts)
- **The simulated provider has its own small directory**, so tests and offline work download nothing.

**Which leg.** Some callsigns cover several legs. EK412 is Dubai, Sydney, Christchurch, and 5% of routes are like it. We take the leg that fits the aircraft's position and heading best. If none fits, we show no route, because a wrong one is worse. The other legs are sent only for the chosen aircraft. [legs.ts](../apps/api/src/business/modules/flights/legs.ts)

**The path flown** is put together in Postgres from the updates we get anyway. OpenSky's `/tracks` would have cost credits for every click. In return, a path starts when we first saw the aircraft. It starts again after a landing or 15 minutes out of sight. A point is kept every 5 minutes and at every turn. The rules are in one SQL statement and not in the business layer, because otherwise all 10,000 paths would travel to the API and back with each update. [track-store.ts](../apps/api/src/data/track-store.ts)

**One file per version says who everybody is.** It lists the airlines and airports in use, and for each aircraft the position of its two airports in that list. Together with the callsigns it is 82 KB for 7,276 aircraft. It is made and saved together with the version. A copy of the API that made the last version remembers what it looked up, so it asks only about new flights. [memory.ts](../apps/api/src/business/modules/flights/memory.ts) Until the first import is done, the answer is a 503 that nobody may cache.

**Search runs in the browser** from that file, so typing causes no requests. Like everything that exists per aircraft, it stays in typed arrays. [search.ts](../apps/web/lib/search.ts)

- `EK412` splits into `EK` and `412`. 328 of the 1,018 two-letter codes belong to more than one airline, so every airline that has the code is tried.
- Numbers are compared without leading zeros: AF008 is filed as AFR8.
- Part of a code only counts up to its last letter. The first two letters of an airport's four-letter code are its country, and without this rule `EK` would find every airport in Denmark.

**When it is downloaded.** After the first aircraft are drawn, so it never delays them. A callsign rarely changes in flight, so it stays useful for later versions, matched by address. It is fetched again with every version while someone is searching or filtering, and otherwise every 10 minutes. [book-loader.ts](../apps/web/lib/book-loader.ts)

**How matches stand out.** Each aircraft has one brightness value on the GPU. It is rewritten when the filter or the version changes, never per frame. Faded aircraft have no label and take no room from the others. While a flight is selected, all others step back through one number that they share, so nothing is rewritten and a click on another one still works.

**If it fails**, the globe keeps working and the search box says search is unavailable.

### Choosing an aircraft

- **Finding what was clicked** is done in JavaScript, once per click: the same sums as the shader for every aircraft, and the nearest within 12 pixels of a mouse or 24 of a finger. Asking the GPU would mean waiting for it. [pick.ts](../apps/web/lib/pick.ts)
- **A drag that ends on an aircraft is not a click**, if it moved more than 5 pixels.
- **The route** is solid up to the aircraft: the recorded path, and before that the shortest way from the origin. Ahead it is the shortest way to the destination, dashed. Other legs of the same flight are fainter. The dashes are drawn in the shader, because the line's own have a length on the ground and turn into long stripes closer in. Ours only double or halve with the zoom. The light that runs along them is one more number for the same shader. The shaders are compiled once the page is at rest, or the first flight chosen would block it. An airport's code is below its dot, or beside it where the view ends before that, which on a phone it often does. [place-code.ts](../apps/web/lib/place-code.ts), [route.ts](../apps/web/components/globe/route.ts)
- **The camera** looks at the middle of the route, from as close as it can with both airports in view. If the route is too long for that, it stays near the aircraft. [frame-flight.ts](../apps/web/lib/frame-flight.ts) Afterwards it goes back to the distance it came from, unless the visitor has zoomed meanwhile. It stops when they take over, and jumps for visitors who asked for reduced motion.

### 6. Turning by itself

- **The camera moves, not the Earth**, so aircraft positions need no extra work. The lights move with the camera, or the far side would be dark.
- **Turn by elapsed time.** The `autoRotate` built into our globe controls turns a fixed amount per frame, so a 120 Hz screen would spin twice as fast as a 60 Hz one. We move the camera ourselves.
- **Two rules decide.** Which speed: the one the visitor picked, or else normal, and off while a flight is selected. And whether it turns now: not while the visitor moves the globe, and for a second after. They are plain functions in [spin.ts](../apps/web/lib/spin.ts), so they are tested without a browser.
- **Slower closer in**, by the same share as the mouse. At the closest zoom a normal turn would otherwise cross the whole view in about 3 seconds. Turning there loads finer land as it goes. There are only 108 tiles, 315 KB in all, and they come from our own files.

### 7. Detail where you look

Closer in, two things appear: callsigns beside the aircraft, and six more land dots for each old one. Both are requested up to a second before they are needed.

**They are loaded differently, because their sizes differ.** The first plan was to send callsigns in tiles. Measured with 8,177 real aircraft, every callsign in the world is one file of 29 KB, and the tiles for one view would have been 20 requests for 21 KB. So callsigns are one file. The finer land is 315 KB and 64,442 dots, of which a view needs 40 to 100 KB, so land is what comes in tiles.

- **Tiles** are bands of 15° of latitude, each cut into as many pieces as fit, so there are no slivers at the poles and nothing special about the date line. [tiles.ts](../apps/web/lib/tiles.ts)
- **What is in view** is decided by the camera's view and the horizon together, for downloading and for drawing. Tiles nearest the middle come first. [view.ts](../apps/web/lib/view.ts)
- **Looking ahead.** The camera's turning and zooming speed over the last 50 ms says where it will be in a second. Those tiles are requested too, at low priority. Not for visitors who asked their browser to save data.
- **Cancelling.** A request is cancelled 200 ms after its place left the view, or when a guess has not come true within its second. Without that patience, a tile at the edge was asked for, cancelled and asked for again, and so was everything ahead of somebody zooming in step by step. [detail-loader.ts](../apps/web/lib/detail-loader.ts)
- **The dots don't move.** The finer hexagon grid has a dot exactly where each coarse one is. Only the ones in between are downloaded, and they grow while the others shrink.
- **Nothing is thrown away.** There are 108 land tiles in all, so a list that drops the least recently used would never have anything to do.

**Labels never overlap.** For each label we work out once per update how far you can zoom out before it touches a more important one. The GPU compares that with the current zoom, so nothing is left to do per frame, and labels don't flicker while the globe turns. The order of their addresses decides which one is more important, because it is the same in every update. The work is spread over several frames, because in one go it blocked the page for 71 ms. [callsigns.ts](../apps/web/lib/callsigns.ts)

**Turning slows down as you get closer**, or a small movement of the mouse would throw the view across a continent.

## Many copies and no memory

Vercel starts copies of the API when people ask and stops them when they don't. Several can run at once, none knows of the others, and each can vanish as soon as its answer is sent. **So every request is treated as if the server had just restarted.** Four things follow.

**1. A visit is the alarm clock.** A timer in a paused copy doesn't ring. `GET /v1/live` answers first and then starts an update if one is due. `waitUntil` tells Vercel to let it finish. [main.ts](../apps/api/src/main.ts)

**2. Copies must agree on who polls.** If each looks whether a poll is due and then polls, all that look at the same moment will poll. In a test, 50 of 50 did, for 200 credits. So looking and claiming are one step: the row in `poll_state` has a number that goes up with each change, and a copy may change it only if the number is still the one it read. 50 tried, 1 succeeded. [feed-store.ts](../apps/api/src/data/feed-store.ts)

```sql
insert into poll_state (…) values (…)
on conflict (source) do update set …
where poll_state.revision = excluded.revision - 1
returning 1
```

- **The credits are taken with the claim**, before asking. A copy that vanishes can lose a picture, but not the count.
- **A claim runs out after 35 seconds**, 5 more than a poll may take. Then somebody else may try.
- **Whoever comes back late changes nothing**, because the number has gone up meanwhile.
- **The picture is saved before the claim is released.** Otherwise a visitor in between would be told that the next update is 96 seconds away.

**3. Memory is split into truth and cache.** The question is what happens if it is lost. If something would be wrong, it is in Postgres: credits, versions, paths. If something would only be slower, it stays in memory: the last 3 versions, and the airlines and routes of the last one.

**4. Nothing repeats by itself.** The airlines and routes are refreshed by Vercel's daily schedule, which has to send a secret. On your own computer it happens at the start.

**What it costs.** Without the database there are no new positions, which the `railway` branch still has. And a picture comes up to 10 seconds later, because somebody has to ask before anybody polls. The aircraft keep moving meanwhile.

**The spare picture** is for the worst case: the database is down and the CDN has nothing, as just after a deployment. Every half hour the newest picture is also written to a file store outside the database. The page asks for it only if it has nothing else to show. [spare-store.ts](../apps/api/src/data/spare-store.ts)

## When something fails

| What fails | What happens | Tested in |
| --- | --- | --- |
| The provider, for an hour | The last picture stays, with its real age. We try less and less often, up to every 10 minutes | `live.test.ts`, `outage.test.ts` |
| The provider sends under half of the aircraft | We keep the last picture for up to 10 minutes, because the sky doesn't empty that fast. After that, half a picture is better than an old one | `airspace.test.ts` |
| The database is gone or frozen | The CDN goes on with the last answers for up to a day. Who has nothing to look at gets the spare picture. No new positions, because without the database nobody can claim a poll | `outage.db.test.ts`, `live-feed.test.ts` |
| A copy of the API vanishes during a poll, or the database does | The credits stay counted. Everybody waits until 35 seconds after the poll began, then another may try | `feed.test.ts`, `outage.db.test.ts` |
| Our API | The page keeps what it has and tries again | `outage.test.ts` |

- **A failure must look like one.** Every answer we can't give is an error that no cache may keep. An empty answer would replace the good one in the CDN.
- **The page asks less and less often** while an update is due and doesn't come, up to once a minute. A CDN that answers for a broken server would otherwise get 30 times the usual requests.
- **Error messages stay in the log.** Visitors get one general sentence that nobody may cache.
- **The log holds only what goes wrong.** Two lines for each request would be 36 GB a day at 1,000 requests a second, and cost a fifth of the processor time.

**The load test** starts the real `main.ts`, with one file loaded before it that replaces the internet by an invented OpenSky and invented directory files. It uses its own database schema, so it costs no credits and leaves the development data alone. Visitors arrive at random moments, and each request is timed from when it was due, so a slow API can't hide by making visitors wait their turn. [load/](../apps/api/load/)

## The optimisation catalogue

Each gets a row in `docs/PERF.md` with before and after numbers. If it doesn't help, it comes out again.

### The ones you named

| Technique | How it applies here | Phase |
| --- | --- | --- |
| **Polling** | Two kinds: upstream paced by budget, browser timed by `nextUpdateAt` | 1 |
| **Caching** | Never-changing versioned files, then CDN, then browser. A least-recently-used list of tiles turned out to have no use, see [above](#7-detail-where-you-look) | 1, 3 |
| **Frustum culling** | See the note below | 3 |
| **Predictive prefetching** | Work out where the drag or zoom will end from its speed and load those tiles first. Only from our own files, **never upstream**. Off when the visitor has data saver on. **Done** | 3 |

**Frustum culling needs a closer look.** three.js already skips objects outside the camera's view, but all aircraft are one object, so it either draws all or none. Testing 10,000 aircraft one by one in JavaScript would likely cost more than letting the GPU discard them. On a globe two other things matter more:

1. **Horizon culling.** Half the aircraft are inside the view but behind the Earth. One dot product in the shader can skip them. **Tried and taken out**: with 10,000 aircraft it made no measurable difference on an M1. Try again if a phone struggles.
2. **Culling the network, not the drawing.** The view and the horizon together say which tiles are visible, so only those are downloaded and drawn. **Done**, for the finer land.

### The ones that are easy to miss

| Technique | What goes wrong without it | Phase |
| --- | --- | --- |
| Sharing one request between simultaneous callers | Everybody asks for a new version at once, and each question goes to the database. **Done** | 1, 4 |
| Remembering what the last version looked up | Every version asks the database about thousands of flights it already knew. **Done** | 5 |
| Not logging every request | 36 GB of log a day at 1,000 requests a second. **Done** | 5 |
| Knowing the price list | Any box over 400 square degrees costs the same 4 credits as the whole world, so "just the visible area" often saves nothing | 1 |
| Random delay on timers | Every browser asks in the same second | 1 |
| Correcting for wrong clocks | A laptop 30 s off draws aircraft 7 km away. Use the server's time. **Done** | 2 |
| Caching "not found" | Every viewer asks again about an aircraft nobody knows. **Done** | 4 |
| Downloading whole files instead of looking up one aircraft at a time | Every click costs a request to somebody else. **Done** | 4 |
| Cancelling outdated requests | A fast spin downloads tiles for places already passed. **Done** | 3 |
| Pausing when the tab is hidden | Background tabs keep polling, and coming back replays everything missed. **Done** | 2 |
| Drawing only when something changed | A still globe drains the battery. A turning globe has to draw every frame, so this helps once it stops. **Done** | 2 |
| Preparing land dots in advance | Computing them blocked loading for 325 ms, and land was one object per country (176) instead of one in total. **Done** | 2 |
| Giving the GPU time to start | Waiting for it made one 57 ms block. Creating the renderer and using it are now separate steps. **Done** | 2 |
| Leaving out libraries we hardly use | three-globe was 372 KB of the download, and only its glow was still needed. **Done** | 2 |
| Limiting pixel density to 2 | A 3x phone draws 2.25 times the pixels for no visible gain. **Done** | 0 |
| Same-origin API | Cross-origin requests can need an extra round trip first. **Done** | 0 |
| Freeing GPU memory | It isn't garbage collected. Each update brings new buffers, so the old ones are freed first. **Done** | 0, 2 |
| Handling the date line and poles | Tiles and routes break at 180°. **Done** | 3, 4 |

### Not using, and what would change that

| Skipped | Why | Reconsider when |
| --- | --- | --- |
| WebSocket or server-sent events | Data changes every 16 to 96 s, and open connections can't be cached by a CDN | Updates come faster than about every 5 s |
| Search on the server | Every keystroke would be a request, and the browser already needs the callsigns for the list | We search flights that aren't in the air |
| Callsigns in tiles | All of them together are 29 KB, and a view's tiles would be 20 requests for 21 KB | Labels carry much more than a callsign |
| Redis | The copies of the API share their state through Postgres, which is asked about once a minute per region of the CDN | The database becomes the slowest part |
| WebGPU | For many copies of one shape, it draws no faster than WebGL | We simulate on the GPU |
| Storing every position | About 9 million rows a day | We build history playback |
| Next.js route handlers as the API | The API is its own service, with its own layers and tests | The page needs data while it is being built |

## Storage

Postgres holds what is slow to fetch or must survive a restart. Tables are added in the phase that first uses them.

| Table | Purpose | Phase |
| --- | --- | --- |
| `poll` | Each poll: time, provider, credits left, aircraft count, duration | 1 |
| `poll_state` | One row for each source: credits, failures, and who is polling until when | 7 |
| `version` | The last few pictures, compressed and ready to send | 7 |
| `track` | The path flown by each aircraft in the air | 7 |
| `snapshot` | Unused here. The `railway` branch needs it, and both can share a local database | 1 |
| `aircraft` | Type and registration | 4 |
| `route` | The airports each callsign flies to, in order | 4 |
| `airport`, `airline` | Codes, names, cities and places | 4 |
| `directory_import` | When each of those four was last replaced | 4 |

## Light and dark

The colours are pairs in [globals.css](../apps/web/app/globals.css), and the browser picks one of each by the device's setting. A choice made with the button is stored in the browser and written on the root element, which overrides that. A few letters of script inside the page do this before the first paint, or a dark page would flash white. Choosing what the device wants anyway removes the stored choice, so the page follows the device again. The globe itself is dark in both. [theme.ts](../apps/web/lib/theme.ts)

## The globe component

It started as Aceternity's globe. What we changed, and why:

- **Kept**: dotted land, lighting, atmosphere.
- **Removed**: demo arcs, points and rings. They create objects per item and change at random.
- **Replaced**: three-globe, the library that drew the rest. The land dots come from a file prepared with the same hexagon grid, and the glow is that library's own shader.
- **Fixed**: it built a new scene and camera on every render, locked zoom, and didn't compile with React 19 types.
- **Pinned**: its installer replaces `@react-three/fiber` with a v10 alpha that `drei` doesn't support. We stay on v9, so **don't re-run `shadcn add @aceternity/globe-demo`**.

## Risks

| Risk | What we know | What we do |
| --- | --- | --- |
| OpenSky is unreachable from some networks | With a VPN on, every connection from the development Mac timed out. Without it, all of them worked | `simulated` and `adsblol` keep work moving. Test from the hosting provider **before** choosing it |
| OpenSky refuses the hosting provider's address | It says that it may block AWS, where Vercel's functions run. Not tried | Same test. Until then the public site shows simulated aircraft |
| Coverage gaps over oceans | OpenSky relies on ground receivers | Fade aircraft out as their data ages |
| Routes missing or wrong | 62% to 75% of airborne aircraft have a route that fits. About 1 in 20 listed routes can't be right | Leave out those without one, and label airport lists "with a known route" |
| One of the four files moves or changes its format | Each has a single publisher | The old copy stays. The API logs a warning every day |
| Flight number search finds nothing | 38% of callsigns in the route file contain a letter and usually differ from the ticket number | Suggest searching by airline or airport |
| 10,000 aircraft is a guess at the peak | On 2027-01-01, a public holiday, there were about 5,300 around 09:00 UTC and 7,794 at 13:41 UTC. 7,528 of those were recent enough to show | Keep designing for 10,000. The `poll` table records every count, so a normal weekday will show the real peak |
