# Live Polling Demo

Create a poll, share the link, and watch votes arrive live in every browser.

- **Server:** Node.js (no framework), `server.js`
- **Live updates:** Server-Sent Events; Redis pub/sub fans updates out across replicas
- **Storage:** Redis from the Launchpad service catalog (`REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD` are injected). Without `REDIS_HOST` it falls back to in-memory storage for local runs.
- **One vote per browser**, enforced server-side with an HttpOnly cookie. Polls expire after 7 days.

## Run locally

```sh
npm ci
npm start          # http://localhost:8080
```

## API

| Method | Path | |
|---|---|---|
| POST | `/api/polls` | `{ "question": "...", "options": ["a", "b"] }` (2-8 options) returns `{ id }` |
| GET | `/api/polls/:id` | poll with `counts` |
| POST | `/api/polls/:id/vote` | `{ "option": 0 }` returns `{ counts }`; 409 if already voted |
| GET | `/api/polls/:id/stream` | SSE stream of `counts` events |
| GET | `/healthz` | readiness (checks Redis) |

## Deploying on Launchpad

`launchpad.yaml`, `Dockerfile` and `renovate.json` are compliant with org policy. Build, sign and push the image to
`ghcr.io/23brewert/agentic-launchpad-poll-demo`, then register it on the `live-polling-demo` project.
