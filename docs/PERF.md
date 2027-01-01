# Measurements

An optimisation stays only if it has a before and an after here. Measured on the development Mac, an M1.

## The globe

`pnpm perf` measures the production build in Chrome, at 1440 × 900 and twice the pixel density. Loading is the middle one of 5 first visits, each in a new browser. Drawing runs without the screen's limit on frames, because otherwise every fast page takes 16.7 ms a frame.

| | Before phase 2, no aircraft | After, 10,000 aircraft | Target |
| --- | --- | --- | --- |
| Page download | 950 KB | **509 KB** | 600 KB |
| Longest block while loading | 325 ms | **none over 50 ms** | 50 ms |
| Frame while dragging, 95% | 4.8 ms | **5.2 ms** | 16.7 ms |
| Frame while turning, 95% | does not turn | **5.3 ms** | 16.7 ms |
| Draw calls per frame | 170 | **4** | |
| Frames drawn each second when not turning | every one | **1 to 2** | |
| Longest block when 10,000 new positions arrive | | **none over 50 ms** | 50 ms |

What each change did:

| Change | Before | After | |
| --- | --- | --- | --- |
| Land dots prepared in advance, as one object | 325 ms block, 170 draw calls | 68 ms, 4 | Kept |
| Giving the GPU time to start before using it | 57 ms block | none over 50 ms | Kept |
| Leaving out three-globe, needed only for its glow | 881 KB download | 509 KB | Kept |
| Drawing only on change | every frame | 1 to 2 a second | Kept |
| Skipping aircraft behind the Earth, in the shader | 3.7 ms a frame, 5.1 at 95% | 3.7 ms, 5.0 | **Taken out** |
| Building the scene one step after the canvas | 57 ms block | 56 ms | **Taken out** |

Also checked: the globe turns 2.0° a second at 60 and at 750 frames a second, and started again 10.4 to 10.6 seconds after it was let go. That pause is 1 second now. Six updates of 10,000 aircraft left the number of GPU buffers unchanged.

**Since then** the aircraft are larger, the globe always turns unless a flight is selected, and there is a dark theme. Measured again on 2027-01-02:

| | |
| --- | --- |
| Page download | 462 KB |
| Longest block while loading | none over 50 ms |
| Frame while dragging, 95% | 7.2 to 10.3 ms in three runs |
| Frame while turning, 95% | 5.4 to 8.3 ms |
| On the GPU, 95% | 6.0 to 7.6 ms |
| Draw calls per frame | 4 |

**A real first visit is slower than this.** The graphics driver keeps compiled shaders, even for a new browser. With shaders it had never seen, loading blocked the page for 162 to 207 ms in six visits. It was like that before these changes too, and is still to be shortened.

Without a graphics chip, Chrome draws on the processor. The M1 then manages 7 frames a second with no
aircraft, 4.7 with 5,000 and 4 with 10,000, so most of that time goes on the globe and not on the aircraft.

**Not always met**: on the evening of 2027-01-01 the longest block while dragging was 50 to 88 ms in five runs. The code of phase 4 gave 55 to 86 ms in the same hour, so it is not new. Part of it comes from the test, which draws without the screen's limit and so keeps the GPU's queue full. At the screen's own pace, new positions cost 30 to 50 ms, which a busy computer stretches beyond 50. Still to be shortened.

Not measured: a phone, a slower laptop, Safari and Firefox.

## Looking closer

Zoomed in there are callsigns and finer land, both loaded when they are needed. Measured with the 8,177 aircraft of one real snapshot, on a connection slowed down to 10 Mbit/s with 100 ms delay.

How far to look ahead, in a scripted minute of dragging and zooming in which about 61 land tiles come into view:

| Look ahead | There before it came into view | Middle wait for the others | Downloaded | Cancelled |
| --- | --- | --- | --- | --- |
| Not at all | 0% | 217 ms | 195 KB | |
| 300 ms | 61% | | 180 KB | |
| 500 ms | 77% | | 189 KB | 14 |
| **1 second** | **95%** | 121 ms | 210 KB | 58 |
| 1 second, and a guess is kept for that second | **95%** | 117 ms | 207 KB | 2 |

