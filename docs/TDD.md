# Technical design

Read [SPEC.md](SPEC.md) first for what we are building. [PLAN.md](PLAN.md) has the order of work.

## The main idea

The obvious design is that each browser asks our server, and our server asks OpenSky. A global snapshot costs 4 credits and we get 4,000 a day, so 1,000 viewers refreshing once a second would spend **the whole day's budget in one second**.

So the two sides are cut apart:

```
 OpenSky ──(one poller, ~96 s apart)──▶ API ──(immutable files)──▶ CDN ──▶ browsers
            cost set by the budget             cost set by the            each one moves the
            never by viewers                   number of updates          aircraft itself, 60x a second
```

- **Upstream**: one poller, paced by the credits left. Viewers can wake it, but never make it poll faster.
- **Delivery**: each update becomes a file that never changes, so caches serve it, not us.
- **Motion**: the browser works out where each aircraft is between updates from its speed and heading.

Why 96 seconds is fine: 4,000 credits less 400 held back buys 900 polls a day. An airliner at 480 knots covers 24 km in 96 s, which is about 1 pixel on the default view (the globe is 622 px across). Zoomed in, it is many pixels, which is why motion is predicted in the browser.

## Layers and modules

```
apps/web                    frontend
apps/api/src
  controller/               HTTP only: parse, call a service, set cache headers
  business/
    service/                combines modules to answer one use case
    modules/feed/           getting data: which provider, when to poll, what we can afford
    modules/airspace/       the live picture: versions, encoding
    modules/flights/        who an aircraft is: callsign, airline, route, path   (phase 4)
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

`pollDelaySeconds` spreads the credits left over the time left. It corrects itself: if nobody watched for 20 hours, the remaining 4 hours can poll every 16 s instead of 96. The pace is in [poll-delay.ts](../apps/api/src/business/modules/feed/poll-delay.ts), and everything below is in [poller.ts](../apps/api/src/business/modules/feed/poller.ts).

- **Stop when nobody is watching.** No request for the current version in 5 minutes means no polling. The next visitor gets the last snapshot with its age and wakes the poller, which still polls only when the budget allows.
- **Trust the provider's count.** `X-Rate-Limit-Remaining` replaces our own estimate after every response.
- **Hold back a fixed 400 credits**, not a share of what is left. A share shrinks with every poll, and a simulated day spent 3,992 credits that way.
- **Learn when credits come back.** OpenSky says "daily" but not when. We assume midnight UTC until the count jumps up or a 429 tells us, and look once an hour even with nothing to spare.
- **Remember across restarts.** The last poll and what it taught us are stored, and stopping waits for a poll that is under way, so restarting over and over can't spend credits.
- **One poller.** We run one API process. Before there is a second, a Postgres advisory lock has to pick who polls. Until then two would still stay within the allowance, because both follow the provider's count.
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

Each poll produces a version, encoded once in a compact binary format: 16 bytes per aircraft. Its number is the time of observation, because a counter would start again after a restart and caches would serve the wrong picture. The last 5 stay available.

Aircraft whose position is over 255 seconds old are left out. In one real snapshot that was 190 of 5,201, the oldest by 4 hours.

| Field | Bytes | Precision |
| --- | --- | --- |
| Aircraft address | 3 | exact |
| Latitude, longitude | 3 + 3 | about 2 m |
| Altitude | 2 | 25 ft |
| Heading | 1 | 1.4° |
| Ground speed | 1 | 4 knots |
| Climb rate | 1 | 128 ft/min |
| Age of the position | 1 | 1 s |
| Flags, such as on the ground | 1 | |

10,000 aircraft make 160 KB before compression. As a comparison, adsb.lol's JSON measured 604 bytes per aircraft, or about 6 MB. Values are stored column by column (all latitudes, then all longitudes), because similar neighbours compress better and the GPU can read the columns directly.

**Callsigns are not in this format.** The whole Earth is drawn without them, and they would add 8 bytes to the 16. Each version keeps its callsigns beside it, in the same order, as a file of its own: 8 letters each, which [the labels](#7-detail-where-you-look) and [the lookup](#5-finding-a-flight-flights) use.

### 3. Delivery

| Request | Caching | Why |
| --- | --- | --- |
| `GET /v1/live` returns `{ version, observedAt, nextUpdateAt, source }` | A few seconds, shared | The only thing that changes |
| `GET /v1/snapshots/:version/world` | One year, `immutable` | A version never changes, so there is nothing to invalidate |
| `GET /v1/snapshots/:version/callsigns` | One year, `immutable` | Labels now, search and the list later |
| `GET /land/:version/:tile.bin`, from the web app | One year, `immutable` | Finer land for the area in view |
| `GET /v1/aircraft/:icao24` | Minutes, serve stale while refreshing | Changes rarely |

`nextUpdateAt` tells the browser when to ask again, so it makes one well-timed request per update instead of guessing. It adds a random 0 to 3 seconds, or every viewer would ask at the same moment.

### 4. Drawing 10,000 aircraft

- **One draw call.** All aircraft share one shape, drawn with GPU instancing. The shape is the aeroplane from Maki, Mapbox's public domain icons for maps.
- **The GPU does the moving.** Position, heading, speed and time are uploaded once per update. The vertex shader moves each aircraft along its path every frame, so JavaScript does no work per aircraft per frame.
- **No teleporting.** When an update arrives, each aircraft glides from its predicted position to the real one over about a second. JavaScript works out the corrections once per update, in [motion.ts](../apps/web/lib/motion.ts), and the GPU shrinks them to nothing. A correction of over 130 km is a wrong prediction, so that aircraft jumps.
- **Old news fades.** After 4 minutes without a new position an aircraft starts to fade, and after 10 it stops. Aircraft on the ground are drawn faintly.
- **One frame a second is enough when nothing else happens.** Even at the closest zoom, an airliner moves a sixth of a pixel in a second. Dragging, turning and gliding draw every frame.
- **React stays out of it.** Aircraft live in typed arrays, never in component state.

The sums exist twice, in the shader and in `motion.ts`. A browser test flies one aircraft east and north and checks that the GPU draws it where it should be.

### 5. Finding a flight (`flights`)

Search runs in the browser. The API sends one lookup per version, and every keystroke is answered from it without a request.

**What the lookup holds**, in the same order as that version's aircraft:

| Part | Size for 10,000 aircraft |
| --- | --- |
| Callsign, 8 characters. This part exists since phase 3 | 80 KB |
| Origin and destination, as positions in the airport table. 0 means unknown | 40 KB |
| Airports in use: codes, name, city | About 1,650 rows |
| Airlines in use: codes, name | Not measured |

Without the airline table, that compressed to 92 KB in a test with 10,000 callsigns picked at random from the route file.

**How it is built.** `airspace` has the callsigns and `flights` has the airlines and routes, so a service combines them once per version. Routes come from adsb.lol's single file, fetched once a day, so neither a search nor a new version causes an outside request.

**When it is downloaded.** After the first aircraft are drawn, so it never delays them. After that, only while someone is using search or the list. A callsign rarely changes in flight, so an older lookup still works for aircraft it already knows, matched by address.

**How a flight number becomes a callsign.** `EK412` splits into `EK` and `412`, and the airline table turns `EK` into `UAE`. Two details matter:

- 309 of the 990 two-letter codes belong to more than one airline, so try them all and show every match.
- Compare numbers without leading zeros: AF008 is filed as AFR8.

**How matches stand out.** Each aircraft has one brightness value on the GPU. It is rewritten when the search or the version changes, never per frame.

**If the lookup fails**, the globe keeps working and the search box says search is unavailable.

### 6. Turning by itself

- **The camera moves, not the Earth**, so aircraft positions need no extra work. The lights move with the camera, or the far side would be dark.
- **Turn by elapsed time.** The `autoRotate` built into our globe controls turns a fixed amount per frame, so a 120 Hz screen would spin twice as fast as a 60 Hz one. We move the camera ourselves.
- **One rule decides.** It turns when the speed isn't off, the last input was over 10 seconds ago, and the view isn't zoomed in. From phase 4, also only when nothing is selected and no search is active. It is a plain function in [spin.ts](../apps/web/lib/spin.ts), so it is tested without a browser.
- **No extra downloads.** It only turns at the opening zoom or further out, where the world snapshot is enough and no tiles are needed.

### 7. Detail where you look

Closer in, two things appear: callsigns beside the aircraft, and six more land dots for each old one. Both are requested up to a second before they are needed.

**They are loaded differently, because their sizes differ.** The first plan was to send callsigns in tiles. Measured with 8,177 real aircraft, every callsign in the world is one file of 29 KB, and the tiles for one view would have been 20 requests for 21 KB. So callsigns are one file. The finer land is 315 KB and 64,442 dots, of which a view needs 40 to 100 KB, so land is what comes in tiles.

- **Tiles** are bands of 15° of latitude, each cut into as many pieces as fit, so there are no slivers at the poles and nothing special about the date line. [tiles.ts](../apps/web/lib/tiles.ts)
- **What is in view** is decided by the camera's view and the horizon together, for downloading and for drawing. Tiles nearest the middle come first. [view.ts](../apps/web/lib/view.ts)
- **Looking ahead.** The camera's turning and zooming speed over the last 50 ms says where it will be in a second. Those tiles are requested too, at low priority. Not for visitors who asked their browser to save data.
- **Cancelling.** A request is cancelled 200 ms after its place left the view, or when a guess has not come true within its second. Without that patience, a tile at the edge was asked for, cancelled and asked for again, and so was everything ahead of somebody zooming in step by step. [detail-loader.ts](../apps/web/lib/detail-loader.ts)
- **The dots don't move.** The finer hexagon grid has a dot exactly where each coarse one is. Only the ones in between are downloaded, and they grow while the others shrink.
- **Nothing is thrown away.** There are 108 land tiles in all, so a list that drops the least recently used would never have anything to do.

**Labels never overlap.** For each label we work out once per update how far you can zoom out before it touches a more important one. The GPU compares that with the current zoom, so nothing is left to do per frame, and labels don't flicker while the globe turns. Aircraft in the air come before those on the ground. The work is spread over several frames, because in one go it blocked the page for 71 ms. [callsigns.ts](../apps/web/lib/callsigns.ts)

**Turning slows down as you get closer**, or a small movement of the mouse would throw the view across a continent.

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
| Sharing one request between simultaneous callers | 500 people click one aircraft and cause 500 lookups | 1 |
| Knowing the price list | Any box over 400 square degrees costs the same 4 credits as the whole world, so "just the visible area" often saves nothing | 1 |
| Random delay on timers | Every browser asks in the same second | 1 |
| Correcting for wrong clocks | A laptop 30 s off draws aircraft 7 km away. Use the server's time. **Done** | 2 |
| Caching "not found" | Aircraft with no known type are looked up forever | 4 |
| Cancelling outdated requests | A fast spin downloads tiles for places already passed. **Done** | 3 |
| Pausing when the tab is hidden | Background tabs keep polling, and coming back replays everything missed. **Done** | 2 |
| Drawing only when something changed | A still globe drains the battery. A turning globe has to draw every frame, so this helps once it stops. **Done** | 2 |
| Preparing land dots in advance | Computing them blocked loading for 325 ms, and land was one object per country (176) instead of one in total. **Done** | 2 |
| Giving the GPU time to start | Waiting for it made one 57 ms block. Creating the renderer and using it are now separate steps. **Done** | 2 |
| Leaving out libraries we hardly use | three-globe was 372 KB of the download, and only its glow was still needed. **Done** | 2 |
| Limiting pixel density to 2 | A 3x phone draws 2.25 times the pixels for no visible gain. **Done** | 0 |
| Same-origin API | Cross-origin requests can need an extra round trip first. **Done** | 0 |
| Freeing GPU memory | It isn't garbage collected. Each update brings new buffers, so the old ones are freed first. **Done** | 0, 2 |
| Handling the date line and poles | Tiles and paths break at 180°. **Done** for tiles | 3, 4 |

### Not using, and what would change that

| Skipped | Why | Reconsider when |
| --- | --- | --- |
| WebSocket or server-sent events | Data changes every 16 to 96 s, and open connections can't be cached by a CDN | Updates come faster than about every 5 s |
| Search on the server | Every keystroke would be a request, and the browser already needs the callsigns for the list | We search flights that aren't in the air |
| Callsigns in tiles | All of them together are 29 KB, and a view's tiles would be 20 requests for 21 KB | Labels carry much more than a callsign |
| Redis | One process holds one 160 KB snapshot | More than one API instance needs the same live state |
| WebGPU | For many copies of one shape, it draws no faster than WebGL | We simulate on the GPU |
| Storing every position | About 9 million rows a day | We build history playback |
| Next.js route handlers as the API | The poller needs one long-running process | Never, for the poller |

## Storage

Postgres holds what is slow to fetch or must survive a restart. Tables are added in the phase that first uses them.

| Table | Purpose | Phase |
| --- | --- | --- |
| `poll` | Each poll: time, provider, credits left, aircraft count, duration | 1 |
| `snapshot` | The latest one from each source, with its callsigns, so a restart isn't empty and doesn't spend credits | 1 |
| `aircraft` | Type and registration, including "not found", with the date fetched | 4 |
| `route` | Airports by callsign, replaced once a day from adsb.lol's file | 4 |
| `airport`, `airline` | Codes, names and cities, for the lookup | 4 |

Some callsigns cover several legs. EK412 is Dubai, Sydney, Christchurch, and 5% of routes are like it. `flights` picks the leg that fits the aircraft's position and heading, and search uses that leg.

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
| OpenSky refuses the hosting provider's address | Not confirmed either way | Same test. The poller can run somewhere else and push snapshots |
| Coverage gaps over oceans | OpenSky relies on ground receivers | Fade aircraft out as their data ages |
| Routes missing or wrong | All three samples were found, one only after dropping leading zeros. The share of live aircraft with a route is not measured | Hide the section when unknown, and label airport searches "flights with a known route" |
| Flight number search finds nothing | 38% of callsigns in the route file contain a letter and usually differ from the ticket number | Suggest searching by airline or airport |
| 10,000 aircraft is a guess at the peak | On 2027-01-01, a public holiday, there were about 5,300 around 09:00 UTC and 7,794 at 13:41 UTC. 7,528 of those were recent enough to show | Keep designing for 10,000. The `poll` table records every count, so a normal weekday will show the real peak |
