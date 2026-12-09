# Agentic Launchpad MCP: consumer feedback

Notes from an agent (Claude Code) building and onboarding a two-service app (React frontend + Node API + catalog Redis)
on 2026-12-08. Ordered by how much each one cost during the session. "Observed" means it actually happened; "Gap" means
information the agent needed and could not get from the server.

---

## Re-test after the multi-component / routing upgrade

Re-tested with probes against the upgraded server. Status of the findings below, then new ones.

| # | Finding | Status |
|---|---|---|
| 1 | Multi-component apps and routing undocumented | **Fixed.** The `multi-service-app` skill answers every question: shapes A-D, `ingress.host` (defaults to the service name), prefix not stripped, longest path wins, in-cluster `http://<name>` on port 80, `LAUNCHPAD_<NAME>_URL` / `_PUBLIC_URL`, no start-up order. Very good. Still open: SSE / WebSocket support and ingress timeouts or buffering are not mentioned. |
| 2 | `validate_config` doesn't list allowed keys | **Partly fixed.** Errors now carry a `reference` pointer and the new conflict errors include a fix. But see N1: the reference tool can't be called. |
| 3 | No service-to-Dockerfile link | **Still open, confirmed.** A probe with `backend/Dockerfile` `EXPOSE 9090` and service `backend` `port: 8080` raised no `config.port_matches` finding. |
| 4 | Inconsistent `.dockerignore` finding | **Still open, and worse than first reported.** A probe with `backend/.dockerignore` = `node_modules` only (no `.git`, no `.env`) raised no finding at all. |
| 5-15 | Others | Unchanged. |

### New findings

**N1. `get_config_reference` is referenced but not exposed (High).** The `multi-service-app` skill says "`get_config_reference`
has the full field list. Do not probe the schema by trial and error", and `validate_config` errors say "Call
get_config_reference (GET /api/v1/config/reference)". No such MCP tool exists after reconnecting; it seems to be an
HTTP endpoint only. An agent is told not to probe and given nothing to call instead. Expose it as a tool.

**N2. `host` defaulting to the service name is a silent pitfall (High).** `frontend` on `ingress: { path: / }` and
`backend` on `ingress: { path: /api }` without `host` validates with **no warning**, yet they land on two different
hostnames, so a same-origin front end's `/api` calls go to the front end and fail. This app's first config had exactly
this shape. Suggestions:
- Warn when a service has a non-root ingress path and no other service on the same host serves `/` (the path then
  only makes sense under a shared host).
- Show the resolved host and URL template in the `validate_config` `spec` (it currently shows `ingress: { path: / }`
  with no `host`, hiding the default).

**N3. Upgrades are invisible until the client reconnects (Medium).** Right after the upgrade, `list_skills`,
`get_skill`, `get_policy` and `validate_config` all returned the old behavior until the MCP connection was re-established.
Suggestions: send `notifications/tools/list_changed` (and prompts/resources where used) on deploy, and include a
server version in `whoami` or `list_skills` so an agent can tell it is talking to an old session.

**N4. The health check path must sit under the ingress prefix (Low, docs).** The skill says to use
`healthCheck.path: /api/healthz` for an `/api` service. Probes go straight to the pod, not through the ingress, so
`/healthz` would also work. Worth saying which is required and why, because the two statements read as contradictory.

**N5. A catalog dependency can be unusable, and only `check_placement` says so (High).** `get_service_catalog` offers
`redis`, and `validate_config` and `check_compliance` both accepted `dependencies: [{ name: redis, kind: redis }]` with no
finding. Only at the deploy step did `check_placement` fail with `no Redis image is allowed for "redis"; ask an org
admin to add one to the allowed images list [render_failed]`. The agent had already built the app around Redis,
written tests, set up CI and pushed images. Suggestions:
- `get_service_catalog` should mark each kind as available or unavailable for this org (and which tiers), with the reason.
- `validate_config` / `check_compliance` should raise an error for a dependency kind the org cannot run.
- No MCP tool can add an allowed image, so even an org admin's agent can only point to the portal; say where in the error.
- `render_failed` reads like a platform bug. A specific code such as `dependency_image_not_allowed` would be clearer.