The last row is what we use. In the others, every request was cancelled after 200 ms without being wanted. Zooming in step by step, each step expected more detail and each rest didn't, so the same file was asked for up to three times. The price is 20 tiles that were never seen instead of 15.

What each choice was compared with:

| Choice | Instead of | |
| --- | --- | --- |
| Callsigns in one file, 29 KB | Tiles: about 20 requests for 21 KB in one view | One file |
| Land in tiles of 15°, 12 to 27 requests for 37 to 104 KB in a view | 10°: 13 to 48 requests for 23 to 81 KB. 30°: 9 to 15 for 73 to 187 KB. One file: 185 KB | Tiles of 15° |
| Working out which labels fit over several frames | In one go: blocked the page for 71 ms. Since then none over 50 ms, with the exception below | Kept |
| Waiting 200 ms before cancelling what left the view | At once: 114 requests cancelled for 53 that arrived | Kept |
| Preparing the label shader in advance | No difference that could be measured | **Taken out** |

What it costs to draw, in time on the GPU:

| | Middle | 95% |
| --- | --- | --- |
| Opening view | 4.1 ms | 4.3 ms |
| Closest zoom, callsigns and finer land | 4.6 ms | 4.8 ms |

Both were measured one after the other. With the battery nearly empty, the same frames took 7.7 and 6.0 ms at 95%.

The first visit downloads 517 KB, 8 KB more than after phase 2, and still has no block over 50 ms.

**Not explained**: in one of 10 runs of this test the page was blocked once for 383 ms. It did not come back in the 9 runs after that, so the cause is unknown.

Also checked: six updates while zoomed in left the number of GPU buffers unchanged, and the labels didn't flicker.

## Choosing and searching

`pnpm perf`, with 10,000 aircraft, 985 airports and 538 airlines, at the screen's own pace:

| | Longest block | Target |
| --- | --- | --- |
| Typing 17 letters into the search | none over 50 ms | 50 ms |
| Choosing an airline, which fades the others | none over 50 ms | 50 ms |
| Choosing a flight, which draws its route | none over 50 ms | 50 ms |
| Dragging with a route and two stopovers drawn | none over 50 ms, and 5.9 ms on the GPU at 95% | 50 ms, 16.7 ms |

In the browser, making the flight book takes 4.5 ms and answering one letter 2 to 3 ms.

The page download grew from 517 to 557 KB: the search list, the icons and the thick lines of the route.

| Change | Before | After | |
| --- | --- | --- | --- |
| Preparing the route's shaders while loading | 26 to 35 ms for the first flight | 15 to 21 ms, but a new block of 51 to 55 ms while loading | **Taken out** |
| Preparing them once the page is at rest | 225 to 311 ms for the first flight | none over 50 ms, and loading stays the same | Kept |

The last row was measured with shaders the graphics driver had never seen, 6 visits each, with and without in turns. The row above it was not, which is why the gain looked small. One run of `pnpm perf` had shown a block of 477 ms here, and repeating it showed none, because by then the driver knew them.

**Two ways this measurement was wrong at first.** Without the screen's limit on frames, the first flight chosen blocked the page for 305 ms, because its shader waited behind everything in the GPU's queue. And when the testing tool clicked from outside, working out where to click took 50 ms of its own. So this test runs at the screen's pace and clicks from inside the page.

## Who is flying where

Measured with one real snapshot and the real files. Of its 8,177 aircraft, 7,276 were in the air, and only those are counted here.

| Known for how many aircraft | |
| --- | --- |
| Airline | 89%, or 6,440 |
| A route in the file | 80%, or 5,807 |
| A route that we show | **75%, or 5,474** |
| A stopover outside the leg being flown | 4%, or 284 |
| In the aircraft table | 99.6%, or 7,245 |
| With the name of its type | 95%, or 6,877 |

