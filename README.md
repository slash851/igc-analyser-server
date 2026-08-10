# IGC analyser server

An Express and TypeScript API for uploading IGC tracks, processing them with a
BullMQ worker, and storing flight logbook data in PostgreSQL.

## Run locally

1. Copy `.env.example` to `.env` and provide a strong `JWT_SECRET`.
2. Start PostgreSQL and Redis, then run `npx prisma migrate deploy`.
3. Run `npm run dev` in one terminal and `npm run worker` in another.

`docker compose up --build` starts PostgreSQL, Redis, the API, and the worker.
The API and worker share a Docker volume for uploaded IGC files.

## API

- `POST /auth/register` and `POST /auth/login`
- `GET /profile`
- `POST /flights/upload` (authenticated multipart field: `file`)
- `GET /flights`, `GET /flights/:id`, `DELETE /flights/:id`
- `POST /flights/:id/deep-analysis`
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

Run `npm run worker` alongside `npm run dev`; without the worker, flights
remain `UPLOADED`. Use the flight `GET` request above to poll its status.

For the selected-flight AI coaching request, use:

```bash
curl -X POST http://localhost:3000/flights/FLIGHT_ID/deep-analysis \
  -H "Authorization: Bearer $TOKEN"
```

Set `NVIDIA_API_KEY` in `.env` to enable NVIDIA NIM. The endpoint sends the
stored deterministic report (not the full track) to `openai/gpt-oss-120b` and
returns structured coaching. Free users receive two credits per rolling month;
Premium users are not credit-limited. A failed provider request refunds a
reserved free credit.

Retrieve account-level flight-history guidance with:

```bash
curl http://localhost:3000/logbook/insights \
  -H "Authorization: Bearer $TOKEN"
```

This endpoint summarises distance and duration, compares earlier with recent
recorded flights, groups flights by wing, and returns cautious recommendations.

Basic processing stores the GPS track, distance, altitude range, duration,
ground speed, climb/sink statistics, conservative thermal candidates, wind
estimate, glide analysis, XC estimate, and coaching prompts. Metrics are
post-flight estimates and are not a substitute for weather information,
official XC scoring, or in-flight safety decisions.
