# Online SaaS control-plane MVP

This work adds a separate **platform control plane**, not a multi-tenant Pharmacy Manager business application. It runs only when PostgreSQL and a one-time platform-admin bootstrap secret are configured. The existing pharmacy API and JSON-file storage continue to run as before; no pharmacy records are migrated, and business routes are not exposed through tenant accounts.

## What is implemented

- Separate platform-admin bootstrap, password sign-in, and 12-hour bearer sessions. Bootstrap creates only the first admin, requires a server-side secret of at least 32 characters, and is permanently disabled after that admin exists. Passwords use Node's scrypt; session and invitation tokens are stored as SHA-256 hashes.
- Platform admins can request a password reset email. Reset links are single-use, expire after 30 minutes, and reset requests return the same response whether or not an active admin email exists. Completing a reset revokes active admin sessions.
- PostgreSQL metadata for registering tenants, activating/suspending them, tracking descriptive plan/subscription values, recording owner invitations, and listing control activity. The plan dropdown offers Trial, Basic, Standard, Premium, and Enterprise; these labels are metadata only and do not enable billing.
- Owner invitations are single-use random tokens stored only as hashes and expire after seven days. The invitation email includes the activation link, the pharmacy ID, and the raw invite token for manual redemption under **Redeem invite**; the token is never returned to the dashboard. Owners choose a username while redeeming an invite; tenant sign-in uses the generated unique pharmacy ID, username, and password. After an invite token has been redeemed (or the owner has signed in) on a browser, the redeem section is hidden there and only sign-in is shown.
- Migration `006_platform_admin_password_resets.sql` creates the hashed-token store required by admin password recovery. The server applies this idempotent migration at startup when its table or indexes are missing. The `DATABASE_URL` role needs permission to create the table and indexes; if it does not, the server logs the failure and password recovery remains unavailable until an operator applies the migration with a database owner.
- Migration `005_tenant_login_identifiers.sql` backfills unique pharmacy IDs and usernames for existing records. Usernames are unique within each pharmacy.
- Fail-closed tenant context/transaction helpers and a record-store adapter that accepts only known Pharmacy Manager record types. Tenant identity must come from a server-resolved active membership; an untrusted tenant ID is only a membership selector, never authority.
- A follow-up migration prepares a tenant-scoped JSONB record envelope that preserves existing record IDs and payloads while workflows are ported. The signed-in owner workspace at `/tenant` reads this table through the tenant business API and can manage categories; every other pharmacy workflow stays read-only until it is migrated. There is no PostgreSQL end-to-end validation yet.
- Hosted update publishing is shown in `/platform` under **Update publishing**. The server reports the running release version, branch, and deployed commit. Platform-wide settings such as the Render deploy hook saved from the `/platform` Update publishing panel are stored as append-only setting events in `platform_activity`, so they need no new database table or migration; those events are hidden from the dashboard activity feed and never return their details to browsers. Platform admins can then request a fresh deployment of the latest code on the connected branch. The hook URL stays server-side and is never returned to the browser. This publishes code already on GitHub, not an uploaded package: new code must be committed and pushed to the connected branch first, and Render builds/deploys it (automatically on push, or via the Publish button). Hosted release versions include a short commit suffix so open browser tabs detect a new deployment and reload when it is safe. The separate update `.zip` installer in Admin Controls → Updates remains for local pharmacy main computers only.
- A separate dashboard at `/platform`. Its tenant lifecycle actions manage control-plane metadata only. Usage reporting is deliberately marked as untracked. No payment processing is integrated.
- Client orders (URS intake) in `/platform`: platform admins record what a client needs from Nayotec Solutions (contact, organization, product or service, quantity, priority, needed-by date and requirements) and move each order through new, in progress, completed or cancelled. Orders are stored as append-only events in `platform_activity`, so no new table or migration is required, and their details are hidden from the control activity feed.

## Local setup