**N6. Image verification never started (Medium).** After `register_image`, both evaluations stayed `status: pending`,
`attempts: 0`, `startedAt: null`, and `get_gate_status` answered `no_evidence`. The skill says to "wait a little and
ask again", but nothing distinguishes "queued behind other work" from "no verification worker is running". A queue
position, worker health or an expected wait in `get_image` would tell the agent whether to wait or escalate.

*Update:* after the user's fix, verification ran (evidence about 25 s after registration) and gave clear per-check results.

**N7. `quality.tests_failed` blocks dev, but the evidence format is undocumented (High).** Both images failed the dev
gate only on `quality.tests_failed: no evidence`. The company threshold is non-overridable and applies in every tier.
The `ship-a-release` skill lists test results as "Optionally, quality and reliability metrics (test results, coverage)
attested by CI, if the org's thresholds need them" and gives no predicate type, schema or example. An agent can't
produce evidence it can't find the format for. Suggestions:
- Document the attestation (predicate type URI, JSON shape, how to attach it: `cosign attest --type <...>`) in
  `ship-a-release`, with a GitHub Actions snippet.
- When `get_policy` shows a non-overridable quality threshold, the skill must not call the evidence "optional".
- The gate message could name the expected evidence: "no test-result attestation (predicate <uri>) found on the digest".
- Also note `check_placement` still returned `render_failed` for Redis after the allowlist update. If the allowed image
  must match a specific repository, the error should name it.

*Resolution from the maintainer (2026-12-08):* the metrics evidence is an in-toto attestation signed by the image's CI
identity, predicate type `https://github.com/23brewert/agentic-launchpad/attestations/metrics/v1`, shape
`{ "metrics": { "quality.tests_failed": 0, "quality.tests_total": 142 } }` (keys prefixed `quality.`, `reliability.` or
`security.`, numeric values), attached with `cosign attest --type <uri> --predicate metrics.json IMAGE@DIGEST`.
Catalog images (Redis) come from the Helm value `catalogImages`, not the portal's Images page, so the
`render_failed` error pointed at the wrong place. Docs for both, a corrected error, and portal management of catalog
images are planned for the next PR.

**N8. `quality.semver_tag` changed from warning to blocking in dev without notice (Medium).** The frontend image was
admitted to dev with `semver_tag` as a warning. Minutes later the backend image (same commit, same CI run) failed dev
on `quality.semver_tag` (min 2, non-overridable, set by company). `get_policy` had described it as "warns in dev/test,
blocks from stage". Either the policy changed in between or the tier mapping isn't applied the same way per image. In
both cases the consumer can't tell. Suggestions: show the effective severity per tier in `get_policy`, record policy
changes with a timestamp the gate result can reference, and keep an image's admission rules stable for one evaluation.
The verifier also appears to process one image at a time. The backend was queued behind the frontend, which makes
paired multi-service releases slower.

**N10. `register_image` now requires `repo:semver@digest`, but the tool description shows `repo@sha256:...` (Low).**
The schema example (`ghcr.io/example/orders@sha256:<64 hex>`) is now rejected with "image reference needs a version
tag". The error message is good because it shows the corrected form, but the tool description and the `ship-a-release` skill
should show the same form, and the error could suggest the tags actually found on the digest in the registry.

**N11. The trusted signing identity is invisible, and release-tag builds fail it (High).** Following the old advice
("release with a `vX.Y.Z` tag"), the `v0.1.0` images were signed by `ci.yml@refs/tags/v0.1.0` and failed
`security.signature_required`: "none of the expected identities matched". Neither `get_policy` nor the skill says
which identities are expected (apparently `ci.yml@refs/heads/main`). The `ship-a-release` CI template triggers on
`tags: ["v*"]`, so following it literally produces unverifiable images. Suggestions:
- Expose the trusted identities (issuer + subject regex) in `get_policy`.
- Either trust `refs/tags/v*` for the project's repository by default, or drop tag triggers from the template and
  say main-branch prerelease versions are the path.
