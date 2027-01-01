# Recorded provider responses

Real responses, recorded on 2027-01-01 and cut down to a few aircraft, so tests never use the internet.

| File | Request | Chosen because |
| --- | --- | --- |
| `opensky-states.json` | `GET https://opensky-network.org/api/states/all` | Includes no position, no callsign, a negative altitude, no altitude, no climb rate, a position near the date line, and one hours old |
| `adsblol-point.json` | `GET https://api.adsb.lol/v2/lat/46/lon/7/dist/60` | Includes aircraft on the ground, and one with no callsign |
| `airlines.csv` | `standing-data` on GitHub, by Virtual Radar Server | Includes one without a three-letter code, and a name with a comma in it |
| `airports.csv.gz`, `routes.csv.gz` | `https://vrs-standing-data.adsb.lol/` | Includes an airstrip without a ticket code, and a route with a stop |
| `aircraft.csv.gz` | `aircraft.csv.gz` of `tar1090-db` | Includes a private aircraft, whose owner's name is replaced here |

Headers that came with them: OpenSky sent `X-Rate-Limit-Remaining: 393`. adsb.lol sent `x-ratelimit-limit: 500, 500;w=86400`, `x-ratelimit-remaining: 498` and `x-ratelimit-reset: 54074`.

Data from [The OpenSky Network](https://opensky-network.org), for non-commercial use, and [adsb.lol](https://adsb.lol), under the ODbL. Airlines are public domain. Aircraft are from [Mictronics](https://github.com/Mictronics/aircraft-database), under the ODC-By.
