# Launch

How the site goes online, and how to run it there. It is one container, built from the [Dockerfile](../Dockerfile), and one Postgres. Any host that runs containers will do. These steps are for Railway. **They haven't been run yet**, so correct them on the first launch.

## Before the public can see real aircraft

OpenSky's documentation says two things that only the owner of the account can decide about:

- The live API is "for research and non-commercial purposes". **Read their terms of use** in a browser, since their site refuses automated readers. One other site says that a live public product needs their written permission. We could not confirm that.
- "We may block AWS and other hyperscalers", and they don't want to be asked for exceptions. If they refuse our host, move the container or keep the invented aircraft. Don't work around the block.

So the site first goes online with invented aircraft, and says so on the page.

## First time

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

## Real aircraft

First see whether OpenSky answers this host at all. This asks without an account, so it costs none of our credits. `railway ssh --service site` opens a shell on the host, and there:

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
