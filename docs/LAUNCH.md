# Launch

How the site goes online, and how to run it there. It is one container, built from the [Dockerfile](../Dockerfile), and one Postgres. Any host that runs containers will do. These steps are for Railway. **They haven't been run yet**, so correct them on the first launch.

## Before the public can see real aircraft

**OpenSky needs a written licence for this, even though the site earns nothing.** Its [terms of use](https://opensky-network.org/about/terms-of-use) allow the API for non-profit research and education. For use in "a live product, service, or automated system" they ask for a written licence, "regardless of the entity's non-profit status". We know these sentences from a web search, because the page refuses automated readers. Read it before relying on them. Running OpenSky on your own computer to learn from it is a different matter.

OpenSky may also block large hosting companies, and doesn't want to be asked for exceptions from that. Don't work around a block.

| Aircraft | May the public see them? | |
| --- | --- | --- |
| Invented | Yes | What the site starts with. The page says that they are simulated |
| Real, from adsb.lol | Yes, with their name on the page. The licence is ODbL 1.0 | One circle of 250 nautical miles, by default around Frankfurt. `POSITION_PROVIDER=adsblol` |
| Real, from OpenSky | Only with their written licence | The whole world |

## Which Railway plan

| | Free | Hobby, $5 a month |
| --- | --- | --- |
| Projects | 1 | 50 |
| Databases | One volume of 0.5 GB for everything | 5 GB each |
| When nobody visits | Sleeps after 5 to 10 minutes. The first visit after that waits, and can fail once | Always on |
| Enough for | Invented aircraft, without a database | Everything |

**Real aircraft need Hobby.** Their airlines, airports, routes and types take 130 MB, up to 199 MB while they are refreshed, and each refresh writes another 265 MB to Postgres' log. That is too close to 0.5 GB. Invented aircraft need no database: the site runs without one, and logs a warning with each update.

## First time

For Hobby. On the Free plan, leave out the database and its variable, and use the one project there is.

```bash
railway login
railway init --name flight-tracker
railway add --database postgres
railway add --service site --repo AaryanSaraf/flight-tracker --branch main \
  --variables 'DATABASE_URL=${{Postgres.DATABASE_URL}}' \
  --variables 'POSITION_PROVIDER=simulated'
railway domain --service site
railway cdn enable --service site
```

Then, in the settings of the service:

1. Health check path: `/health`. A version that doesn't start never replaces one that runs.
2. Wait for CI before deploying.
3. One replica. Two would each poll OpenSky.
4. Region: Europe, near OpenSky. Visitors get nearly everything from the CDN, so it matters little to them.

**Set a spending limit** in the workspace's usage page. Traffic costs $0.05 per GB, and somebody who wants to can get around the CDN. At the limit the site stops, and the bill does too.

## Check it

```bash
SITE=https://the-address.up.railway.app
curl -s $SITE/api/v1/status                       # "database":"up"
curl -s $SITE/api/v1/live                         # a version
curl -sI $SITE/ | grep -i x-cache                 # HIT the second time
```

## Real aircraft from OpenSky

Only with their licence. First see whether OpenSky answers this host at all. This asks without an account, so it costs none of our credits. `railway ssh --service site` opens a shell on the host, and there:

```bash
node -e 'for (const url of ["https://auth.opensky-network.org/auth/realms/opensky-network/.well-known/openid-configuration", "https://opensky-network.org/api/states/all?lamin=46.9&lomin=7.4&lamax=47&lomax=7.5"]) fetch(url, { signal: AbortSignal.timeout(15000) }).then((r) => console.log(r.status), (e) => console.log("no answer", e.cause?.code ?? e.name))'
```

200 twice means that we can use it. 429 from the second is fine too: others on the same address used up what is free without an account. Anything else means we are refused. If both answer:

```bash
railway variable set OPENSKY_CLIENT_ID --stdin --skip-deploys --service site
railway variable set OPENSKY_CLIENT_SECRET --stdin --skip-deploys --service site
railway variable set POSITION_PROVIDER=opensky --service site
```

The first start downloads about 15 MB of airlines, airports, routes and aircraft, which takes around 20 seconds. Search works after that.

**Use one OpenSky copy at a time.** The site and a development copy with `POSITION_PROVIDER=opensky` share the same 4,000 credits a day.

## Later

- **A new version**: merge into `main`. The old one runs until the new one is healthy, so for a few seconds there are two. At worst that costs one extra poll of 4 credits.
- **Going back**: redeploy an earlier deployment from Railway's list.
- **Back to invented aircraft**: `railway variable set POSITION_PROVIDER=simulated --service site`
- **What went wrong**: `railway logs --service site`. It holds problems only, so nothing there is good news.

## What it costs

Railway charges for what is used: $10 a month per GB of memory, $20 per processor, $0.05 per GB sent. The site needs about 150 MB and Postgres about as much, which comes to roughly $3 to $4 a month. The Hobby plan costs $5 and includes $5 of use. Prices are from 2027-01-01.