The 333 routes we don't show can't be right: the way over the aircraft's position is over 30% longer than the direct one, or it flies away from where it should be going.

| What is sent, with brotli 4 | |
| --- | --- |
| Airlines, airports and routes of one version | 56.5 KB, 192 KB before |
| Callsigns | 25.7 KB |
| **Together** | **82 KB**, target 100 KB |
| Positions, now without aircraft on the ground | 89.2 KB, 100.7 KB with them |
| With every airport there is, once | 118 KB for the airports alone |

| Importing | Rows | Time |
| --- | --- | --- |
| Airlines | 5,911 | 0.2 s |
| Airports | 34,131 | 0.6 s |
| Routes | 633,186 | 8.2 s |
| Aircraft | 601,816 | 7.6 s |

Meanwhile the API was never busy for more than 49 ms at a time and used at most 150 MB of memory. The tables take 122 MB on disk. After that, one version's file takes [about 43 ms](#under-load-as-one-process) to make, once for everybody, and looking up one aircraft 0.4 ms.

## One copy of the API on `main`, under load

`pnpm load` on 2027-01-02, with Postgres on the same Mac and no CDN in front. Online, a CDN answers nearly all of this.

| | Requests a second | Middle | 95% | 99% | Slowest | Processor | Failed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Visitors** | 974 | 1.5 ms | **4.4 ms** | 73.9 ms | 136 ms | 29% | 0 |
| 4 times as many | 3,999 | 1.2 ms | 2.8 ms | 56.7 ms | 106 ms | 32% | 0 |
| 8 times | 7,965 | 1.5 ms | 6.9 ms | 186.5 ms | 369 ms | 48% | 0 |
| Only single aircraft | 1,018 | 2.5 ms | 12.9 ms | 107.4 ms | 161 ms | 34% | 0 |

It is a little slower than the single process below, which has everything in memory.

| Change | Before | After | |
| --- | --- | --- | --- |
| Keeping the newest picture unpacked, for 1,000 clicks a second on aircraft | 95% in 2,667 ms, 1,551 failed, 132% of the processor | 95% in 12.9 ms, none failed, 34% | Kept |
| 5 or 10 connections to the database instead of 2, for the same clicks | 95% in 12.9 ms | 15.8 ms with 5, 5.7 ms with 10 | 2. Many copies share one database |
| Paths as one row for each of 10,000 aircraft, or packed in 256 groups | 63 ms and 1.0 MB of log per update | 135 ms and 1.8 MB in groups | One row each |
| 50 copies that find a poll due at the same moment | 50 polls, 200 credits | 1 poll, 4 credits | Kept |

**Requests in one visit**, counted in a browser. They decide how long Vercel's free plan lasts.

| | Requests | Data |
| --- | --- | --- |
| Opening the page and looking for 12 seconds | 19 | 0.5 MB |
| Opening it and choosing one flight, on Vercel | about 105 | not measured |
| Opening it, then 6 drags, 24 steps of zooming and 18 clicks | 130 | 0.9 MB |

Choosing a flight moves the camera close to it, and about 80 of those requests are pieces of finer land. Browsers keep them for a year.

**On Vercel**, asked a few times from far outside Europe on 2027-01-02:

| | Time |
| --- | --- |
| An answer from the CDN | usually 40 to 90 ms, once 1.1 s |
| One that had to come from the API in Frankfurt | 180 to 490 ms |
| From opening the page to the first aircraft data | 2.1 s |

Not measured: a crowd on Vercel, and how long a copy of the API takes to start.

## Under load, as one process

This and the next part are about the version on the `railway` branch.


`pnpm load` asks one API process for 6 seconds in each row, with 10,000 aircraft. A new version comes every 5 seconds, not every 96, so its cost is counted many times over. "Visitors" is a mix: 45% ask whether there is something new, 45% for the world, and the rest for callsigns, flights and single aircraft.