- Make the gate message list the expected identities next to the one found.
The metrics attestation on those images was reported as "no evidence" rather than "untrusted signer". That's the
same root cause, but the message sends you looking at the wrong problem.

**N9. Placement resolved after the `catalogImages` Helm upgrade.** `check_placement` for dev now returns `fits` on
`stratum-rke2`, including the Redis dependency (1 GiB volume).

**What works well now:** `validate_config` warnings (`config.service_url`) caught `localhost`, a container port
(`http://backend:8080`) and an unknown service name, each with a precise fix; the host/path conflict error suggests
a concrete fix (`such as /api`); the new `config.exposed` rule catches an app with no ingress.

---

## High impact

### 1. Multi-component apps and routing are undocumented (Gap)
Nothing in the server instructions, skills, `get_policy` or `get_service_catalog` explains how to run more than one
service or how traffic reaches them. The agent first built a single-container app because nothing pointed toward a
frontend/backend split. To find out that routing exists, it had to probe `validate_config` with made-up keys:

- `public`, `routes`: rejected as unrecognized
- `ingress: { bogus: 1 }`: rejected, which showed that `ingress` exists
- `ingress: { path: / }` / `ingress: { path: /api }`: accepted

Questions the agent still could not answer, and had to design around:
- Is the ingress path prefix **stripped** before the request reaches the service? (The backend now accepts both
  `/api/polls` and `/polls` defensively.)
- Do all services in an app share **one hostname**? (The design assumes yes, so the frontend calls `/api` same-origin.)
  If not, which host does each get, and how does the frontend learn it?
- **Precedence** when paths overlap (`/` vs `/api`): longest prefix wins?
- What is the **public URL** of an environment, and can the agent read it before or after deploy?
- Are there `host`, `pathType`, TLS or auth options on `ingress`?
- How do services call each other **inside the cluster** (DNS name such as `backend:8080`)? Is east-west traffic
  allowed by default, or does it need an egress or network rule like outbound traffic does?
- Does the ingress support **long-lived connections** (SSE, WebSockets)? What are the idle and read timeouts, and is
  response buffering off? A live-polling app depends on this, and a buffering proxy silently breaks SSE.
- What does a service **without** `ingress` mean: internal only?

**Suggestion:** a `multi-service-app` skill (or a section in `launchpad-workflow`) with a worked frontend + API example,
plus a short "Routing" block in `get_policy.runtime` that answers the questions above.

### 2. `validate_config` doesn't say which keys are allowed (Observed)
Errors say `Unrecognized key: "build"` but never what *is* valid. Every schema question becomes a guessing loop.
**Suggestion:** include the allowed keys for that path in the error, and/or add a `get_config_schema` tool that
returns the JSON Schema for launchpad.yaml with field descriptions and examples.

### 3. No link from a service to its Dockerfile / build context (Gap)
There is no `build` (or similar) key, so nothing ties `services[].name` to `frontend/Dockerfile`. As a result:
- `check_compliance` cannot really check `config.port_matches` per service. It received two Dockerfiles and one
  launchpad.yaml with two services, and it is unclear how it paired them.
