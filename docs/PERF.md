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
| Frames drawn each second when left alone | every one | **1 to 2** | |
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

Also checked: the globe turns 2.0° a second at 60 and at 750 frames a second, and starts again 10.4 to 10.6 seconds after it is let go. Six updates of 10,000 aircraft left the number of GPU buffers unchanged.

Without a graphics chip, Chrome draws on the processor. The M1 then manages 7 frames a second with no
aircraft, 4.7 with 5,000 and 4 with 10,000, so most of that time goes on the globe and not on the aircraft.

Not measured: a phone, a slower laptop, Safari and Firefox.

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