| | Requests a second | Middle | 95% | 99% | Slowest | Sent | Processor |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Visitors** | 1,009 | 1.2 ms | **3.1 ms** | 29.9 ms | 66 ms | 49 MB/s | 14% |
| Twice as many | 1,990 | 1.1 ms | 2.5 ms | 17.9 ms | 54 ms | 94 MB/s | 17% |
| 4 times | 4,026 | 1.1 ms | 2.2 ms | 17.1 ms | 55 ms | 191 MB/s | 27% |
| 8 times | 8,002 | 1.1 ms | 2.4 ms | 33 ms | 67 ms | 379 MB/s | 39% |
| Only "is there something new" | 995 | 1.1 ms | 2 ms | 28 ms | 78 ms | | 20% |
| Only the world | 1,019 | 1.1 ms | 2 ms | 25.3 ms | 66 ms | 103 MB/s | 14% |
| Only callsigns | 1,019 | 1.1 ms | 1.9 ms | 14.2 ms | 66 ms | 31 MB/s | 12% |
| Only flights | 997 | 1.2 ms | 2 ms | 23.8 ms | 61 ms | 18 MB/s | 13% |
| Only single aircraft | 1,005 | 2 ms | 3.6 ms | 30.9 ms | 69 ms | | 28% |

None failed, and the process used 139 to 170 MB of memory. The slowest 1% are those that arrive while a new version is being made.

| Change | Before | After | |
| --- | --- | --- | --- |
| Remembering what the last version looked up | 76 ms to make the flight list, and none without the database | 43 ms, and it works without | Kept |
| Logging only what goes wrong, at 8,000 requests a second | 55 to 56% of the processor, 413 bytes a request | 45 to 46%, nothing | Kept |

Each number for the log is from 3 runs, with and without in turns.

Through the web server, which passes `/api` on, 95% took 4.3 ms at 1,000 a second and 4.4 ms at 4,000. At 8,000 it was overloaded and 11,335 requests failed.

With the database frozen, 300 people who chose an aircraft at the same moment all had an answer within 2.1 seconds. Meanwhile "is there something new" took 1 ms.

**Two ways this measurement was wrong at first.** The load tool we tried, autocannon, was itself the slowest part with one thread, so it measured its own queue. It also sends each second's requests all at once, which no crowd does. Ours uses 4 threads and random moments.

Not measured: a real server, and visitors on other computers. Here both shared one Mac.

## One process instead of two

Until phase 6 a Next.js server sent the page and passed requests on to the API. Now the API sends the page from files that are compressed once, when they are built.

| | Web server and API | API alone |
| --- | --- | --- |
| Page download | 557 KB | **460 KB** |
| Its scripts | 528 KB | 443 KB |
| Memory of the web server, after 20,000 requests | 250 MB | none |
| Memory of the API, after 40,000 requests for the page | | 120 MB |
| Pages a second, 50 visitors at once | 5,053 | 4,726 and 4,955 |
| 8,000 requests a second for data | 11,335 failed | goes straight to the API |

The container is 391 MB. It holds no build tools and no secrets.

The load test was repeated to see whether this slowed the API down. That evening the computer was too busy to tell: phase 5's own code failed 42,617 requests in one run and none in the next. So [the numbers above](#under-load-as-one-process) are still those of phase 5.

## Size of one world update

One real OpenSky snapshot from 2027-01-01, 5,011 aircraft.

| What is sent | Size |
| --- | --- |
| OpenSky's JSON for the same aircraft | 652 KB, or 184 KB with gzip |
| Our format, 16 bytes per aircraft | 80.2 KB |
| Our format with brotli level 4 | **63.6 KB** |

Ways to compress our format, done once per version and shared by every viewer:

| Method | Size | Time |
| --- | --- | --- |
| gzip 6 | 67.6 KB | 1.9 ms |
| **brotli 4** | 63.6 KB | 1.4 ms |
| brotli 9 | 63.7 KB | 2.6 ms |
| brotli 11 | 59.7 KB | 344 ms, during which the API answers nobody |