- CI and the person building images have to infer the mapping from comments.
**Suggestion:** an optional `services[].build: { context, dockerfile }` that compliance uses to pair files, and that a
CI template (see #6) can read.

### 4. Inconsistent `.dockerignore` finding (Observed)
With `frontend/.dockerignore` and `backend/.dockerignore` both missing `.git`, `check_compliance` warned **only** about
`frontend/.dockerignore`. It looks like the rule evaluates only the first `.dockerignore` it finds, or only one per
call. In a multi-service repo, each finding should be reported per file.

---

## Medium impact

### 5. Bootstrapping an empty install blocks a first demo (Observed)
On a fresh install, `list_org_units` and `list_cost_centers` are empty, so `create_project` cannot be called until an
admin designs part of the org chart and billing. For a first demo the user asked to "bypass" this.
**Suggestion:** a built-in personal sandbox team and cost center (for example `sandbox/<user>`), or a
`create_project` option that creates them, clearly marked as non-production.

### 6. Hand-off stops at "build, sign and push" with no template (Gap)
The gates check signature, provenance, SBOM and vulnerabilities, but the server gives no recipe for producing them.
Each agent will improvise a CI pipeline (cosign, buildx attestations, SBOM format), and the result may not pass the
gates. **Suggestion:** a `get_ci_template` tool (GitHub Actions / GitLab CI) rendered for the project: one job per
service, the registry, signing method (keyless OIDC or key), SBOM format and the status-check names Renovate's policy
requires (`ci`, `gates`, `imageScan`).

### 7. Registry and image naming are unspecified (Gap)
Nothing says which registries are allowed or how to name images, especially one per service in a multi-service app.
The agent picked `ghcr.io/<owner>/<repo>/<service>`. **Suggestion:** list allowed registries in `get_policy`, and
have `validate_config` or `check_compliance` flag an image repository the gates will reject.

### 8. `repoUrl` format (Gap, not tested)
`create_project.repoUrl` is `format: uri`. The user gave an SSH remote (`git@github.com:owner/repo.git`), which is not
a URI, so the agent converted it to HTTPS before calling. Accepting SSH remotes and normalizing them would avoid a
failed call or a guess.

### 9. Allowed base image entries are ambiguous (Observed)
`get_policy.baseImages[]` entries have empty `tags`, `digests`, `mirrors` and `tiers` arrays. It is unclear whether
empty means "any" or "none". `check_compliance` returned `allowedTiers: [dev, test, stage, prod]`, which resolved
it, but the policy itself should say so (for example omit the field, or use `"*"`). `dhi.io/*` wildcard semantics
(does it match nested paths?) are also not stated.

### 10. Image-specific runtime gotchas (Observed)
The official nginx image fails the runtime contract as-is: its entrypoint scripts rewrite `/etc/nginx/conf.d` (fails
on a read-only root filesystem), and it writes its pid and temp files under `/var`. The fix (custom nginx.conf with pid
and temp paths in `/tmp`, `USER 101`, run `nginx` directly) is not in `containerize-app`. Since nginx is on the
allowed list, a "Static front ends" note with this config would save every agent the same debugging.

---

## Small / polish

11. **Replica defaults live in the wrong tool.** `get_service_catalog.defaults.replicas` (stage 3, prod 3) describes
    services, not catalog dependencies. It belongs in `get_policy` or the config schema. It also disagrees with the
    `config.prod_replicas` rule ("at least 2") without explaining why the default is 3.
12. **Default resources are invisible until validation.** `validate_config` reveals `cpu: 250m, memory: 256Mi` and
    `tmpSize: 64Mi`, but no tool documents how to change them or what the limits and costs are.
13. **`check_compliance` payload size.** Every call resends `renovate.json` (about 2 KB) and all Dockerfiles. Accepting
    `repoUrl` + `ref` (or diffs) would make repeated checks cheaper, and it would also check the committed state
    instead of what the agent claims is in the repo.
14. **Renovate config as an escaped string.** `get_renovate_config.content` is JSON inside a JSON string. That works,
    but returning it as an object as well would make it easier to diff against a file already in the repo.
15. **Health checks are not verified.** `config.health_check` is a warning, but compliance cannot know whether the
    endpoint exists. Saying "not verified statically; checked at deploy" in the finding would set the right expectation.
16. **Positives worth keeping:** findings carry a concrete `fix`; `check_compliance` reports per-file base images and
    allowed tiers; `create_project` returns all environments with namespaces; server instructions clearly say when to
    stop and ask a person (budgets, approvals, secrets). These made the happy path smooth.
