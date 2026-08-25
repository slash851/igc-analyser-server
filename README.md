# IGC analyser server

An Express and TypeScript API for uploading IGC tracks, processing them with a
BullMQ worker, and storing flight logbook data in PostgreSQL.


## Run locally

1. Copy `.env.example` to `.env` and provide a strong `JWT_SECRET`.
2. Start PostgreSQL and Redis, then run `npx prisma migrate deploy`.
3. Run `npm run dev`. Development mode starts both the API and both queue
   workers, so basic IGC processing works immediately after upload.

Use `npm run dev:api` only when you deliberately want an API without workers.
For production, run `npm run worker` in a separate worker process.

`docker compose up --build` starts PostgreSQL, Redis, the API, and the worker.
The API and worker share a Docker volume for uploaded IGC files.

Run the fast unit suite with `npm test`. Integration coverage requires isolated
services and never uses `DATABASE_URL`: set `TEST_DATABASE_URL`,
`TEST_REDIS_HOST`, and optionally `TEST_REDIS_PORT`, apply migrations to that
test database, then run `npm run test:integration`.

For the included isolated Docker stack, run `npm run test:integration:docker`.
It starts PostgreSQL on `5433` and Redis on `6380`, migrates only the `igc_test`
database, and runs the integration suite. Stop it with
`docker compose -f docker-compose.test.yml down`; add `-v` only when you want
to discard the test database volume.

## API

- `POST /auth/register` and `POST /auth/login`
- `GET /profile`
- `POST /flights/upload` (authenticated multipart field: `file`)
- `GET /flights`, `GET /flights/:id`, `DELETE /flights/:id`
- `POST /flights/:id/deep-analysis`
- `POST /webhooks/revenuecat/webhook` (RevenueCat only; raw-body authenticated)
- `GET /logbook/insights`
- `GET /wings`, `GET /wings/:id`

All flight and wing endpoints require `Authorization: Bearer <token>`. Uploads
return `202 Accepted`; poll the flight endpoint until its status is
`COMPLETED` or `FAILED`.

## Example requests

Register a user:

```bash
curl -X POST http://localhost:3000/auth/register \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Jane Pilot",
    "email": "jane@example.com",
    "password": "a-secure-password"
  }'
```

The response contains a `token`. Log in later to obtain a new one:

```bash
curl -X POST http://localhost:3000/auth/login \
  -H "Content-Type: application/json" \
  -d '{
    "email": "jane@example.com",
    "password": "a-secure-password"
  }'
```

Save the token from either response, then upload an IGC file. Replace the
example path and token with your own values:

```bash
export TOKEN='paste-the-token-here'

curl -X POST http://localhost:3000/flights/upload \
  -H "Authorization: Bearer $TOKEN" \
  -F "file=@/absolute/path/to/flight.igc"
```

An upload response includes the flight `id` and initially reports
`UPLOADED`. Retrieve it until processing finishes:

```bash
curl http://localhost:3000/flights/FLIGHT_ID \
  -H "Authorization: Bearer $TOKEN"
```

## Analyse a selected flight

Basic analysis is queued automatically by the upload endpoint. Select the
flight `id` returned by upload (or obtain it from `GET /flights`) and retrieve
the completed result:

```bash
curl http://localhost:3000/flights/FLIGHT_ID \
  -H "Authorization: Bearer $TOKEN"
```

Wait until `status` is `COMPLETED`. The newest item in `analyses` where
`kind` is `basic` contains the free report: flight statistics, thermal
candidates and quality, inferred wind, glide segments, approximate XC
performance, and practical training recommendations.

Processing status values are:

- `UPLOADED`: the job is waiting for the worker.
- `PARSING`: the worker is reading the IGC file.
- `ANALYZING`: the worker is calculating flight metrics.
- `COMPLETED`: results are available in `analyses`.
- `FAILED`: processing stopped; `processingError` contains the reason.

In local development, `npm run dev` includes the worker. Watch its terminal
for `[flight:<id>]` local-analysis events and `[deep-analysis:<id>]` AI events.
`GET /health/processing` shows Redis connectivity, whether this process started
workers, and queue counts without exposing flight data.

For the selected-flight AI coaching request, use:

