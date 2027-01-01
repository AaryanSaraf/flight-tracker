# Recorded provider responses

Real responses, recorded on 2027-01-01 and cut down to a few aircraft, so tests never use the internet.

| File | Request | Chosen because |
| --- | --- | --- |
| `opensky-states.json` | `GET https://opensky-network.org/api/states/all` | Includes no position, no callsign, a negative altitude, no altitude, no climb rate, a position near the date line, and one hours old |
| `adsblol-point.json` | `GET https://api.adsb.lol/v2/lat/46/lon/7/dist/60` | Includes aircraft on the ground, and one with no callsign |

Headers that came with them: OpenSky sent `X-Rate-Limit-Remaining: 393`. adsb.lol sent `x-ratelimit-limit: 500, 500;w=86400`, `x-ratelimit-remaining: 498` and `x-ratelimit-reset: 54074`.

Data from [The OpenSky Network](https://opensky-network.org), for non-commercial use, and [adsb.lol](https://adsb.lol), under the ODbL.
