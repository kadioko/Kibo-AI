# Kibo AI — AI Creative Studio

Mobile-first studio for generating images and videos with frontier AI models
through the Higgsfield API. Next.js App Router · TypeScript · Tailwind ·
Supabase (Auth, Postgres, Storage) · Vercel.

Repository-level documentation is available in the parent directory:
[architecture](../docs/ARCHITECTURE.md), [deployment](../docs/DEPLOYMENT.md),
[API reference](../docs/API.md), [contributing](../CONTRIBUTING.md), and
[security](../SECURITY.md).

## Quick start

```bash
cd kibo-ai
npm install
cp .env.example .env.local   # then fill in the values below
npm run dev                  # http://localhost:3000
```

**Requirements:** Node.js 20.9 or later, a Supabase project, and Higgsfield API
credentials. Do not commit `.env.local` or any API credentials.

## 1. Supabase setup

1. Create a project at supabase.com.
2. **SQL editor** → run in order:
   - `supabase/migrations/0001_kibo_init.sql` (tables, RLS, provider seed)
   - `supabase/migrations/0002_phase2.sql` (brand/template links, spending
     limits, public template seeds)
   - `supabase/migrations/0003_phase3.sql` (teams, invites, project sharing,
     personal credits ledger)
   - `supabase/migrations/0004_team_wallets.sql` (generation team snapshot,
     team wallet ledger)
   - `supabase/migrations/0005_hardening.sql` (template and team-project
     access control, idempotency constraints, migration-version repair)
   - `supabase/migrations/0006_app_admins.sql` (global administrators and
     append-only administrator audit log)
   - `supabase/migrations/0007_admin_service_role_grants.sql` (server-only
     privileges for the protected administrator tables)
   - `supabase/migrations/0008_runtime_table_privileges.sql` (minimum
     dashboard/admin read grants; RLS still enforces user access)
   - `supabase/migrations/0009_service_runtime_privileges.sql` (server-only
     privileges for generations, diagnostics, storage jobs, and billing)
   - `supabase/migrations/0010_model_favorites.sql` (per-user model
     favorites with row-level access control)
   - `supabase/migrations/0011_feature_runtime_privileges.sql` (complete
     browser and server privileges while retaining row-level access control)
   - `supabase/migrations/0012_billing_idempotency.sql` (prevents duplicate
     credit grants when Stripe retries a webhook)
   - `supabase/migrations/0013_reconcile_seedance_25_costs.sql` (corrects
     completed Seedance 2.5 usage recorded with the retired local rate)
3. **Storage** → create two buckets:
   - `kibo-inputs` — **PUBLIC** (reference uploads; unguessable UUID paths
     so the provider can fetch them).
   - `kibo-outputs` — **PRIVATE** (finished media; served via signed URLs).
4. **Authentication** → enable Email provider. Under URL Configuration, add
   your app URL and include `/auth/confirm` in the redirect allow-list
   (e.g. `http://localhost:3000/auth/confirm`, `https://<app>/auth/confirm`)
   so password-reset and email-confirmation links complete.

## 2. Environment