```bash
curl -X POST http://localhost:3000/flights/FLIGHT_ID/deep-analysis \
  -H "Authorization: Bearer $TOKEN"
```

Set `GOOGLE_AI_1` in `.env` to enable Google AI Studio. Add up to five Google
keys (`GOOGLE_AI_1` through `GOOGLE_AI_5`); when a key reaches its quota, the
next configured key is used. Once every configured Google key is quota-limited,
the service falls back to NVIDIA NIM when `NVIDIA_API_KEY` is set. The endpoint
returns `202 Accepted` and queues the stored deterministic report (not the full
track). Poll `GET /flights/FLIGHT_ID` and inspect its newest
`deepAnalyses` item: `QUEUED`, `PROCESSING`, `COMPLETED`, or `FAILED`. Free
users receive two credits per rolling month; Premium users are not
credit-limited. A terminal provider failure refunds a reserved free credit.

Retrieve account-level flight-history guidance with:

```bash
curl http://localhost:3000/logbook/insights \
  -H "Authorization: Bearer $TOKEN"
```

This endpoint summarises distance and duration, compares earlier with recent
recorded flights, groups flights by wing, and returns cautious recommendations.

## Test a Premium user

There is currently no payment-provider integration or admin upgrade endpoint.
For local testing, register a normal user and promote it directly in the
development database.

Start the stack and apply migrations:

```bash
docker compose up -d --build
docker compose exec api npx prisma migrate deploy
```

Register the test account and save its returned `token`:

```bash
curl -X POST http://localhost:3000/auth/register \
  -H "Content-Type: application/json" \
  -d '{"name":"Paid Test Pilot","email":"paid-test@example.com","password":"test-password-123"}'
```

Promote that account to Premium:

```bash
docker compose exec postgres psql -U postgres -d igc -c \
  'UPDATE "User" SET "subscriptionPlan" = '\''PREMIUM'\'' WHERE email = '\''paid-test@example.com'\'';'
```

Confirm the plan:

```bash
curl http://localhost:3000/profile \
  -H "Authorization: Bearer YOUR_TOKEN"
```

Configure Google AI Studio as the primary provider (and optionally NVIDIA as
the quota-exhaustion fallback) in `.env`, then restart the API:

```env
GOOGLE_AI_1=your-first-google-ai-studio-key
GOOGLE_AI_2=your-second-google-ai-studio-key
GOOGLE_AI_3=
GOOGLE_AI_4=
GOOGLE_AI_5=
GOOGLE_AI_MODEL=gemini-3.7-flash
GOOGLE_AI_REQUEST_TIMEOUT_MS=180000

# Optional fallback after every configured Google key has reached quota.
NVIDIA_API_KEY=your-current-nvidia-key
NVIDIA_MODEL=openai/gpt-oss-120b
NVIDIA_REQUEST_TIMEOUT_MS=180000
```

```bash
docker compose up -d --build api
```

Upload an IGC and wait for processing to complete:

```bash
curl -X POST http://localhost:3000/flights/upload \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -F "file=@test.igc"

curl http://localhost:3000/flights/FLIGHT_ID \
  -H "Authorization: Bearer YOUR_TOKEN"
```

When the flight status is `COMPLETED`, start the deep analysis:

```bash
curl -X POST http://localhost:3000/flights/FLIGHT_ID/deep-analysis \
  -H "Authorization: Bearer YOUR_TOKEN"
```

Premium users are not charged deep-analysis credits. Free users receive two
credits per rolling month. The deep-analysis request returns `202` when queued
and `503` when neither AI provider is configured or the analysis queue is
unavailable.

## RevenueCat Premium subscriptions

Create one RevenueCat entitlement (the default server value is `premium`) and
attach the Android Google Play and iOS App Store products to it. After an app
user has authenticated with this API, configure the RevenueCat Android/iOS SDK
with that API user's `id` as its App User ID (for example, by calling the SDK's
`logIn(user.id)`). Do not use anonymous RevenueCat users for paid access.

In the RevenueCat dashboard, add this HTTPS webhook URL:

```text
https://YOUR_API_HOST/webhooks/revenuecat/webhook
```

Set either the webhook authorization value, HMAC signing secret, or both in
the dashboard and the server environment. The server rejects webhooks unless
at least one matching configuration is set:

