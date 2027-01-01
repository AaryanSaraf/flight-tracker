# Launch

The site is at [flight-tracker-indol-nine.vercel.app](https://flight-tracker-indol-nine.vercel.app), with simulated aircraft.

How the site goes online on Vercel, and how to run it there. The page and the API are two services of one Vercel project, described in [vercel.json](../vercel.json). The steps for Railway are on the [`railway`](https://github.com/AaryanSaraf/flight-tracker/blob/railway/docs/LAUNCH.md) branch.

## Before the public can see real aircraft

**OpenSky needs a written licence for this, even though the site earns nothing.** Its [terms of use](https://opensky-network.org/about/terms-of-use) allow the API for non-profit research and education. For use in "a live product, service, or automated system" they ask for a written licence, "regardless of the entity's non-profit status". We know these sentences from a web search, because the page refuses automated readers. Read it before relying on them. Running OpenSky on your own computer to learn from it is a different matter.

OpenSky may also block large hosting companies, and doesn't want to be asked for exceptions from that. Vercel's functions run on AWS, which OpenSky names. Don't work around a block.

| Aircraft | May the public see them? | |
| --- | --- | --- |
| Invented | Yes | What the site shows. The page says that they are simulated |
| Real, from adsb.lol | Yes, with their name on the page. The licence is ODbL 1.0 | One circle of 250 nautical miles, by default around Frankfurt. `POSITION_PROVIDER=adsblol` |
| Real, from OpenSky | Only with their written licence | The whole world |

## First time

1. Sign in with `npm i -g vercel@latest` and `vercel login`.
2. In Vercel's dashboard, under Storage, add **Neon Postgres** in Frankfurt on the Free plan.
3. Then, in this folder:

```bash
vercel project create flight-tracker
vercel link --project flight-tracker
vercel integration resource connect <name of the database> flight-tracker -e production
openssl rand -hex 32 | tr -d '\n' | vercel env add CRON_SECRET production --sensitive
vercel deploy --prod
```

The tables are made by the first request. Nothing says which aircraft to show, so they are simulated.

4. For the spare picture, add a **private** Blob store under Storage and connect it to the project, for production only. Without one, everything else still works.

**Why production only**: a preview of a pull request would otherwise change the real site's tables. Without a database a preview shows the page, but no aircraft.

## Check it

```bash
SITE=https://the-address.vercel.app
curl -s $SITE/api/v1/status                       # "database":"up"
curl -s $SITE/api/v1/live                         # a version, from the second time on
curl -sI $SITE/api/v1/live | grep -i x-vercel     # HIT or STALE the second time
curl -s $SITE/api/v1/refresh                      # refused, without the secret
```

## Limits of the free plans

| What | Limit | What that means here |
| --- | --- | --- |
| Vercel: requests | 1,000,000 a month | 52,000 visits that only look (19 requests), 9,500 that choose a flight (about 105), or 7,700 very active ones (130) |
| Vercel: data sent | 100 GB a month | A very active visit takes 0.9 MB |
| Vercel: Blob | 2,000 writes a month | One every half hour makes 1,440 at most |
| Vercel: schedules | Once a day | Enough for the airlines and routes |
| Neon: time in use | About 400 hours a month at the smallest size | It sleeps after 5 minutes without visitors. Somebody watching day and night would use it up in 17 days |
| Neon: data sent | 5 GB a month | Each version is read once by each region of the CDN that needs it |
| Neon: storage | 1 GB | Real aircraft's airlines, airports, routes and types take 130 MB, and 199 MB while refreshing |

Credits that are left in the evening are spent before midnight UTC, so updates then come every few seconds. That uses more of everything.

Past a limit, that service pauses until the next month. There is no bill. Limits are from 2027-01-02.

## Real aircraft from OpenSky

Only with their licence. First see whether OpenSky answers from there at all. Then set `OPENSKY_CLIENT_ID` and `OPENSKY_CLIENT_SECRET` for production, in the project's settings and nowhere else, then `POSITION_PROVIDER=opensky`, and deploy again. Airlines and routes arrive with the next daily refresh. To have them at once, run the schedule by hand from the project's settings.

**Use one OpenSky copy at a time.** The site and a development copy with `POSITION_PROVIDER=opensky` share the same 4,000 credits a day, and have different databases, so they can't agree on who polls.

## Two things that only fail on Vercel

Both stopped the first versions that went online, and neither happens on your own computer.

- **A library in the old module format can't load one in the new format.** Vercel has its own module loader. CI starts the build with the same limit.
- **The entry file must not wait for the server to listen.** Vercel connects it only once the file has loaded, so every request hangs, without an error or a log. CI loads the built file with a server that never answers, and it has to finish anyway.

## Later

- **A new version**: `vercel deploy --prod`. The old one answers until the new one is ready. The CDN starts empty.
- **Going back**: `vercel rollback`
- **What went wrong**: `vercel logs`. The API writes down problems only.