| Variable | Where | Purpose |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase → Settings → API | Client + server Supabase access |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase → Settings → API | Public anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Settings → API | Server jobs (storage copy). Never `NEXT_PUBLIC_` |
| `HF_CREDENTIALS` | open.higgsfield.ai | Official TypeScript SDK credentials as `KEY_ID:KEY_SECRET` (server-only; preferred) |
| `HIGGSFIELD_API_KEY_ID`, `HIGGSFIELD_API_KEY_SECRET` | open.higgsfield.ai | Legacy split credentials (server-only; supported when `HF_CREDENTIALS` is unset) |
| `HIGGSFIELD_API_BASE_URL` | — | Default `https://api.higgsfield.ai` |
| `HIGGSFIELD_WEBHOOK_SECRET` | — | Optional Bearer secret for the Higgsfield webhook |
| `FAL_KEY` | [fal.ai dashboard](https://fal.ai/dashboard/keys) | Server-only fal key scoped to `alibaba/happy-wan/*`. |
| `FAL_MUSE_KEY` | [fal.ai dashboard](https://fal.ai/dashboard/keys) | Optional server-only fal key scoped to `meta/muse-video-2/*`. |
| `MOCK_PROVIDER_ENABLED` | — | Set `true` for no-cost end-to-end testing |
| `WELCOME_CREDITS_USD` | — | Optional new-user credit grant; defaults to `5` |
| `ASSISTANT_API_URL`, `ASSISTANT_API_KEY`, `ASSISTANT_MODEL` | — | Optional OpenAI-compatible prompt assistant |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | — | Optional distributed rate limiter |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | — | Optional Stripe credit top-ups and verified webhook |
| `NEXT_PUBLIC_APP_URL` | — | Used for password-reset links |

Provider credentials never reach the browser: all calls go through
`src/lib/providers/*` from API routes.

## 3. Deploy (Vercel)

```bash
vercel --prod
```

Set the same env vars in Vercel → Project → Settings → Environment Variables.
Set `kibo-ai` as the Vercel project root directory, then add the deployed URL
to Supabase Authentication's Site URL and redirect allow-list.

## Generation flow

```
Create screen → POST /api/generations → validate (zod) → rate limit →
  personal/team credit check → provider.createGeneration() → insert
  `generations` row (queued)
  → client polls GET /api/generations/[id] every 4s
  → terminal? completed → download CDN file → kibo-outputs → usage log →
  idempotent personal/team wallet debit
```

### Video workflows

In **Create → Video**, choose a workflow:

- **Text prompt** starts a shot from a description.
- **Keyframes** animate an image or guide the ending with a second image.
- **Mixed references** use images, MP4 or MOV clips, and WAV or MP3 audio for
  models that support those inputs. Upload files or choose images and clips
  from **From library**. In the Library viewer, **Use in a video** opens a new
  draft with that file attached.
- **Continue clip** continues a source video from its last frame when supported.

Set duration, framing and resolution in the model settings. Wan 3.0 and
MAGI-2 also offer generated audio and an optional seed. Kibo accepts reference
videos up to 100 MB per file, subject to the Supabase bucket limit. Model-specific limits
also apply to the number of files and the combined reference duration.

Use **MiniMax H3 Lite** for budget drafts, including keyframes and image or
audio references. Its 480P rate is $0.025 per output second. Use **Wan 3.0**
for mixed references with video and clips up to 30 seconds. Its 480p rates are
$0.0375 per output second without a video input and $0.0747 with one.
[MiniMax H3 Lite reference API](https://open.higgsfield.ai/models/minimax/h3-lite/reference-to-video/api-reference)
· [Wan 3.0 reference API](https://open.higgsfield.ai/models/alibaba/wan-3.0/reference-to-video/api-reference)

**MAGI-2** produces 1080p at $0.08 per output second, with generated audio
included. Its text, image, and mixed-reference routes are integrated. Kibo
uses Higgsfield's numeric quote when available and the published $0.08/second
rate if the account's estimate route does not return a quote. The SDK then
checks access when Kibo submits the generation. [MAGI-2 text API](https://open.higgsfield.ai/models/sand/magi-2/text-to-video/api-reference)
· [image API](https://open.higgsfield.ai/models/sand/magi-2/image-to-video/api-reference)
· [reference API](https://open.higgsfield.ai/models/sand/magi-2/reference-to-video/api-reference)

MAGI-2 submissions use Higgsfield's official server-side TypeScript SDK. Kibo
submits with polling disabled so its job worker can keep status, cancellation,
and usage accounting in the same lifecycle as other generations. Existing
`HIGGSFIELD_API_KEY_ID` and `HIGGSFIELD_API_KEY_SECRET` deployments continue to
work; `HF_CREDENTIALS` is the preferred single-variable format for new setups.

**Happy Wan** is integrated through fal.ai’s official `alibaba/happy-wan`
text-to-video, image-to-video and reference-to-video endpoints. It accepts text,
a start/end image, or mixed reference images, videos and audio. Output durations are 2–45 seconds. Kibo defaults to 480p to keep
spend low; current fal list pricing is $0.05/s at 480p, $0.10/s at 720p and
$0.20/s at 1080p. Reference video seconds are billed at the selected resolution
in addition to the output duration, and are included in Kibo’s estimate. Image
and audio references have no additional reference-input charge. The current
fal account concurrency cap starts at two and can rise to 40 as credits are
purchased; additional jobs queue while slots are busy. This is not unlimited
parallel generation. Add `FAL_KEY` to the server environment to enable submits.
[Happy Wan text API](https://fal.ai/models/alibaba/happy-wan/text-to-video) ·
[image API](https://fal.ai/models/alibaba/happy-wan/image-to-video) ·
[reference API](https://fal.ai/models/alibaba/happy-wan/reference-to-video) ·
[fal concurrency FAQ](https://fal.ai/docs/documentation/model-apis/faq)

**Muse Video 2** is integrated through fal at 720p, with generated audio and
4–30 second clips. It supports text prompts, a starting image, up to 20 image
references, up to 5 video references and up to 5 audio references. Mixed-video
requests use fal's video-to-video endpoint. Continue clip uses the dedicated
continuation endpoint. Text, image and reference requests cost $0.08 per output
second; video editing and continuation add $0.08 per processed input-video
second. Kibo includes both input and output duration in its estimate. The
default is a 5-second clip ($0.40 for text/image/reference; continuation/edit
also includes the input-video charge). Configure a separate server-side
`FAL_MUSE_KEY` scoped to `meta/muse-video-2/*`; fal locks model restrictions
after key creation, so the existing Happy Wan key cannot be widened in place.
[Text API](https://fal.ai/models/meta/muse-video-2/text-to-video/api) ·
[image API](https://fal.ai/models/meta/muse-video-2/image-to-video/api) ·
[reference API](https://fal.ai/models/meta/muse-video-2/reference-to-video/api) ·
[video edit API](https://fal.ai/models/meta/muse-video-2/video-to-video/api) ·
[continue API](https://fal.ai/models/meta/muse-video-2/continue-video/api)

### Cost tracking

Create estimates use the selected model, resolution, duration, input mode, and
output count. Kibo uses a numeric quote from Higgsfield when available and the
documented rate in `src/lib/models/registry.ts` for formula responses. Kibo
checks the price again at submission and asks you to review if it increased.
The quote is saved in `estimated_cost`. Successful
completion stores that same quote in the legacy `actual_cost` field, usage
reporting, and the applicable Kibo credit ledger; failed or cancelled requests
show **Not charged**. Higgsfield completion status does not include the actual
invoice charge, so completed costs shown in Kibo are saved estimates, not
provider-invoiced amounts. The Usage page only includes successful generations
submitted through Kibo; jobs submitted through Higgsfield or another client are
excluded. Compare the same jobs and date range against Higgsfield billing.

## Project layout

```
src/
  app/
    (app)/          dashboard, create, library, projects, models,
                    usage, templates, brands, teams, settings
    api/            generation, workspace, assistant, billing, team, health,
                    and webhook routes
    login/          sign in / sign up / password reset
  components/       app-shell, generation-card
  lib/
    providers/      GenerationProvider interface + Higgsfield, fal and mock providers
    models/         schema-driven model catalog (source of UI truth)
    generations/    validation (zod) + service (DB + provider + storage)
    billing/        personal and team credit ledgers + Stripe integration
    assistant/      rule-based and OpenAI-compatible prompt improvement
    supabase/       browser / server / service clients
  proxy.ts          session refresh + auth redirects
supabase/migrations/  Postgres schema + RLS
```

## Administrator operations

Global administrators are recorded in `app_admins`, which is separate from
team owner/admin roles. The `/admin` console is server-enforced, lists recent
queue activity, and can grant support credits through an audit-logged API.
Administrators are complimentary at Kibo's ledger layer, but provider usage
continues to be tracked and generation rate limits remain enabled to protect
the service. Grant this role only through a server-side Supabase Admin API or
a controlled migration; never expose a service-role key to the browser.

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Dev server |
| `npm run build` | Production build (typechecks) |
| `npm start` | Serve production build |
| `npm run lint` | ESLint |
| `npm test` | Vitest suite |

## Roadmap

- **Phase 1 ✓** — auth, dashboard, Higgsfield integration, model registry,
  image+video generation, live status, library, secure storage, cost estimates,
  projects CRUD, regenerate, multi-output viewer.
- **Phase 2 ✓** — brand profiles (+ prompt injection on Create), prompt
  templates (9 seeds + custom, wired into Create), monthly spending limits
  (enforced pre-submit, managed in Settings, budget bar in Usage), spend by
  project.
- **Phase 3 ✓** — prompt assistant (rule-based built in, LLM via
  `ASSISTANT_*` env), team accounts (teams, email invites, shared projects,
  pooled team wallets with personal→team funding), credits/billing (prepaid
  ledger, $5 welcome grant, 402 enforcement, Stripe Checkout + webhook stub),
  second provider (free `mock` provider behind `MOCK_PROVIDER_ENABLED`,
  proving the abstraction), Higgsfield webhook receiver, Upstash Redis rate
  limiting (in-memory fallback), `/api/health` diagnostics panel in Settings,
  38-test vitest suite (`npm test`).

## Verify without spending (mock end-to-end)

1. Set `MOCK_PROVIDER_ENABLED=true` in `.env.local` (no Higgsfield key needed).
2. `npm run dev` → sign up → Create → pick **Mock Image** → Generate.
3. Watch it complete in ~8s, land in Library, and log $0.00 usage.
   This exercises submit → poll → storage copy → ledger → signed URLs.
4. Open Settings → Diagnostics for the live setup checklist.

## Troubleshooting

| Symptom | Check |
|---|---|
| Login redirects repeatedly | Confirm the Supabase URL and anonymous key, and add the local/deployed URL to the Supabase Auth redirect allow-list. |
| Upload fails | Confirm `kibo-inputs` exists and is public. Check the file type and size shown for the input. |
| MAGI-2 is unavailable | Check model access on the configured Higgsfield API account. Wan 3.0 supports video references while access is pending. |
| Generation submit fails | Confirm both Higgsfield credentials are present on the server and that the model endpoint is available to the Higgsfield account. |
| Credit balance blocks a generation | Fund personal credits through Stripe when configured, or use the mock provider for no-cost verification. Team-project generations require a current team membership and a funded team wallet. |
| Generation never completes | The current app refreshes provider status while the client polls. Return to the Library or generation screen and inspect the stored provider error. |
| Output does not display | Confirm `kibo-outputs` exists and is private; the app creates a fresh signed URL when it serializes a generation. |
| A production check fails | Open Settings → Diagnostics. It reports migration, bucket, Happy Wan and Muse credentials, assistant, and rate-limiter configuration without exposing secrets. |