1. Provision a PostgreSQL database and apply migrations `001` through `005` in order using a migration-capable database owner. The runtime role must not be a superuser or have `BYPASSRLS`; establish and verify production-specific grants before use. Migrations `006` and `007` are checked and applied by the server at startup when needed, so the runtime role must also be allowed to create their tables and indexes. For a restricted runtime role, apply `006` and `007` manually with a database owner.
2. Set `DATABASE_URL` to the PostgreSQL connection string.
3. Generate a high-entropy secret of at least 32 characters and set it as `PLATFORM_ADMIN_BOOTSTRAP_SECRET` in the server environment. Do not commit the value or put it in frontend build variables. Set it before first bootstrap; remove it from the environment after platform administrator setup.
4. Start the server and open `/platform`. Create the first platform administrator using the bootstrap secret and a unique password of at least 12 characters.
5. Configure normal admin sign-in and tenant metadata from the dashboard. Do not put real pharmacy data into this deployment.
6. To send owner invitations and admin password resets, configure `PUBLIC_APP_URL` plus Brevo credentials `BREVO_API_KEY` and `BREVO_FROM` in the server environment (preferred). In Brevo, open **Senders, Domains & Dedicated IPs → Senders → Add a sender**; if you do not own a domain, add the sender email address (for example `nayotecsolutions@gmail.com`), then open that inbox and enter Brevo's verification code. Set `BREVO_FROM` to the verified sender, e.g. `Nayotec Solutions <nayotecsolutions@gmail.com>`. Using your own domain as the sender also requires adding Brevo's DNS records at your DNS provider, so only do that if you own and control the domain. Create the API key under Brevo → **SMTP & API → API keys** and store it as a Render environment secret. Delivery uses Brevo's HTTPS transactional email API, so it works on Render Free services that block outbound SMTP. Resend remains supported as a fallback when only `RESEND_API_KEY` and `RESEND_FROM` are set (note: Resend's `onboarding@resend.dev` test sender only delivers to the Resend account owner's email address until a domain is verified there). If both providers are configured, Brevo is used. Email delivery fails closed with a clear configuration error until the required settings for the selected provider are present. Password-reset requests always return a generic response; mail delivery errors are recorded in the server log.
7. Optional hosted release publishing: in Render, open the service's **Settings → Deploy Hook**, create a deploy hook, and copy its URL. In `/platform` under **Update publishing**, either paste that URL into **Connect deploy hook** (stored in the existing control-plane activity table, no migration, environment change or redeploy needed) or add it as the secret environment variable `RENDER_DEPLOY_HOOK_URL` on the service. **Publish latest release** then triggers Render to deploy the latest commit on the connected branch. Keep the hook URL private: anyone holding it can trigger a deployment. This does not accept code or update `.zip` uploads; code changes still come from the git branch connected to Render.

## Legacy data migration

Before application-business migration is complete, do not use SaaS mode for real tenants. Once the tenant exists in PostgreSQL, validate a legacy JSON export without writing:

`node scripts/migrate-legacy-json-to-postgres.mjs --tenant-slug=<slug> --file=<absolute-or-relative-legacy-json-path> --dry-run`

Only after reviewing the counts and record validation should an authorized operator run:

`node scripts/migrate-legacy-json-to-postgres.mjs --tenant-slug=<slug> --file=<same-file> --apply`

The migration is tenant-specific, preserves existing record IDs and payloads, and does not overwrite conflicting records already in PostgreSQL. Back up PostgreSQL and the legacy JSON file before `--apply`. This migration copies data only; it does not migrate the legacy in-memory query/RPC behavior or owner staff accounts.

If PostgreSQL is not configured, `/api/platform/*` fails closed with HTTP 503. If the migration is absent, platform control requests fail instead of falling back to the local JSON database.

## Required before hosting multiple pharmacies

This repository's existing `backend/central-server.mjs` data engine, auth/session handling, offline synchronization, reports, integrations, backups and generic `/api/query`/`/api/rpc` routes still use a single global JSON store. The RLS proof table is not that business database. Do **not** make the current free Render demo a multi-pharmacy production service or create real tenants there.

Before any tenant can use pharmacy business workflows:

1. Port every business table and operation to PostgreSQL-backed tenant records, preserving tenant-aware uniqueness and referential integrity, tenant-scoped transactions, and enforced RLS. The record table is connected to the owner workspace for reads and category writes, but most workflows are not ported yet.
2. Integrate owner sessions into every business route. Resolve the active tenant from server-side membership and check its active status on every business read, write, export, backup, websocket/sync and background job. Never authorize from a browser-provided tenant ID.
3. Migrate or retain existing local pharmacy JSON data safely as a distinct, explicitly identified tenant; verify rollback, backup/restore and isolation with cross-tenant integration tests.
4. Remove or disable all legacy endpoints and offline paths that could bypass tenant context; add operational monitoring, retention, recovery, rate limiting, and deployment secrets.
5. Run end-to-end tests against a provisioned PostgreSQL service, then select and configure the paid hosting/storage plan and backup policy before production use.

## Online deployment behavior

`render.yaml` keeps the existing free demonstration service configuration and explicitly declares auto-deploy from the GitHub `main` branch. A future push/merge to `main` may cause Render to deploy automatically; this change itself does not push code, modify Render settings, or initiate a deployment. The free instance still uses ephemeral `/tmp/pharmacy-data` and is unsuitable for production.

Set `PHARMACY_SAAS_MODE=1` only when intentionally testing the SaaS deployment. Until full tenant-scoped workflow parity is implemented, this fail-closed mode blocks legacy pharmacy API and Glovo webhook routes and reports the service as not ready. Platform control, tenant-auth and tenant business endpoints remain available; tenant owner sessions can open the read-only owner workspace and manage categories, while other pharmacy workflows remain unavailable. The default local/demo mode is unchanged.