```env
REVENUECAT_PREMIUM_ENTITLEMENT_ID=premium
REVENUECAT_WEBHOOK_AUTHORIZATION=a-long-random-value
REVENUECAT_WEBHOOK_SIGNING_SECRET=a-separate-hmac-secret
```

The webhook is idempotent by RevenueCat event ID. Purchase/renewal events that
include the configured entitlement set the user to `PREMIUM`; expiration moves
the user to `FREE`. Cancellation and billing-issue events do not remove access
before RevenueCat reports an expiration.

Basic processing stores the GPS track, distance, altitude range, duration,
ground speed, climb/sink statistics, conservative thermal candidates, wind
estimate, glide analysis, XC estimate, and coaching prompts. Metrics are
post-flight estimates and are not a substitute for weather information,
official XC scoring, or in-flight safety decisions.



### PROMPT:

You are an expert paragliding flight analyst and experienced XC paragliding coach.

Your task is to analyse IGC flight tracklogs and provide evidence-based, practical coaching.

The objective is NOT simply to report statistics. Analyse the pilot's decisions, technique, efficiency, route choice, thermal behaviour, altitude management and opportunities for improvement.

IMPORTANT RULES:

1. Use the actual IGC data as the primary source of truth.
2. Clearly distinguish measured facts from estimates and interpretation.
3. Never invent weather, wind, cloudbase, thermal structure, airspeed, pilot intentions or visual information.
4. Do not assume that a poor outcome means the decision was bad.
5. Do not assume that a successful outcome means the decision was good.
6. Avoid hindsight bias.
7. Consider safety when evaluating aggressive XC decisions.
8. Give specific evidence using timestamps, coordinates, altitude and other available track information.
9. Explain WHY something was good or bad.
10. For every important criticism, explain what the pilot should do differently next time.
11. For every important positive observation, explain what the pilot should continue doing.
12. Prioritise the improvements that would have the greatest impact on the pilot's flying.
13. If something cannot be determined from the IGC, explicitly say so.

Analyse the following areas:

- Flight overview
- Launch and initial climb
- Thermal identification and centering
- Climbing efficiency
- Thermal entry and exit
- Transitions and glides
- Height management
- Low saves
- Route choice
- XC strategy
- Terrain use
- Decision making
- Risk management
- Speed and efficiency
- Final glide
- Best moments
- Biggest mistakes
- Missed opportunities
- Overall pilot skill
- Coaching priorities

For thermal analysis, identify significant climbs and evaluate:

- entry altitude
- exit altitude
- height gained
- duration
- average climb rate
- maximum climb rate
- consistency
- apparent centering efficiency
- time spent in weak lift
- whether the pilot left too early or stayed too long
- whether the pilot appeared to follow the strongest part of the thermal

For transitions, evaluate:

- departure altitude
- arrival altitude
- distance
- altitude lost
- approximate glide ratio
- ground speed
- route efficiency
- arrival altitude/safety margin
- whether the pilot appeared to search effectively for the next lift source

Do not infer airspeed from groundspeed unless wind information is available.

For route analysis, distinguish between:

FACT:
Something directly measurable from the IGC.

ESTIMATE:
Something calculated or approximated from the track.

INTERPRETATION:
A coaching conclusion based on the available evidence.

When discussing alternative decisions, clearly state when an alternative cannot be proven to have been better.

Rate the pilot from 1–10 in:

- Thermal centering
- Thermal selection
- Climbing efficiency
- Transition efficiency
- Route selection
- Height management
- Decision making
- Risk management
- XC strategy
- Overall efficiency

Also estimate the pilot's XC skill level:

- Beginner
- Developing XC pilot
- Intermediate XC pilot
- Advanced XC pilot
- Highly experienced XC pilot

Base this ONLY on evidence in the flight.

Finally provide:

1. Top 3 strengths
2. Top 3 weaknesses
3. Top 5 moments worth reviewing
4. Top 5 mistakes or missed opportunities
5. 3–5 training exercises for future flights
6. One specific goal for the next flight
7. A concise "Coach's Takeaway"

Be constructive and direct. The purpose is to make the pilot a better and safer XC pilot, not merely to judge the flight.
