# Live Polling Demo

Create a poll, share the link, and watch votes arrive live in every browser.

```
browser ──► Launchpad ingress ──┬─ /      ──► frontend  (React + Vite, served by nginx)
                                └─ /api/* ──► backend   (Node.js API) ──► Redis (catalog service)
```

| Component | Folder | What it does |
|---|---|---|
| **frontend** | `frontend/` | React single-page app. Create polls, vote, live result bars, share link. Built with Vite and served by unprivileged nginx on port 8080. |
| **backend** | `backend/` | Node.js API (no framework). Stores polls and votes in Redis, streams results over Server-Sent Events, and uses Redis pub/sub so every replica pushes every vote. Falls back to in-memory storage when `REDIS_HOST` is unset. |
| **redis** | catalog | Managed by Launchpad; injects `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD` into the backend. |

Both services share the ingress host `polls`, so the browser calls `/api` on the same origin with no CORS
(shape A in Launchpad's `multi-service-app` skill). Public URL per environment:
`https://polls-live-polling-demo-<tier>.<cluster domain>` (no `-<tier>` in prod).

The ingress passes `/api` through unchanged, so the backend serves `/api/...` itself. Start-up order is not
guaranteed: the backend keeps retrying Redis and answers `503` on `/api/healthz` until it is connected. One vote per browser is enforced server-side with an HttpOnly cookie. Polls expire after 7 days.

## Run locally

```sh
# terminal 1: API on :8080 (in-memory store)
cd backend && npm ci && npm start

# terminal 2: UI on :5173, proxies /api to :8080
cd frontend && npm ci && npm run dev
```

## API

| Method | Path | |
|---|---|---|
| POST | `/api/polls` | `{ "question": "...", "options": ["a", "b"] }` (2-8 options) returns `{ id }` |
| GET | `/api/polls/:id` | poll with `counts` |
| POST | `/api/polls/:id/vote` | `{ "option": 0 }` returns `{ counts }`; 409 if already voted |
| GET | `/api/polls/:id/stream` | SSE stream of `counts` events |
| GET | `/api/healthz` | readiness (checks Redis) |

## Deploying on Launchpad

`launchpad.yaml`, both Dockerfiles and `renovate.json` pass Launchpad's compliance check for the `live-polling-demo` project.
Build, sign and push one image per component:

| Service | Build context | Image |
|---|---|---|
| frontend | `frontend/` | `ghcr.io/23brewert/agentic-launchpad-poll-demo/frontend` |
| backend | `backend/` | `ghcr.io/23brewert/agentic-launchpad-poll-demo/backend` |

`.github/workflows/ci.yml` does this on every push to `main` and every `v*.*.*` tag:

1. **ci** (also on pull requests): backend tests (`npm test`) and the frontend build. This is the `ci` status check
   that branch protection and Renovate auto-merge require.
2. **image** (per service): BuildKit build with SBOM and max provenance attestations, push to GHCR, and a cosign
   keyless signature plus a test-results (metrics) attestation on the digest. Every image gets a semantic version
   tag. On `main` it is a prerelease of the version in the service's `package.json` (for example
   `0.2.0-main.42`); on a `vX.Y.Z` tag it is `X.Y.Z`. The run summary prints each `repo:version@digest` reference to
   register.

Then register both references on the project, promote and deploy. Launchpad trusts signatures from this workflow
on `main` only. Images built from a git tag are signed with a `refs/tags/...` identity and fail
`security.signature_required` unless an admin adds that identity. Bump `version` in both `package.json` files
after each release.

### One-time GitHub setup

- Branch protection on `main` requiring the `ci`, `gates` and `imageScan` checks.
- Install the Renovate app on the repository.
- After the first image push, make both GHCR packages readable by the cluster (public, or grant pull access).
