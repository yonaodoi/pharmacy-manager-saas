# Pharmacy Manager

Local-first retail pharmacy management for 64-bit Windows, macOS, and Linux (Uganda defaults: UGX, East Africa Time, NDA numbers, Mobile Money),
with optional access from other devices on the same network or over Tailscale.

POS with first-expiry-first-out batches · purchases with batch/expiry capture · customers & credit · suppliers & payables ·
expenses · stocktake · double-entry accounting · 12 reports with PDF/Excel/Word/CSV export · staff roles and restrictions · audit trail · automatic backups.

## Start here

- **New installation:** carry `updates\CARRY_ME_ONLY_TO_INSTALL_ANOTHER_COMPUTER.zip` from the app folder. It is the only software file needed for an offline install and is capped at 230 MiB. Windows: extract to `C:\PharmacyManager` and run `INSTALL_PHARMACY.cmd`. macOS/Linux: extract and run `sh INSTALL_UNIX.sh`.
- **Updating:** use **Settings → Updates & install** inside the app (put the update zip in the `updates` folder, Check, Install update). Older installations: extract this ZIP to a *separate* folder and run `APPLY_REFRESH_TO_EXISTING_INSTALL.cmd` once.
- **Keep serving when the screen locks / start at boot (main computer, once):** `SETUP_AUTO_START.cmd` (also run by the installers).
- **Making the current update package:** `npm run make-update -- 2026.11.21-R74` (for Settings → Updates; runs audit, tests, typecheck and build, creates a max-compression ZIP, and excludes libraries and data).
- **Carry-along installer:** `updates\CARRY_ME_ONLY_TO_INSTALL_ANOTHER_COMPUTER.zip` is refreshed atomically after each successful in-app update or rollback on Windows x64. Wait until `CARRY_ME_INSTALLER_REFRESH.log` reports the verified ZIP and included version before copying it. Failed updates, business tests, or refresh builds leave the previous verified ZIP unchanged. The ZIP includes runtimes for Windows/macOS/Linux x64/ARM64, excludes pharmacy data and `.env`, and fails rather than exceeding 230 MiB compressed. Refreshing needs internet; installing the ZIP does not.
- **Automatic storage control:** when the app folder reaches 1.6 GB, startup and update cleanup remove unused operating-system runtime copies from the local app and newest valid rollback, while retaining the active runtime, rollback safety copies, and all pharmacy data. Older/incomplete rollback snapshots and previously installed update archives are also pruned. This cleanup does not stop updates. The live database is not compressed or deleted; if pharmacy data alone grows beyond the 2 GB folder target, the updater reports it and continues rather than risking business operations.
- **Staff guide:** `docs/USER_GUIDE.md`.
- **What changed and how it was tested:** `docs/CHANGELOG_AND_VERIFICATION.md`.

## Checks

```
npm ci            # install dependencies (needs internet once)
npm run typecheck # TypeScript
npm run lint      # ESLint
npm test          # static audit + business self-test on a temporary database
npm run build     # production build into dist/
npm start         # run the server (http://127.0.0.1:4174)
```

## Render deployment

The repository includes `render.yaml` for a free Render Node web service intended for demos only. It has no persistent disk.

1. Push this branch to GitHub.
2. In Render, select **New > Blueprint** and connect this repository.
3. Apply the `pharmacy-manager` blueprint. Render will run `npm ci && npm run build` and start `npm start`.
4. Do not enter real pharmacy or customer data in this demo deployment. Its `/tmp/pharmacy-data` directory is ephemeral, so the database, sessions, and backups can be lost when Render restarts or redeploys the service.

The server accepts Render's `PORT` environment variable automatically and serves both the API and production frontend from the same service. For a live deployment, use persistent storage and a paid Render plan, and verify your backup and recovery process before entering business data.

The separate `/platform` dashboard and PostgreSQL control-plane MVP are documented in [docs/ONLINE_SAAS_MVP.md](docs/ONLINE_SAAS_MVP.md). They manage tenant metadata only; they do not make the existing single-pharmacy business API tenant-safe. Do not use the free demo for real multi-pharmacy data.

The package builder runs the audit, typecheck, business self-test and production build in temporary space before creating the installer, so it does not replace the running app's production build. The destination computer needs no separately installed Node.js/npm and makes no application or runtime downloads. The installer does not include pharmacy records; move them separately using the documented backup procedure.

Dispensers can view purchase and stock costs by default, while sale-item costs, margins and profit reports remain restricted
to administrators with profit access. Only the main administrator can configure EFRIS/Glovo integrations or change EFRIS
settings and mappings. Thermal receipt width (58/80 mm), font size and margins are configurable in **Settings → Business**.

## Folder map

- `src/` - frontend React/TypeScript app. `src/components/` screens, `src/lib/` data client, auth, exports, imports.
- `src/lib/offline.ts` - till copy and offline sales queue; `scripts/keep-awake.mjs` - no-sleep helper and start-at-boot status.
- `backend/` - host API, security monitoring, data storage, permissions, sales/purchase/payment logic, and backups.
- `scripts/` - launchers, updates, installer and integration helpers. `scripts/central-server.mjs` remains a compatibility entry point for older shortcuts and update workflows.
- `scripts/selftest.mjs` - automated end-to-end business test.
- `public/` - icons, logo and the bundled Inter font (SIL Open Font License, see `public/fonts/LICENSE-Inter.txt`).
- `data/` (created on first run) - `pharmacy-manager.json` database, `pharmacy-manager.log` change log,
  `sessions.json`, and `backups/`. **Back up and move this whole folder together.**
- `updates/` - put update .zip files here; `update-backups/` - previous program versions for rollback.
- `docs/`, `TEST_DATA/` - guides and sample import files.

## Configuration (`.env`, optional)

```
PHARMACY_PORT=4174
PHARMACY_HOST=0.0.0.0
PHARMACY_TIMEZONE=Africa/Kampala
PHARMACY_BACKUP_KEEP=30        # daily backups to keep (made at 20:00, see Settings → Business)
# PHARMACY_KEEP_AWAKE=0         # do not stop Windows from sleeping while the server runs
PHARMACY_SESSION_DAYS=30       # sign-in lifetime when idle
# PHARMACY_DATA_DIR=D:\PharmacyData   # keep data outside the app folder
# DATABASE_URL=                     # optional PostgreSQL control-plane database (see docs/ONLINE_SAAS_MVP.md)
# PLATFORM_ADMIN_BOOTSTRAP_SECRET=  # one-time secret, 32+ random characters; never expose or commit
```

## Safety notes

- Keep LAN/Tailscale access private; never port-forward to the public internet.
- The EFRIS and Glovo credential integrations currently require Windows DPAPI and are unavailable on macOS/Linux.
- This software supports, but does not replace, professional pharmacist checks and NDA/PSU regulatory requirements.

## Security monitoring

- The central server keeps a local event queue in `data/security/security-events.jsonl`; events have unique IDs and a hash chain, and are visible to the main administrator in **Settings → Security & sign-out**.
- The SHA-256 integrity baseline is generated and stored locally. It is unsigned and is not a trusted release signature or protection against a local administrator.
- Remote incident delivery is not active until Nayotec provides an HTTPS endpoint and a per-installation bearer credential, configured in `.env`; failed deliveries remain queued and retry.
- The external endpoint must accept `security_event` JSON payloads and deliver incidents to the configured recipient. No Gmail password or signing key is embedded in the application.
- Optional daily heartbeat reporting uses that endpoint and is disabled unless `NAYOTEC_HEARTBEAT_ENABLED=1` is explicitly set.
- Core pharmacy operations remain local and do not require internet connectivity.
