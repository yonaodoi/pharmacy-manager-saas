# Pharmacy Manager - Change Notes and Verification

## Release 2027.01.01-R002 - simplify downloadable backup formats

- **Backup export and restore:** removed Excel workbooks from the downloadable backup and restore options after the workbook export encountered a character-limit issue. Complete CSV ZIP bundles and JSON backups remain available; automatic backups and their restore flow are unchanged.
- **Validation:** CSV ZIP and JSON round-trip tests confirm complete records are retained; Excel files and incomplete CSV bundles are rejected.

## Release 2026.12.26-R98.11.37 - product import aligned with catalog fields

- **Product workbook:** replaced sample rows with a blank, dropdown-enabled template covering the supported catalog fields, including stock/selling/purchase units and conversions, identifiers, prices, stock limits, product controls, and owner-only EFRIS mapping. Current categories and suppliers populate the selection lists.
- **Import behavior:** mapped those columns to product records, made prices optional where the product form permits, validated units, conversions, statuses, supplier matches and permissions, and surfaced row-level errors. Existing products are skipped rather than changed; the import does not add stock or record a purchase.
- **Verification:** business self-test **989 passed, 0 failed**; system audit **0 failures, 1 warning**; typecheck, changed-file ESLint, production build, and production purchase UI regression suite passed.

## Release 2026.12.26-R98.11.36 - clearer purchase units and product settings

- **Purchase fields:** removed minimum stock from manual receipt lines, purchase-row correction, and the purchase-items template. Minimum/maximum stock remain product settings on Products & Stock and the New Products sheet. Legacy purchase-row minimum-stock values are ignored with a visible notice and cannot overwrite existing product settings.
- **Unit-specific pricing:** supplier cost is labelled per received unit; selling price names the configured selling unit in UGX and remains permission-gated. Correction fields are grouped by product/quantity, batch dates, and supplier cost/product price.
- **Verification:** business self-test **985 passed, 0 failed**; production purchase UI suite passed. TypeScript check and production build passed; ESLint reported 0 errors and 6 pre-existing warnings in untouched AppShell/NetProfit files. Update and carry installer integrity are verified during packaging.

## Release 2026.12.26-R98.11.35 - purchase product linking and staff account removal

- **Purchase import:** unmatched supplier rows can now create a catalog product directly from the correction flow. Imported name and recognized purchase unit are suggested; staff must enter the pack conversion, and adding the catalog record does not post stock before receipt.
- **Staff access:** Status now says whether clicking will activate or deactivate an unlocked account. Delete account removes the sign-in credentials and hides the account from Staff & access while retaining its inactive profile for audit attribution and preserving business history. Main Administrator and last-active-administrator protections remain enforced.
- **Keyboard navigation:** arrow keys move focus between nearby controls across the sidebar, top bar, and active screen, including sidebar/work-area transitions. Enter activates focused controls; text entry, native dropdowns, tabs, choice groups and menus retain their native or existing keyboard behavior.
- **Verification:** business self-test **984 passed, 0 failed**; production UI tests passed for purchase matching/product creation, account-status changes/deletion, and keyboard navigation; TypeScript check, changed-file ESLint, and production build passed.

## Release 2026.12.26-R98.11.34 - restore product add and import actions

- **Product catalog actions:** restored permission-gated **Add product** and **Import products** buttons in Products & Stock. Both create catalog records only; the page now explains that inventory must be added through Purchases or Stocktake.
- **Verification:** business self-test **982 passed, 0 failed**; TypeScript check, changed-file ESLint, and production build passed. Production UI confirmed both dialogs open; the broader run then stopped at its existing stale administrator-help assertion.

## Release 2026.12.26-R98.11.33 - purchase quantity and pack-unit choices

- **Unit dropdowns:** the purchase workbook provides cell dropdowns for the supplier's received-in unit and new products' smallest-stock, selling, and purchase-pack units. Fixed choices use the same unit list as product setup.
- **Safe quantity correction:** when a purchase row has no catalog match, staff can match the product before selecting its configured purchase, selling, or smallest-stock unit. The dialog shows the saved conversion; entered quantity stays in the selected unit and converts using the existing product settings.
- **Verification:** business self-test **982 passed, 0 failed**; TypeScript check, changed-file ESLint, and production build passed. The purchase UI test passed the new product-match/unit-conversion scenario, then stopped at its existing stale administrator-help assertion.

## Release 2026.12.26-R98.11.32 - flexible document imports

- **Stocktake documents:** scan varying Excel headers and read Word `.docx` tables and text-based PDF tables. Only an explicitly labelled physical-count quantity is applied to existing stock; supplier receipt quantities remain in Bulk Purchases.
- **Bulk purchase documents:** map supplier receipt Excel headers, read Word `.docx` tables, and recognize wholesale PDF receipts while keeping unit prices separate from line totals and preserving batch and expiry details.
- **Optional fields:** retain minimum and maximum stock values supplied in the upload. Blank optional fields require an explicit skip confirmation; missing required values and other row validation errors still block application.
- **Verification:** business self-test **982 passed, 0 failed**; TypeScript check, focused lint, and production build passed. Production UI checks for stocktake template upload and optional/required-field behavior passed; the wider UI run stopped later at its existing stale administrator-help assertion.

## Release 2026.12.26-R98.11.31 - supplied stocktake template

- **Adopted workbook layout:** the stocktake download now starts from the supplied `new-and-existing-blank.xlsx` template, keeping its Stocktake, Lists, and Help tabs. Existing and new product/batch rows share the Stocktake table; existing rows retain hidden product, batch, revision, and expected-quantity identities.
- **Selectable vertical lists:** dropdowns are applied to the template's actual row-type, category, item, dosage, supplier, status, reorder-unit, and Yes/No columns. Options remain vertical on the included Lists tab; current system categories and suppliers are reflected in the download.
- **Upload-time stock levels:** when a new product is missing minimum or maximum stock, review prompts for both levels before applying. **Skip for now** imports the product and counted quantity with missing levels saved as 0; existing product details remain identification-only.
- **Import compatibility:** existing R98.11.29/.30 combined-sheet and older separate-sheet workbooks remain supported. New product names with a parenthesized brand are split into product name and brand fields.
- **Verification:** business self-test **975 passed, 0 failed**; TypeScript check, focused lint, and production build passed. The production UI test confirmed the supplied-template download, min/max setup, and skip flow. The wider UI suite then stopped at its existing stale administrator-help assertion, after the stocktake checks passed.

## Release 2026.12.26-R98.11.30 - clearer vertical stocktake dropdowns

- **Top-to-bottom worksheet:** shortened the instructions and grouped the new-product columns. The sheet now reads instructions, existing-product counts, new-product entry, then dropdown choices.
- **Visible in-cell choices:** every field marked **[DROPDOWN]** has an enabled Excel dropdown arrow across the entry rows. Choice lists are stacked vertically, one option per row in column A at the bottom of the same worksheet. Category and Dosage form lists have blank rows for shared additions; one-row custom entries remain supported.
- **Import safety:** the parser recognizes the revised workbook while retaining compatibility with the earlier combined-sheet format. Existing batch counts, new-product rows, exact-count reconciliation, row validation and duplicate-import protection remain intact.
- **Verification:** business tests **975 passed, 0 failed**; TypeScript, focused lint, and production build passed. The production UI confirmed the single workbook download. The broader UI suite then stopped at its existing stale administrator help-text assertion, after passing the stocktake interaction. Release archive integrity and size are checked during packaging.

## Release 2026.12.26-R98.11.29 - one-sheet stocktake workbook

- **One download, one worksheet:** existing-product physical counts, new-product details and opening quantities, and the editable dropdown-choice block are together on the same visible worksheet. The hidden system sheet remains for stable product/batch identity and duplicate-import protection.
- **Safer upload behavior:** the importer infers new-products-only uploads when all existing count cells are blank; otherwise it requires every existing batch count. Existing details are identification-only, and uploaded counts reconcile to exact quantities. Preview and row validation remain before application.
- **Responsive stocktake header:** actions now sit below the stocktake title so the reference and date remain readable on narrow screens.
- **Verification:** business self-test **975 passed, 0 failed**; TypeScript check, focused lint, and production build passed. The production UI test confirmed the single combined-sheet download and success notice; the broader UI suite then stopped at its existing stale administrator help-text assertion, after passing the stocktake interaction. Update ZIP and installer integrity/size results are verified during packaging.

## Release 2026.12.26-R98.11.28 - clearer workbook dropdowns and combined product names

- **Visible dropdowns:** purchase and stocktake Excel templates label selection fields, provide validated Excel dropdowns, and include a visible **Dropdown options** sheet. Users can edit or add Category and Dosage form choices for all rows, or enter a one-row custom value for either field. System-controlled values remain restricted to accepted options; supplier names must already exist.
- **Combined naming:** product name and brand are one workbook field, with the brand entered in parentheses, matching the product form. Purchase matching recognizes this combined display name while keeping generic name and strength separate.
- **Import compatibility:** workbook dropdown metadata is ignored by upload parsing; existing stocktake system identifiers remain hidden and validated against the downloaded workbook. New categories and one-row custom category/dosage values follow the same validation and preview paths as other workbook entries.
- **Stocktake download choices:** users can choose **Existing products** for exact physical counts or **New products** for product details and opening counted quantities. New-products-only uploads add inventory with ledger history, leave existing quantities and count rows untouched, and keep the stocktake open; repeated uploads of the same workbook are rejected.

## Release 2026.12.26-R98.11.27 - purchase and stocktake workbook onboarding

- **Receive new products through Purchases:** the purchase Excel workbook now has a clear **New Products** sheet aligned with the product-entry fields. Staff can enter a new product once, link its purchase batches by product code/barcode or exact name and strength, review validation, and create the product only when the complete supplier delivery is received. Existing catalog products continue to match without duplication.
- **Permissions and transaction safety:** product creation requires product-management permission; price, tracking, sale-unit restriction, and EFRIS fields retain their existing permission boundaries. Product/category creation, stock receipt, accounting, import-draft completion and audit history commit together or roll back together. Received drafts cannot be applied twice.
- **Stocktake workbook:** staff can download a human-readable count sheet, enter exact physical quantities, add missing products with their identifying and product-form details, preview all rows, and apply counts. Existing products reconcile to counted quantities; new products and their initial counted stock are recorded as part of the stocktake.
- **Simplified product onboarding:** removed the Products & Stock **Import** and **Add product** entry buttons. The empty state directs staff to add new products through a supplier purchase or stocktake; existing product editing and stock management remain available.
- **Documentation:** updated the user guide with both onboarding routes and the distinction between purchase receipts and exact-count stocktake adjustments.
- **Verification:** final audit, business/UI tests, typecheck, lint, production build, update archive integrity, embedded update digest, and carry-package size are recorded after packaging.

## Release 2026.12.22-R98.11.26 - retire security monitoring

- **Feature retirement:** removed Security monitoring, its incident event hooks, queue delivery, integrity scans, heartbeats, APIs, settings and UI. Authentication, account lockout, permissions and audit history remain active.
- **Data migration:** on startup, the update permanently deletes the monitoring-only `data/security` directory (including the 75 queued incidents and integrity baseline) and removes the retired setting from Retail/Wholesale settings. Other application data, backups, audit records, sessions and business records are preserved.
- **Settings organization:** Automatic sign-out is collapsible and reopens without changing the saved editable timeout. Staff & access has independent **Manage existing user accounts** and default-collapsed **Add new staff** sections. Backups has collapsible Automatic backup, Download backups, Restore from a backup file, and Automatic backup history sections; device connection remains under Network.
- **Verification:** migration tests cover queue/baseline removal and preserving business, audit, session and non-settings database records; API tests verify removed monitoring routes and prevent configuration resurrection. Staff creation and sign-out timeout persistence remain covered by the business/UI checks.

## Release 2026.12.22-R98.11.18 - per-line buying price and unit conversion

- **Current sale disclosure:** Main Admin and staff granted **View buying costs at POS** can expand a read-only Buying price section on each sale line. It uses that line's selected batch cost, falling back to product buying price only when the batch has no recorded cost.
- **Unit conversion:** the selector converts the per-base-unit cost into the configured purchase pack, selling unit, or smallest unit. It changes no sale price, quantity, or total.
- **Server-side access:** a narrow authenticated read RPC returns only the selected product/batch cost to authorized users; general batch queries continue to redact purchase costs from POS-only staff.
- **Verification:** production UI/API tests check batch-cost precedence over product cost, product-cost fallback, denied API/UI access, general batch-query redaction, pack/selling/smallest-unit conversions, unchanged line totals, and checkout.

## Release 2026.12.22-R98.11.17 - show recorded batch cost when product cost is unset

- **POS buying-cost fallback:** when a product has no product-level buying price, POS now displays the most recently received, active, in-stock, non-expired batch's recorded cost per base unit. A set product buying price remains preferred.
- **Access remains scoped:** only users already authorized for POS/product costs receive the fallback in the product response. Staff with only the POS cost permission still cannot read batch purchase costs from batch queries; unauthorized users receive neither product cost nor fallback.
- **Verification:** production UI/API tests cover Main Admin and authorized-staff card display from a real batch-cost fixture with a null product cost, unauthorized API/UI redaction, batch-cost query redaction, and existing checkout behavior.

## Release 2026.12.19-R98.11.15 - POS buying-cost visibility permission

- **Per-staff POS cost visibility:** added a dedicated, default-blocked **View buying costs at POS** restriction. Administrators can grant or revoke it in **Admin Controls → Staff & access → Restrictions** for each Retail/Wholesale side.
- **Scoped display and server filtering:** authorized staff see the product buying cost per base unit in POS product-selection cards only. The new permission does not grant batch, purchase-item, or profit-cost visibility; users without the existing broader cost permission or the new POS permission receive no product purchase price from the server.
- **Pharmacy name in app title:** verified the title uses the configured Pharmacy / facility name from business settings instead of a hardcoded label.
- **Preserved behavior:** selling prices, cart and payment flow, other permissions, and existing broader cost controls remain unchanged.
- **Verification:** production UI/API coverage verifies default denial, admin grant/revoke, product price redaction and unit costs, no batch-cost expansion, POS-only display, checkout, and configured pharmacy title. Final self-test, audit, typecheck, lint, build and package verification are recorded with the release artifacts.

## Release 2026.12.19-R98.11.14 - remove POS Take payment F4 shortcut

- **POS shortcut:** removed F4 payment handling from product search and removed its help entry. The Take payment button remains available; other keyboard shortcuts are unchanged.
- **Regression coverage:** the production UI test seeds available stock, confirms F4 does not open payment, confirms the button does, and checks that the shortcut reference contains no F4 entry.
- **Verification:** production UI/API suite passed; business self-test: **949 passed, 0 failed**; TypeScript check and production build passed. ESLint completed with 0 errors and 6 existing warnings.

## Release 2026.12.19-R98.11.13 - support browser startup over plain HTTP LAN

- **UUID compatibility:** tab, auth-sharing request, and client-device identifiers no longer call `crypto.randomUUID()` during module initialization. The app creates RFC 4122 version-4 identifiers using `crypto.getRandomValues()` (available on ordinary HTTP origins); a uniqueness fallback is used only if that API is absent.
- **LAN regression:** production UI coverage disables `crypto.randomUUID()` before the app loads, verifies the app mounts without page errors, and confirms the first API request carries valid device and tab UUIDs.
- **Verification:** final UI/API, business self-test, typecheck, audit, build, and matching update/carry integrity and size checks are recorded with the release.

## Release 2026.12.19-R98.11.12 - protect Main Admin account actions

- **Per-row access:** non-Main-Admin viewers see no edit, password, or deactivate action on the Main Admin row. The signed-in administrator keeps their own pencil and key actions, and other non-main-admin accounts retain their existing actions.
- **Backend enforcement:** non-Main-Admins are denied direct Main Admin account edits and password resets; Main Admin deactivation remains denied. Self-edit continues to require the current password for credential changes, while self password change uses its existing current-password flow.
- **Verification:** production UI/API and business self-tests verify Main Admin action invisibility, denied direct attempts without changing owner credentials, self-row edit/password actions, and unchanged actions for another administrator. Final counts and package hashes are recorded with the release.

## Release 2026.12.19-R98.11.11 - administrator account authority

- **Account editing:** every Admin can edit another account's username, name, email, and password, including the Main Admin. Self-edits remain available with current-password verification for login credential changes. Password updates retain confirmation and existing password hashing.
- **Account deactivation safeguards:** Admins can deactivate accounts other than the Main Admin. The Main Admin cannot be deactivated through the UI or API, and the final active administrator cannot be deactivated. Deactivation retains account history, is audited, and invalidates the target's sessions.
- **Preserved boundaries:** staff creation, role/access permissions, global settings, and other system controls keep their existing authorization rules. Account edits validate username/email uniqueness and audit changed fields without recording secrets.
- **Verification:** the business self-test passes **953 checks, 0 failures**; production UI/API tests cover cross-account credential edits and Main Admin protection. TypeScript, focused lint, production build, and release package checks are recorded with the artifacts.

## Release 2026.12.19-R98.11.10 - combine administrator account edit actions

- **One edit control:** the main administrator now sees one pencil for each other administrator. Its dialog combines full name, sign-in username, email, and optional confirmed password; the separate key/reset and deactivate controls remain visible.
- **Preserved permissions and audit:** the existing server-side owner guard, username/email uniqueness checks, password hashing/confirmation, active state, restrictions, and sessions remain intact. Username edits now go through the same protected administrator RPC and are recorded in the existing audit event.
- **Verification:** production UI/API coverage confirms a single edit button, absence of the duplicate pencil, continued presence of reset/deactivate actions, and a successful username/name/email/password edit with sign-in under the new username. Full business self-test: **941 passed, 0 failed**; TypeScript check, focused lint, and production build passed.

## Release 2026.12.19-R98.11.9 - administrator account self-service and owner-managed edits

- **Self-service:** administrators, including the main administrator, can edit their own display name and email and optionally change their password from the account menu. Email or password changes require the current password; password changes require matching confirmation. Username, role, access restrictions, active state, and other settings are not changed by this flow.
- **Cross-administrator editing:** the main administrator can edit another non-main administrator’s name, email, and optionally password in Staff & access. The main administrator identity cannot be targeted, and ordinary administrators cannot edit other administrator accounts. Existing username editing and staff-management controls remain separate and unchanged.
- **Credential safety:** every account email is normalized and checked for uniqueness across login accounts. Passwords continue to use per-change random salts and the existing password hash function. Account edits preserve active state, permissions, audit history, and existing sessions; audit entries record actor, target, and which fields changed without recording password values. Existing password-change/reset actions now enforce matching confirmation at the API boundary as well as in the UI.
- **Verification:** Windows business self-test: **939 passed, 0 failed**. Production browser/API suite passed, including self and main-admin cross-account editing with status/session preservation. Tests cover administrator self/cross edits, non-admin and non-owner denial, main-administrator protection, duplicate/invalid email, wrong current password, password confirmation/length, hashing via sign-in, audit attribution without password values, and session/active/permission preservation. TypeScript check and production build passed.

## Release 2026.12.16-R98.11.8 - recover network reads after a server restart

- **Transient recovery:** read-only API `GET` requests retry twice after fetch transport failures or HTTP 502/503/504 responses, with short bounded delays. Requests that create or change data are never retried, avoiding duplicate business actions after an ambiguous response.
- **Stale-tab diagnosis:** Device Access now explains that the server's `device_id_required` response means the browser tab is outdated and should be reloaded, rather than reporting the server as unreachable. Request device and tab identities are prepared before the first API call.
- **Retained Tailscale guidance:** status remains observational; the official Tailscale client owns device sign-in/account changes, with the official Machines page link retained for web account administration.
- **Verification:** Windows business self-test **910 passed, 0 failed**; the production Playwright UI/API suite passed, including transient 503 recovery, an aborted fetch followed by successful GET retry, header presence on the first request, stale-device 400 guidance, and no retry of that response. TypeScript, focused ESLint, and production build passed. The release builder reruns audit, typecheck, self-test and production build and verifies the update archive and embedded installer contents.

## Release 2026.12.16-R98.11.6 - official Tailscale client ownership

- **Root cause:** the Pharmacy Manager server may run as `SYSTEM` in Windows Session 0 while Tailscale's interactive profile belongs to the signed-in desktop user. Tailscale correctly rejects profile mutations from the different Windows SID with “the target profile does not belong to the user.”
- **Official-client model:** Pharmacy Manager no longer offers or exposes Tailscale sign-in, sign-out, account switching, connect/disconnect, or Serve-configuration mutations. These actions must be performed in the official Tailscale client/CLI in the signed-in desktop session. The app retains read-only status, peer information, reachability tests, and existing Serve-state detection.
- **Clear guidance and access safety:** state-specific instructions distinguish absent installation, missing CLI, access denied, inconclusive detection, stopped service, sign-in and approval states. The app explains the Windows profile-ownership refusal and warns that account changes from a Tailscale-connected browser can disconnect that session. Loopback-only diagnostics continue to use the socket peer and reject forwarded identity headers; no SYSTEM identity spoofing or elevated fallback is used.
- **Official account link:** the panel links directly to Tailscale's official Machines account page (`https://login.tailscale.com/admin/machines`). It explicitly clarifies this is web sign-in/admin only; sign-in or switching for the Windows device must still be completed in the interactive Tailscale desktop client.
- **Verification:** Windows business self-test **910 passed, 0 failed**; production Playwright UI/API suite passed, including disabled mutation endpoints, local diagnostics, forwarded-header spoofing rejection, official-client guidance and remote-disconnection warning. TypeScript, repository lint (0 errors; 6 existing warnings), production build and static audit (0 failures; 1 target-computer workflow warning) passed. The real Tailscale account was not switched or signed out. The package build repeats audit, typecheck, self-test and production build and verifies matching update/carry contents and limits.

## Release 2026.12.16-R98.11.5 - Tailscale local controls and offline hotspot guidance

- **Local control authorization:** the backend now exposes the Tailscale sign-out capability to authenticated requests verified as direct loopback requests from the host, matching the existing local sign-in and account-switch exception. Remote clients still need the network-management permission; forwarded requests cannot claim the local exception.
- **Visible local settings:** administrators opening Pharmacy Manager on the main computer can reach the Tailscale panel even when their delegated role lacks the remote network permission. Shared network links and device management remain permission-gated.
- **Offline hotspot access:** the Network & VPN guidance now covers using a hotspot hosted by another phone/computer, joining both the pharmacy server and client devices to the same network, and troubleshooting guest/client isolation and the Windows LocalSubnet firewall rule. Internet is not required for local access; the server already binds to all interfaces and advertises available private LAN addresses.
- **Safety:** app status checks are read-only. Account logout or switching still requires explicit confirmation and may interrupt remote access. No real tailnet logout, reauthentication, service change, or device configuration was performed for this release. If Windows reports access denied, use the Tailscale tray app on the host; whether elevation is needed depends on Windows/Tailscale policy and the exact error.
- **Offline hotspot access:** the Network & VPN guidance covers using a hotspot hosted by another phone/computer or a standalone router/access point without internet. It states both server and clients must join the same network and calls out hotspot client/AP isolation and the Windows LocalSubnet firewall rule. If Windows itself refuses to create Mobile Hotspot without a usable upstream adapter, the app cannot bypass that OS requirement; use a separate hotspot host or offline access point.
- **Local network behavior:** the central server already binds to all interfaces, and Wi-Fi, Ethernet, and supported hotspot private IPv4 addresses are advertised independent of internet availability. No live Windows network settings or firewall rules were changed.
- **Verification:** business self-test **906 passed, 0 failed**; production Playwright suite passed, including a real request to the temporary API through a non-loopback local interface and mocked Tailscale switch/logout failure paths. TypeScript, focused ESLint, and system audit passed. Real Tailscale logout/account change was not executed, to avoid interrupting the host's network access. Final package checks are recorded with the delivered artifacts.

## Release 2026.12.13-R98.11.3 - application session closeout and update archive safety

- **Browser-scoped application sign-in:** app credentials are kept in per-tab `sessionStorage` (with a tab-memory fallback when browser storage is unavailable), not persistent `localStorage`. Additional open tabs obtain the active session through `BroadcastChannel`; signing out clears other open app tabs. This changes only Pharmacy Manager authentication and does not sign out Tailscale or alter device settings.
- **Last-tab closeout:** each tab has its own server-validated lease. A best-effort `pagehide` beacon closes that lease; the server keeps other open tabs signed in, allows a brief reload grace, and revokes a session after its last tab closes. Stale leases expire after five minutes if a close notification cannot be delivered.
- **Browser lifecycle limits:** browsers do not guarantee that close/unload handlers run or that a beacon reaches the server, and session-restore behavior varies. If close notification is lost, the server lease expiry is the fallback; therefore immediate sign-out cannot be guaranteed after a browser crash or forced termination.
- **Update archive separation:** update discovery/install rejects carry-me installers by name and package markers, including when a carry ZIP is stored beside a valid update under `updates`; carry archives are not offered as updates.
- **Verification:** production UI coverage exercises multi-tab sharing, one-tab close survival, last-tab server revocation, session-restore rejection, and explicit sign-out propagation. Windows self-test/update-gate, final archive hashes, package caps, and offline installer verification are recorded after packaging.

## Release 2026.12.13-R98.11.2 - Windows security-queue rename resilience

- **Windows atomic queue replacement:** security-event queue writes now use a unique temporary filename and retry transient Windows `EPERM`, `EACCES`, or `EBUSY` rename failures with bounded backoff. If the lock persists, the operation still fails explicitly, cleans up its temporary file, and preserves the previous queue; security monitoring and integrity checks are not disabled or bypassed.
- **Regression coverage:** self-test simulates a transient Windows `EPERM` then verifies successful atomic replacement, and simulates a persistent lock to verify the old queue remains intact and no temporary file is left behind.
- **Verification:** business self-test **897 passed, 0 failed** on Windows; TypeScript and focused ESLint passed. The release builder repeats audit, typecheck, self-test and production build. The extracted R98.11.2 update package is also run through the updater's business self-test gate with the bundled Windows runtime and isolated temporary data before delivery.

## Release 2026.12.13-R98.11.1 - Tailscale detection and account-switch safety

- **Accurate Windows detection:** Pharmacy Manager now distinguishes a confirmed missing Tailscale CLI/service from a service-installed/CLI-missing state, access denied, and an inconclusive Windows service query. An inconclusive result includes non-sensitive process/candidate diagnostics and explicitly does not instruct users to reinstall. The Windows service `ImagePath`, standard install locations, PATH, and packaged runtime are considered without shell execution.
- **Account-switch safety:** local administrators can initiate a switch when Tailscale is not running or status access is denied. Failed logout never proceeds to sign-in; failed sign-in refreshes status and does not leave stale Connected UI. Switching through the Tailscale connection being changed remains blocked. No logout or account switch was run against the real host during verification.
- **Verification:** business self-test **895 passed, 0 failed**; production Playwright UI suite passed, including failure-safe logout/login, uncertain detection, service-only/CLI-unavailable states, local switching from NotRunning, and the remote self-disconnection guard. TypeScript, focused ESLint, and production build passed. A read-only probe using the bundled R98.11 Node runtime found the installed host CLI (`1.106.4`); the user's reported false negative was not reproducible in that packaged process, so target-install environment-specific behavior remains unconfirmed. Release builders repeat audit, typecheck, self-test, production build, ZIP integrity checks, and installer-manifest verification.

## Release 2026.12.13-R98.11 - system-wide feedback and consolidated admin controls

- **Action feedback:** successful and failed operations now use concise accessible status/toast messages, with assertive announcements for errors. Bulk-import progress saves, corrections, and failures report the actual result; search, navigation, and no-op actions remain quiet.
- **System-wide notification sounds:** authorized administrators control short feedback and in-app alert tones from Admin Controls. The shared setting defaults off, persists across Retail and Wholesale/devices, and cannot be overridden by legacy device preferences. Text feedback remains available if sound is muted or browser audio is blocked.
- **Central administration:** system-wide controls are consolidated under Admin Controls, including the private Main Administrator Only tab. Owner-only account, integration, and update controls remain guarded in the server API as well as the UI; delegated administrators see only controls allowed by their permissions. Per-staff/per-module archive permissions remain default-denied.
- **Documentation and accessibility:** user guidance now points to Admin Controls and explains global sounds; the notification toggle and settings status are accessible. Username patterns use syntax supported by modern browser regex validation.
- **Retained behavior:** R98.10 searchable/resumable purchase imports, unit defaults and conversion rules, supplier matching, one-delivery receiving, payment reconciliation, and no automatic Receive stock dialog remain intact. R98.9 archive/restore accounting safeguards, accessible collapsible sections, responsive purchase exports, recovery safeguards, and package caps are retained.
- **Verification:** business self-test **885 passed, 0 failed**; production Playwright UI suite passed, including global sound persistence/default-off, blocked-audio text feedback, Admin Controls access restrictions, archive/restore and accounting/stock invariants, purchase import/receipt/payment behavior, responsive exports, and collapse/reopen coverage. TypeScript passed; lint had **0 errors and 6 existing warnings**; static audit had **0 failures and 1 documented target-computer workflow warning**. Production build passed with existing Browserslist, XLSX chunking, and large-main-chunk warnings. Target-computer installation workflows still require real-device verification.

## Release 2026.12.13-R98.10 - searchable bulk import rows

- **Search within import tabs:** purchase import now filters only the currently active matched or unmatched tab by product name, product code, batch, dates, unit, quantity/cost, and row status. Tab totals and receipt readiness continue to reflect the full underlying import; filtering does not change or remove draft rows. A clear action restores the full tab, and no-results states are explicit.
- **Paging and receipt safety:** unmatched filtering runs before the existing 200-row display page, so search can find rows beyond the initial page; clearing search restores normal paging. Receipt remains a single whole-delivery action and includes every eligible import row regardless of the visible filter. Search survives opening and canceling receipt without changing draft or payment data.
- **Verification:** production UI regressions cover matched product/batch searches, active-tab scoping, unmatched batch search beyond page one, no-results and clear behavior, stable tab counts, preserved full-delivery total after filtering, and no posting when the receipt is canceled. Business self-test: **872 passed, 0 failed**; production Playwright suite passed; TypeScript passed; lint had **0 errors and 6 existing warnings**; static audit had **0 failures and 1 documented target-computer workflow warning**. The update and offline installer builders rerun audit, typecheck, business self-test, and production build and verify package contents.

## Release 2026.12.12-R98.9 - stability, archive access, and compact workspaces

- **Recoverable archive controls:** records across Products & stock, Purchases, POS sales/proformas, Customers, Suppliers, Expenses, Stocktake, Capital & loans, and Glovo orders can be archived and restored instead of physically deleted. Main administrators grant archive permission separately for each staff member and module; permissions default off. Archive/restore actions are audited. Posted stock and ledger entries remain unchanged while a record is archived, and restoring never reposts a transaction.
- **Accessible collapsible groups:** filters and work areas can be collapsed/reopened with keyboard controls and `aria-expanded`; the shared sections remember the user's choice locally. Coverage includes Dashboard activity/recent sales; product, purchase, customer, supplier, expense, stocktake, accounting, and audit filters; expense category summary; POS stock, sales history, and proforma register; report filters; archived records; purchase import setup; and Settings product tracking, business details/rules/receipts/date locks, report design, and staff access. Main admin account and role-transfer sections use native keyboard-accessible `<details>`. Network troubleshooting/alternate-network help, update notes, offline sync warnings, and error-boundary diagnostics retain their native disclosure controls. Primary actions, errors, and warnings remain outside collapsed content.
- **Purchase detail exports:** the Download / print popover opens beside the detail dialog when there is room, uses a viewport-bounded anchored layout on narrow screens, and retains PDF, print, Excel, Word, and CSV actions.
- **Responsiveness and recovery:** import matching uses normalized product indexes rather than repeated full-catalog scans; CSV parsing yields between 250-row chunks and supports cancellation/progress. Imports are limited to 20 MiB, 10,000 rows, and 100 PDF pages; unmatched corrections are paged at 200 rows. OCR cancellation terminates its worker. Bulk parsers are lazy-loaded where feasible, report joins use indexes, and report table totals are memoized. The existing page-level error boundary and import draft recovery behavior remain in place; this is a targeted stability improvement, not a zero-crash guarantee.
- **Preserved receiving contract:** imported lines remain draft-only until the user explicitly receives the whole delivery. One bulk import creates one purchase/delivery with all lines, one supplier/invoice, one selected payment state, and atomic stock, supplier-balance, payment, and accounting posting. Import never opens Receive stock automatically; draft corrections/resume do not post.
- **Limits and data safety:** the installed application/data cap remains 2 GiB and the offline installer remains capped at 230 MiB. Existing cleanup/data preservation, rollback, and success-only carry-installer refresh behavior are retained.
- **Verification:** business self-test **872 passed, 0 failed**; production Playwright UI suite passed, covering modal exclusivity/cancellation, aggregate receipt and payment reconciliation, draft-only apply/resume, responsive export placement, import limits/paging, archive/restore, and keyboard collapse/reopen across the modules above. TypeScript passed; lint had **0 errors and 6 existing warnings**. Static audit had **0 failures and 1 documented target-computer workflow warning**. The update and offline installer builders repeat audit, typecheck, business self-test, and production build and verify package contents; final archive sizes and hashes are recorded with the delivered artifacts.

## Release 2026.12.12-R98.8 - one delivery per bulk import

- **Root cause:** the prior UI let each imported row call `complete_purchase` independently, creating a separate Purchases row, supplier payment, and accounting transaction each time. Bulk import now offers one explicit **Receive entire delivery** action after every row is ready; all lines, one supplier/invoice, one payment choice, stock, supplier balance, accounting, and received-draft markers post in a single transaction. The backend rejects row-only, subset, already-partially-received, and duplicate bulk receipts.
- **Delivery detail and payment:** the single Purchases row opens all imported product lines. **Manage payment & edit lines** exposes unpaid, partial (amount and method), and fully paid choices for the entire delivery and shows total, paid, and balance together.
- **Draft and modal safety:** row corrections and import saves remain draft-only. Import still never auto-opens Receive stock; successful explicit receipt returns to Purchases. Import and receiving dialogs remain mutually exclusive.
- **Legacy safety:** an import already partially posted by an earlier release is not silently combined or posted again; the UI directs staff to its existing Purchases records. Existing accounting history is left unchanged.
- **Verification:** production-build Playwright passes six UI flows, including one Purchases row with all imported lines, partial/full/unpaid delivery payment management, draft-only correction/resume, and import/receive modal behavior. Business self-test: **840 passed, 0 failed**; static audit: **0 failures, 1 target-computer workflow warning**. TypeScript, focused ESLint, and production build pass.

## Release 2026.12.12-R98.7 - purchase-import draft and payment controls

- **Explicit receive flow:** applying imported rows saves a resumable purchase draft and closes the import/receipt form. The draft is opened from saved import progress only when the user explicitly selects **Open purchase draft**; no stock or accounts change on save.
- **Receipt payment choices:** per-row and all-ready receipts support unpaid, fully paid, or partial payment with an amount and method. The payment is included in the same confirmed `complete_purchase` operation as stock, supplier balance, accounting, and duplicate-safe row status.
- **Verification:** the business self-test covers unpaid/full/partial import receipts, failed overpayment with no posting, and duplicate prevention. The release builder runs the audit, typecheck, self-test, production build, and update-ZIP readback.
- **Compatibility:** retains the R98.6 import matching, supplier confirmation, resumable correction, unit conversion, stable line IDs, receipt protections, 2 GiB app/data management, 230 MiB installer cap, and success-only carry-along installer refresh.

## Release 2026.12.11-R98.6 - clearer units and immediate purchase-import receiving

- **Product unit conversion:** the product editor now explains conversion counts as smallest stock units per selling or purchase unit, shows examples, and forces a factor of 1 when the selected unit is the smallest stock unit. Existing contradictory records are shown for explicit correction; saving remains blocked until corrected, without altering on-hand quantities.
- **Compact purchase import:** upload/template setup collapses after a file is loaded or a draft resumed, while supplier status, errors, and matched/unmatched counts remain visible. Saved import progress has its own keyboard-accessible collapse control, and collapsing either area preserves the active import and resumable draft.
- **Immediate row receiving:** each ready matched row can be posted directly to stock, and **Receive all ready items** posts all remaining rows in one atomic purchase transaction. Both require a confirmed supplier and explicit confirmation; unresolved rows block the bulk action with a clear error. Purchases, stock ledger, supplier balances, product costs, and accounting are committed together.
- **Partial receipt safety:** row-level receipt markers are written in the same server transaction as stock posting, survive restart/resume, cannot be forged through draft saves, and prevent duplicate receipts. Received rows remain frozen in saved drafts; unresolved rows remain editable and available.
- **Verification:** 833 business self-tests passed, including same-unit conversion correction without stock changes, import collapse accessibility/state retention, row-only posting, atomic receive-all, unresolved-row rejection, supplier confirmation, duplicate prevention, and partially received draft persistence across server restart. TypeScript and focused ESLint passed. The release builder runs the full audit, self-test, production build, and ZIP readback.
- **Compatibility:** built as `2026.12.11-R98.6` over the R98.5 maintenance line. Existing 2 GiB installed-app/data management, 230 MiB offline-installer cap, success-only carry-along ZIP refresh at `updates/CARRY_ME_ONLY_TO_INSTALL_ANOTHER_COMPUTER.zip`, newest-valid rollback retention, and pharmacy-data preservation remain enforced.

## Release 2026.12.11-R98.5 - resumable purchase imports and supplier detection

- **Save and resume import progress:** purchase import drafts retain the original invoice, parsed rows, match/unmatched status, corrections, configured unit choice, line IDs, supplier choice, and purchase form state in the local central database. Drafts remain owner-scoped, survive server restarts, and can be resumed or deleted only through the confirmed import controls.
- **Per-row correction:** applying a correction can save immediately even with unresolved rows remaining; the import modal reports success or the save error and keeps the remaining rows available. Resuming a draft after it was added to the purchase restores its lines without adding duplicates.
- **Receive-only posting:** saving or resuming a draft does not change stock, purchases, supplier balance, or accounting. A confirmed supplier is required for imported purchases; receipt marks the associated drafts received in the same transaction, preventing a second receipt.
- **Supplier assistance:** supplier names, emails, and phone numbers are matched from invoice text, headers, and item rows. The import review shows match confidence, requires confirmation, flags ambiguous signals, and lets authorized users add a validated supplier inline without losing progress.
- **Verification:** release builder runs system audit, TypeScript, the temporary-database business self-test, production build, and update ZIP readback. Focused cases cover draft persistence across server restart, exact state restoration, no posting before receipt, supplier detection/ambiguity, confirmation, and duplicate receipt rejection.
- **Compatibility:** built as `2026.12.11-R98.5` over R98.4. Existing 2 GiB app/data cap, newest-valid rollback and pharmacy-data preservation, 230 MiB installer cap, and success-only automatic carry-along ZIP refresh remain enforced.

## Release 2026.12.11-R98.4 - configured import unit defaults

- **Received unit defaults:** matched products now prefill a configured purchase unit, or stock unit when the purchase unit is not available. The dropdown lists the product's configured purchase, selling, and stock units with their conversion factors.
- **Ambiguity handling:** unknown units are not guessed or accepted as free text. If an imported alias matches configured units with different conversion factors and no matching purchase unit resolves it, the user must choose one of the configured dropdown options.
- **Verification:** 803 business self-tests passed, including mixed imports, product-create/rematch, ambiguous units, duplicate line IDs, and received-unit dropdown behavior. TypeScript, focused ESLint, and system audit passed. The existing installer cap and success-only carry-along refresh checks remain in the business suite.
- **Compatibility:** built as `2026.12.11-R98.4` over R98.3; the 2 GiB installed-app/data cleanup policy, safe rollback and pharmacy-data preservation, 230 MiB installer cap, and automatic carry-along installer refresh are unchanged.

## Release 2026.12.11-R98.3 - purchase import review and rematching

- **Separate import sections:** imported rows are grouped into “Items already in the system” and “Items not in the system.” Unmatched or ambiguous rows can be rechecked, selected from Products & Stock, or created there.
- **Preserve and complete rows:** the original locally selected file and all parsed row values remain available while a product is created. Returning to the import modal refreshes product matching automatically and moves newly matched rows into the matched section. Every matched row can be edited for batch, manufacture/expiry dates, received unit, quantity, unit cost, selling price, and minimum stock before it is added to the purchase.
- **Regression coverage:** mixed existing/new-product matching verifies that the source rows and all import values remain unchanged while an unmatched row becomes matched. Existing ambiguous-unit, repeated-import line-ID, and purchase-persistence tests remain in the release checks.
- **Carry-along installer:** successful updates atomically refresh `updates/CARRY_ME_ONLY_TO_INSTALL_ANOTHER_COMPUTER.zip` from the complete installed app; the prior root-level copy is removed only after the new ZIP is published. Failed update/business checks and failed refresh publication leave the last verified ZIP unchanged. The 230 MiB cap is checked before replacement.
- **Compatibility:** built as `2026.12.11-R98.3` over R98.2. The 2 GiB installed-app/data cleanup policy, safe rollback and pharmacy-data preservation, 230 MiB installer cap, and automatic carry-along installer refresh remain unchanged.
- **Verification:** release builder runs the system audit, TypeScript, temporary-database business self-test, production build, and update ZIP integrity checks.

## Release 2026.12.11-R98.2 - offline installer integrity hotfix

- **Offline package hashes:** hashes are generated from the final staged package contents, including `package.json`, rather than a partial allowlist. Verification checks the exact payload inventory and every SHA-256 entry; only `INSTALL_PACKAGE_MANIFEST.json` is excluded from its own hash list.
- **Regression coverage:** the business self-test confirms `package.json` is hashed and validated, the integrity manifest is not self-hashed, and missing, modified, or unexpected payload files are rejected.
- **Compatibility:** this is a newer maintenance revision over R98.1. It bundles the current security-supported Node 22 LTS runtime (the app supports Node 20+), with maximum ZIP compression to remain below the 230 MiB installer cap. The 2 GiB installed-app/data cleanup policy, safe rollback/data preservation, and automatic carry-along installer refresh remain enforced.
- **Verification:** the offline installer builder and its extracted-package verification run as release gates; the packaged Windows Node runtime is also used to verify the final extracted installer.

## Release 2026.12.11-R98.1 - R98 maintenance update

- **Base and versioning:** this package is built directly from the original `2026.12.09-R98` update and uses `2026.12.11-R98.1` so R98 installations recognize it as newer.
- **Purchase import:** ambiguous units such as `Amp` now require an explicit purchase/selling/stock conversion choice. Imported lines get unique IDs when appended to a draft that already contains manual lines, and the final **Receive stock** action persists the purchase. Regression coverage verifies a Phenytoin invoice line produces 100 base units and the expected supplier balance.
- **Accounts:** the main administrator can change their own username and email with current-password confirmation; authorized staff managers can change staff usernames and email addresses. Server validation, uniqueness, synchronization, auditing, and role restrictions remain enforced.
- **Tailscale:** Windows detection searches machine and per-user install paths and PATH after an invalid override. Administrators can switch accounts using `tailscale logout` then `tailscale login`; the confirmation warns that remote access may be interrupted. No auth keys are collected or stored.
- **Caps and updates:** retain the 2 GB installed-app/data cleanup policy, safe runtime and newest-rollback preservation, non-blocking updates when cleanup cannot reach the target, 230 MiB installer cap, and automatic carry-along installer refresh.
- **Verification:** the original-R98-based update builder runs the system audit, TypeScript, temporary-database business self-test, production build, and ZIP integrity checks. Focused business tests cover import persistence, account restrictions, Tailscale detection/switching, storage cleanup/data preservation, installer cap, and installer refresh.

## Release 2026.12.11-R99.2 - Tailscale account switching

- **Tailscale account switching:** administrators can switch accounts using the supported `tailscale logout` followed by `tailscale login` flow. The confirmation warns that remote access may be interrupted; no auth keys are collected or stored.
- **Verification:** a mocked CLI check exercises sign-out without touching the actual Tailscale account, and a UI-flow check confirms sign-out precedes sign-in with the remote-access warning shown. Full business self-test, TypeScript, system audit, and production/update-package checks pass.

## Release 2026.12.11-R99.1 (R99 hotfix) - preserve imported lines in active purchase drafts

- **Purchase import:** imported rows now receive fresh line IDs when appended to a draft that already contains manually entered lines. This prevents React form updates from targeting both rows when the first manual line and first imported line previously shared ID `1`.
- **Business verification:** the suite checks repeated import IDs and receiving the Phenytoin `RS25384` invoice line (20 packs of 5 Ampoules at UGX 4,200). It confirms the purchase item, 100 base-unit stock, and UGX 84,000 supplier balance persist.

## Release 2026.12.11-R99 - reliable purchase import, account edits, and Tailscale detection

- **Purchase imports:** when a label such as “Amp” matches product units with different conversion factors, the correction dialog asks whether it is the purchase, selling, or stock unit and shows the factor. **Apply correction** returns the row to the import preview; the preview explains that stock is posted only after adding rows to a supplier purchase and choosing **Receive stock**.
- **Account details:** the main administrator can edit their own username and email alongside their name, with the current-password confirmation retained. Authorized staff managers can edit other staff usernames and email addresses. The server validates formats and uniqueness, synchronizes login/profile records, audits changes, and preserves owner/role restrictions.
- **Tailscale detection:** Windows CLI discovery now falls back to standard machine and per-user install paths when a configured path is stale, as well as the PATH lookup. The detected installed state remains separate from whether the Tailscale service is running.
- **Verification:** 791 business self-tests passed, including ambiguous-unit conversion choices, username/email update and uniqueness checks, current-password protection, and Tailscale path fallback. TypeScript, targeted ESLint, and live local Tailscale status checks passed. The verified update builder runs the system audit, full self-test, TypeScript check, production build, and ZIP integrity checks.

## Release 2026.12.09-R98 - offline bulk purchase invoice import

- **Bulk purchases:** upload supplier invoice photos (JPG, PNG, WebP) or supported spreadsheet, CSV, Word, and PDF files. Photo text is extracted offline on this computer; no invoice is sent to an OCR service.
- **Review before receiving stock:** check the extracted product, batch, expiry, unit, quantity, and unit cost. Correct OCR product names, choose an existing Products & Stock match, or add a missing product from the flagged row. Imported lines remain in the purchase draft while products are added. Confirm the purchase in the existing receive-stock form before inventory is changed.
- **Verification:** the supplied invoice photo produced 17 extracted purchase lines with quantities, batch numbers, expiry dates, and unit costs. Synthetic parser coverage checks invoice columns, month/year expiry, separation of line totals from unit costs, and cleanup of OCR punctuation. TypeScript, targeted ESLint, self-tests, system audit, and production/update-package checks are run for the release.

## Release 2026.12.01-R96 - faster keyboard-first POS checkout

- Cashiers can scan or search, press Enter to add a product, and continue scanning with focus returned to the search box. Matching products can be navigated with the up/down arrows; ambiguous matches must be selected rather than silently adding the wrong product.
- Repeated scans increase the existing product line. Enter from a quantity or editable price returns to product search, and F4 opens payment only when the sale passes its existing validation checks.
- Multiple batches no longer interrupt each added item: inventory is allocated using the existing earliest-expiry-first rule, with manual batch selection still available from the sale line.

## Release 2026.11.30-R95 - collapsible main administrator account option

- Moved the main administrator name, username, and password form from Staff & access to the Main admin module. It now appears as a collapsed-by-default option at the top; click “Main administrator account” to expand it.
- Added a second collapsed option in Main admin to transfer the role to another active administrator. The former main administrator remains a regular administrator; the transfer requires the current password. Removed the old transfer crown button from Staff & access.
- The current password remains required; username validation and server-side owner-only protections are unchanged.

## Release 2026.11.30-R94 - main administrator account changes

- **Main administrator account:** Settings → Staff & access now lets the main administrator update their name and sign-in username, and optionally set a new password. The current password is required to save, usernames are checked for valid format and uniqueness, and server-side authorization prevents other users from changing the owner account.
- **Changing who is main administrator:** the existing crown control on another administrator's staff row transfers the role after password confirmation.
- **Verification:** business self-tests cover successful credential changes and restoration, duplicate/invalid usernames, incorrect passwords, and non-owner denial. The update builder also runs TypeScript, system audit and production build.

## Release 2026.11.30-R93 - installer tolerates a running server

- The Windows installer stages the bundled Node.js runtime and replaces the installed runtime atomically. If the running Pharmacy Manager server has the current runtime open, the installer keeps that working runtime and continues instead of failing; it reports when a later runtime refresh is needed.

## Release 2026.11.30-R85 - prevent incomplete offline installer packages

- **Offline installer:** the Windows installer now identifies incomplete archives and explains that an in-app update ZIP or source-folder ZIP is not a full installer. The universal installer builder extracts its finished ZIP and verifies the files inside it, including the host runtime, before reporting success.
- **Update archives:** after successful installation, the updater keeps only the just-installed update ZIP and removes older archived ZIPs from `updates/installed`.
- **Verification:** business self-tests, TypeScript, system audit, production build, and extracted-installer integrity checks are run by the release builders.

## Release 2026.11.22-R78 - block POS sales at or below buying cost

- **Cost-price protection:** Administrators can enable **Block sales at or below buying cost** in Settings → Business → Rules. It checks each selected stock batch after line and sale discounts and before VAT, and applies to administrators and staff alike. When costs are hidden from a till, offline sales are paused while this protection is enabled; the server also rejects any below-cost offline sale during sync.
- **Verification:** 680 business self-tests passed, including at-cost sales, sale discounts, administrator attempts, offline sync, and carrying the setting into an offline snapshot. TypeScript and targeted ESLint checks passed. The verified update builder also runs the system audit and production build.

## Release 2026.11.21-R77 - configurable receipt notice and per-product stock tracking

- **Receipt message:** customize or clear the child-safety notice in Settings → Business. The HTML and PDF thermal receipt layouts escape and wrap the saved message; a blank value hides it. Older installations retain the existing default, and offline snapshots include the configured value.
- **Independent product tracking:** Settings → Product tracking now provides searchable, independent switches for supplier batch/lot numbers, expiry dates and manufacturing dates. Product receiving and opening-stock validation require only enabled details; when supplier lot numbers are off, internal inventory lots remain available for stock accounting. Existing history is not deleted.
- **Expiry behavior:** products with expiry tracking disabled are not blocked or excluded from POS stock because of old dates, and are omitted from expiry alerts/reports. Dashboard stock, stocktaking, stock lookup, batch views and offline sales use the product's tracking settings. Only administrators with business-settings permission may change existing product tracking settings; new products can still use their item-type defaults.
- **Verification:** 675 business self-tests passed, including independent tracking, disabled-expiry sales, server-side tracking permissions and offline receipt settings. TypeScript, targeted ESLint, and system audit passed (0 failures; 1 expected hands-on warning). The verified update builder additionally runs the production build and rechecks the ZIP before creating it. Printer and multi-device offline workflows still require hands-on validation.

## Release 2026.11.21-R76 - fixed product name and per-device stock alert controls

- **Product name:** the system name is fixed as “Pharmacy Manager” on sign-in, menus, browser title and installed-app manifest. Editing settings or restoring older settings cannot rename it; the pharmacy/facility name remains configurable.
- **Alerts and sounds:** Settings → Appearance → Pop-up alerts now has per-device switches for low-stock alerts, out-of-stock alerts and all app chimes. Stock alert switches control in-app and desktop notices; desktop pop-ups still require browser permission. Low-stock events use each product’s configured minimum quantity.
- **Verification:** 665 business self-tests passed, including fixed-name and per-device alert-preference regressions; TypeScript passed; system audit had 0 failures and 1 expected hands-on workflow warning. ESLint reported 0 errors and 21 warnings in existing active-file and archived-backup code. The release builder validates the production build before creating the update ZIP. Browser audio and desktop notification behavior still depend on device/browser permissions.

## Release 2026.11.21-R75 - private Main Admin, stronger offline tills and QR documents

- **Background updates:** every signed-in user sees a sanitized progress banner during update validation and installation and can keep working in other modules. Only the main administrator can see detailed logs or operate the updater; the final restart briefly reconnects sessions.
- **Private Main Admin:** EFRIS and Glovo setup, integration access, and all Main Admin pages are owner-only and cannot be delegated. The main administrator can hide their profile from other staff/admin lists; protected audit entries retain the actor name, email and role.
- **Nearby and remote offline tills:** use the same HTTPS Tailscale address on each device and install/cache the app while the host is awake. The service worker verifies its app shell before activation; local POS sales and customer payments remain queued per device and retry idempotently after reconnect. Stock conflicts remain visible for review. Plain HTTP LAN tabs must stay open while offline; modules needing central data wait for the host.
- **Printed documents:** thermal receipts, A4 invoices/delivery notes, and report outputs include offline pharmacy/document QR codes. QR payloads contain company contact details and limited product-name/quantity context only, not customer or financial details. Letterhead alignment now applies to report and invoice titles; a setting controls faint logo watermarks on reports/A4 documents. Developer name and contact details are removed from print output, while remaining in system support areas.
- **Verification:** 662 business self-tests passed; TypeScript and production build passed; system audit had 0 failures and 1 expected warning about hands-on workflow testing. ESLint reported 0 errors and 21 warnings in existing active-file and archived-backup code. Production dependency audit reports one high-severity `xlsx` advisory with no npm fix available. Physical printer, nearby/remote device and target-computer workflows still require hands-on validation.

## Release 2026.11.21-R74 - improve cost controls, branded printing and modal workflow

- **Cost and profit access:** dispensers can view purchase and stock costs where permitted, but cannot view sale-item costs, margins or profit reports. Server responses, offline snapshots and generic product edits enforce the separation.
- **Integration ownership:** EFRIS configuration, testing, credentials and mappings are restricted to the main administrator. Glovo integration configuration remains main-administrator-only; operational order permissions remain separately grantable.
- **Routine workflows:** modal dialogs now trap and restore keyboard focus, close on Escape, and use lightweight transitions that respect reduced-motion preferences.
- **Branding and print:** configurable 58/80 mm receipts include saved pharmacy branding and contact details, with wrapped receipt PDF layout. Reports include subtle logo watermarking; the sign-in screen can display public pharmacy branding. Receipt settings work from offline snapshots.
- **Accountability:** hiding the main administrator from other users was not implemented; administrator visibility and audit trails remain intact.
- **Verification:** 650 business self-tests passed; TypeScript passed; system audit had 0 failures and 1 expected warning about real-world workflow testing; production build passed. ESLint had 0 errors and 20 warnings, all from existing active-file warnings or archived update backups. The build retains the existing outdated Browserslist data and large-chunk advisories. Physical printer, second-device, and target-computer workflows still require hands-on validation.

## Current universal offline installer

Use the single `updates/CARRY_ME_ONLY_TO_INSTALL_ANOTHER_COMPUTER.zip` in the
application folder for new installations. On Windows x64, it refreshes after
each successful in-app update or rollback, stays below 230 MiB compressed and
bundles verified runtimes for 64-bit
Windows, macOS, and Linux. Follow `START_HERE_FOR_BUSINESS_INSTALLATION.txt`;
older release notes below may describe retired Windows-only setup procedures.

## Release 2026.11.14-R66 - normalize Job Restrictions title dropdown text

- **Job Restrictions:** Match the job-title autocomplete field and its preset suggestions to the standard `text-sm` control typography without changing custom-title entry or permission behavior.
- **Verification:** 601 business self-tests passed, including a regression check for the Job Restrictions job-title field and suggestions. TypeScript, targeted ESLint, production build, and update-ZIP inspection passed; system audit had 0 failures and 1 expected warning that static checks do not replace testing on the target Windows computer. The build retains the existing large-bundle and outdated Browserslist advisories.

## Release 2026.11.14-R65 - business-day totals roll over correctly

- **Business-day boundaries:** Dashboard daily sales, receipt count, gross profit, payment totals, and Daily cash-up now use the pharmacy server's configured time zone (Africa/Kampala by default), rather than each browser's local time zone. Single-day sales and profit reports opened from Dashboard use the same boundary.
- **Automatic rollover:** Dashboard and open Daily cash-up screens refresh when the next business day begins. A visibility-change refresh catches up when a browser has throttled its timer while in the background. Cash-up defaults and business-day close/reopen actions follow the server's current business date.
- **History and other metrics:** No transactions are deleted or reset, and stock, customer/supplier balances, and weekly/monthly metrics are unchanged. Only the selected business day's records contribute to its daily totals; prior-day records remain available in history.
- **Verification:** 600 business self-tests passed, including Kampala midnight boundaries, daylight-saving boundaries, legacy timestamp fallback, history retention, business-date API configuration, and the open-screen refresh wiring. System audit had 0 failures and 1 expected warning that static checks do not replace testing on the target Windows computer. TypeScript, targeted ESLint, production build, and update-ZIP inspection passed. The build reports the existing large-bundle advisory and outdated Browserslist data; neither blocks the release.

## Release 2026.11.14-R64 - reliable stocktake saves and audited corrections

- **In-progress counts:** save changed stocktake lines to the server after a short debounce, with a per-line revision check that rejects stale writes from another device. The screen reports pending/saving/saved/error states. A local recovery copy survives refresh or app restart; if the server has a newer conflicting count, the copy is preserved for review and is not overwritten unless the user chooses **Use my recovered counts**.
- **Completed corrections:** add a distinct administrator restriction, **Correct completed stocktakes**, separate from Stocktake module access and editing saved counts during an open stocktake. A correction requires a reason and expected edit version; the server reverses the prior linked inventory movements, applies the corrected result in one transaction, reconciles the journal, and records the actor, time, reason, old/new counts, and resulting stock in the audit trail. Retries with the same operation ID and payload return the original result without applying stock twice. Corrections are rejected if the old movement cannot be safely matched, its batch is no longer active, or the final batch quantity would be negative.
- **Verification:** 592 business self-tests passed, including local draft recovery/conflict behavior, server-side revision enforcement, the dedicated permission, inventory and journal reconciliation, audit details, stale versions, and idempotent retries. The system audit had 0 failures and 1 existing warning that static checks do not replace testing on the target Windows computer. TypeScript, targeted ESLint, production build, and ZIP inspection passed. The build reports the existing large-bundle advisory and outdated Browserslist data; neither blocks the release.

## Release 2026.11.14-R63 - add administrator restrictions for devices and stocktakes

- **Device access:** add a dedicated main-administrator restriction for listing, blocking and unblocking browser devices. This is separate from Network & Tailscale permissions; the device API still checks authorization server-side, revokes sessions on block, and retains the existing audit and persistence behavior.
- **Stocktake access:** add a Retail/Wholesale-specific restriction that removes the Stocktake navigation entry and rejects direct stocktake reads, writes, completion and deletion at the server boundary.
- **Stocktake result editing:** add a separate Retail/Wholesale-specific restriction. Restricted administrators can view stocktakes and enter counts on uncounted lines, but cannot change or delete an already-recorded count. The UI shows saved counts read-only; the server validates every write. Closed stocktakes remain locked as before.
- **Verification:** system audit passed (0 failures; 1 expected warning that static checks do not replace testing on the target Windows computer), TypeScript passed, 572 self-tests passed, targeted ESLint passed with no errors (two existing `AppShell.tsx` hook-dependency warnings), and production build/package verification passed. The build retains its existing large-chunk advisory; no physical second-device test was performed.

## Release 2026.11.14-R62 - organize Network & VPN and clarify stocktake values

- **Network & VPN:** arrange nearby local access first, followed by Tailscale status and device access in a readable single-column layout. Keep one local LAN link and one canonical remote Tailscale link (HTTPS MagicDNS when active, direct-IP fallback otherwise). Remove duplicate Tailscale IP app links and per-peer open/copy controls; peer addresses remain diagnostic text. Clarify that the host/server must be running for live remote data and that internet-free LAN access needs the host and tills on the same local network.
- **Stocktake results:** keep every stocktake product line visible, including matches and uncounted lines; show a clear “No differences found” message instead of an empty results table when counts match. Date ranges use each stocktake’s start/creation date, and the stocktake list remains visible regardless of differences.
- **Financial definitions:** quantities and variance are per product base unit and are not combined across different units. Per-line buy cost is the current product purchase cost per base unit; per-line selling price is the current selling price converted from its selling unit to a base unit. Signed financial differences are `counted − system` multiplied by the applicable per-base-unit price (shortage negative, surplus positive); summary shortage and surplus values are separate positive magnitudes at both cost and selling-price bases. These use current product prices, while the posted stock adjustment summary continues to use the actual batch costs.
- **Zero display:** normalize rounded/signed negative zero in UGX and quantity formatting. Stocktake detail and exports include both buying-cost and selling-price differences; posted adjustment values are explicitly labeled as batch-cost values.
- **Verification:** 557 self-tests passed, including conversion, shortage/surplus, matched and uncounted lines, no-difference and printable-width cases. TypeScript check, system audit, targeted ESLint, and production build passed. Full `npm run lint` still reports errors only in archived `update-backups` copies; active modified files lint clean. Remote access and no-internet LAN were not exercised on a second physical device.

## Release 2026.11.14-R61 - correct hotspot guidance and merge Tailscale links

- **One remote Tailscale link:** when Tailscale Serve HTTPS is active, show only its `https://<machine>.<tailnet>.ts.net/` MagicDNS address. Show the direct `http://100.x.x.x:4174/` Tailscale IP only as a fallback when Serve HTTPS is not active. The HTTPS Serve route proxies to this same local server.
- **Accurate availability:** Tailscale remote access needs network connectivity and this computer/server running for live data. A previously cached HTTPS app shell may still open the POS offline and queue sales for later sync; the URL does not keep the host or server available when powered off.
- **No-internet nearby network:** corrected the Mobile Hotspot guidance. Windows may refuse to create a hotspot when it has no active Ethernet, Wi-Fi, or cellular source connection; the app cannot bypass that Windows prerequisite. A router/access point with its WAN disconnected is the reliable local-only option: connect both the pharmacy computer and tills to the same LAN and use its local Pharmacy Manager address.
- **Verification:** network-link tests cover HTTPS preference and direct-IP fallback; route checks confirm Tailscale Serve proxies to the local Pharmacy Manager server. Regression checks cover the corrected Windows hotspot guidance, same-LAN binding and API, queued offline sales, and audited stock conflicts. Real second-device connectivity and router configuration remain environment checks.

## Release 2026.11.14-R60 - keyboard navigation and offline nearby sales

- **Navigation:** Tab / Shift+Tab continues through the normal browser focus order and Enter activates the focused control. The main menu, tab strips, and custom choice groups support arrow navigation, with Home / End moving to the first / last item. Arrow keys move through Export, account, and network-share popovers; Escape closes menus and dialogs where supported and restores menu focus. Text fields and native dropdowns retain their standard browser behavior.
- **Nearby LAN without internet:** when the main computer is awake and running Pharmacy Manager, devices on the same Wi-Fi, Ethernet LAN, or hotspot use the discovered local address; internet and Tailscale are not required. The server binds to all interfaces and the scoped TCP 4174 firewall rule permits only the directly connected subnet and Tailscale. If that rule is absent, run `SETUP_LOCAL_NETWORK.cmd` on the host and approve the Windows Administrator prompt.
- **Sales while host is unreachable:** an already-open POS can queue sales locally and sends them automatically when the server returns. Retries reuse stable sale IDs, so a response lost after server commit does not duplicate a sale. Offline overselling is allowed under the confirmed policy, but stock is never made negative; the sale stores the conflict warning in its record and audit event, and POS history exposes the warning for review. If local browser storage cannot save a queue entry, checkout is not confirmed.
- **Limits and verification:** normal local HTTP LAN access works without internet when the host is awake. If the host is asleep/unavailable, keep the POS tab open; browsers generally do not allow service-worker offline relaunch from ordinary HTTP LAN IPs, so reloading may require the host again. No second-device connectivity is claimed; the host firewall was not changed. Regression tests cover local queue persistence/failure, idempotent retry, oversold warning/audit persistence, all-interface binding, same-origin API/assets, LAN discovery, and the scoped firewall flow.

## Release 2026.11.14-R59 - make printable report tables fit

- **All printable report tables:** cap tables at printable page width, use fixed proportional columns, wrap at word boundaries where possible, and let very long identifiers wrap only when needed. Numeric cells remain right aligned with tabular figures.
- **Wide reports:** use explicit landscape orientation when requested, apply 8pt compact styling to 8+ columns and tight padding to 15+ columns, and distribute the full 100% column width without rounding overflow. Both HTML print reports and PDF exports allocate fixed page-width columns. Products & Stock List now stays landscape even when the saved page template is portrait.
- **Report summaries:** Daily cash-up and other report summary cards now use balanced rows (for example 5 cards become 3 + 2 rather than 4 + 1); the on-screen report cards, HTML preview, and PDF export share the same row balancing.
- **Invoices and delivery notes:** allocate extra width to descriptions and batch details, preserve the A4 page width, repeat table headers, and avoid splitting item rows or totals across pages.
- **Verification:** headless Edge generated A4 landscape PDFs for an 18-column Products & Stock List and Daily cash-up fixture, plus a portrait six-column sales report. PDFs measured 841.92 × 594.96 pt (landscape) and 594.96 × 841.92 pt (portrait); all extracted text stayed inside the page edges. Visual previews confirmed fit, numeric alignment, sensible wrapping, and balanced cash-up summary cards. Regression self-tests cover width allocation, whole-word wrapping, orientation, and summary-row balance.

## Release 2026.11.14-R58 - offline LAN access, device controls and centered receipts

- **Offline LAN/hotspot:** the host must have an inbound TCP 4174 firewall rule for `LocalSubnet` and Tailscale. If an update did not install it, run `SETUP_LOCAL_NETWORK.cmd` on the main computer and approve the Windows Administrator prompt; the UI and guide now give this exact repair step. The rule does not allow arbitrary private subnets or public internet sources.
- **Device access:** each browser keeps a stable random app ID. Administrators can list devices, block/unblock one in Settings → Network & VPN, revoke its active sessions, and audit the change. The server persists blocks outside the update ZIP and enforces them on subsequent API requests, including after restart. Clearing browser site data creates a new ID; this is not MAC-based hardware blocking.
- **Print layout:** center every shared A4 report/invoice page and center the fixed-width thermal receipt block horizontally without changing receipt line, number, or header/footer alignment.
- **Verification:** the self-test covers offline-local assets and hotspot-address selection, firewall scope/repair flow, browser block/unblock and restart persistence, and centered report/receipt CSS. Live access from a second device and real Windows Mobile Hotspot remain host/network checks.

## Release 2026.11.14-R57 - center printed pages

- **A4 reports and invoices:** center printed page content within the existing page margins, including uploaded letterhead layouts; keep full-page templates edge-to-edge.
- **Verification:** self-test checks the shared print-page layout rule; audit, typecheck, self-test, production build and update ZIP contents are verified by the update builder.

## Release 2026.11.14-R56 - repair private Wi-Fi and hotspot firewall access

- **Nearby devices:** replace the single default-hotspot-subnet firewall exception with a verified TCP 4174 rule covering private IPv4 LANs (`10/8`, `172.16/12`, `192.168/16`) and Tailscale. This covers Windows hotspot subnet variations and remains limited to private sources.
- **Repair path:** add `SETUP_LOCAL_NETWORK.cmd`, which requests administrator permission and applies/verifies the firewall rule without rerunning the installer. The installer and safe refresh use the same setup script.
- **Verification:** Windows firewall configuration, elevation flow, API address discovery, hotspot selection, update archive data exclusion and taskbar shortcut checks are covered by self-tests. Live hotspot access still requires applying the firewall rule on the Windows host and connecting devices to the same hotspot.

## Release 2026.11.14-R55 - reliable local server and hotspot access

- **Local sign-in:** the Desktop launcher now waits for the Pharmacy Manager API health endpoint before opening the app, and Windows start-at-boot uses the supervised server launcher. Connection failures identify the exact endpoint and provide host-specific troubleshooting details.
- **Offline hotspot:** explicitly allow Windows Mobile Hotspot clients on `192.168.137.0/24`; local app access does not require internet access. Hotspot addresses remain preferred for nearby-device connections when available.
- **Shortcuts:** the installer and safe refresh create only the Desktop shortcut and remove only Pharmacy Manager's pinned taskbar shortcut. The normal taskbar button remains while the app runs.
- **Verification:** self-test (515 passed, 0 failed), system audit, TypeScript check, production build, and Windows PowerShell script parsing passed. Live Windows hotspot/LAN access must still be confirmed after installing this release on the host.

## Release 2026.11.12-R54 - safer update recovery

- **Update installation:** if copying a verified update fails partway through, restore the previous application files and dependencies automatically while leaving pharmacy data untouched.
- **Rollback:** remove files introduced by the failed or newer release before restoring the saved program, so stale additions cannot remain behind.
- **Update package:** the builder now requires a newer release number, runs audit, typecheck, business self-test and a production build before packaging, and verifies that the ZIP contains the update files but no data, `.env`, dependencies or runtime. The current installed version marker is not changed until the update is loaded.
- **Verification:** added a self-test for restoring previous files and preserving data/dependencies.

## Release 2026.11.11-R53 - clearer generated report layouts

- **PDF, Word and print reports:** increased whitespace and type hierarchy, arranged summary figures into readable two-column cards (four per row in landscape), and improved table padding, totals and page-break handling. Wide tables automatically use landscape unless an uploaded full-page letterhead sets its own orientation; background art uses matching page dimensions in Word and print output, while portrait templates compact wide tables to fit. Uploaded header/footer art is also included in Word output. All table columns fill the page with content-aware widths, and numeric/coverage columns align right. Screen previews use a clean report-sheet layout.
- **Verification:** added checks for landscape selection and report column sizing. `npm test`, `npm run typecheck`, targeted ESLint, and `npm run build` passed. Build retains the existing Browserslist data and large-chunk warnings.

## Release 2026.11.11-R52 - show credit products on customer list

- **Customers:** show each product and quantity from outstanding credit sales directly in the customer list; recorded costs are shown only to users with cost-view permission.
- **Customer details:** optional business/URA fields now have a minus control to collapse them after opening.
- **Verification:** added an API regression check for the linked product, quantity, and cost data used by the customer list.

## Release 2026.11.11-R51 - credit sales and covered-balance statements

- **Credit customers:** Customers now has an **Add credit sale** shortcut that opens POS with the customer selected. Staff can
  search the active product catalogue, add multiple products and quantities, then use the existing credit/partial-payment flow.
  Sales still use the standard batch, stock, credit-limit, receipt and accounting validations.
- **Customer and supplier reports:** module exports/print reports and on-screen statements show initial total, paid, outstanding,
  and percentage covered. Sale/purchase statement rows list linked product names and quantities. Cost details are available to
  users permitted to view them; optional business and URA buyer details are collapsed and separate from product entry.
  Supplier advances are shown separately.
- **Verification:** added statement-summary regression checks, nested product/quantity statement-query checks, and an
  end-to-end multi-product credit sale test. Follow-up checks verify statement source rows retain associated costs. `npm test` (489 passed, 0 failed), `npm run typecheck`, targeted ESLint, and
  `npm run build` passed. Build retains existing outdated Browserslist data and large-chunk warnings.

## Release 2026.11.11-R50 - avoid misleading LAN discovery warning

- **LAN access:** Windows adapter enumeration can fail or time out even when Node still detects a usable Wi-Fi/hotspot address. Keep showing that working address without the incomplete-adapter warning; show the warning only when Windows discovery failed and no usable primary LAN address is available.
- **Verification:** added an API regression check that a usable primary address suppresses the warning.

## Release 2026.11.11-R49 - LAN address detection and share-menu dismissal

- **LAN access:** on Windows, merge PowerShell's active IPv4 adapter list with Node's interface list because Node can omit connected Wi-Fi adapters in some installations. Prefer Wi-Fi/physical LAN adapters over virtual adapters; never present a virtual-only address as the usable main link. Show a discovery warning only when Windows enumeration fails and no usable primary address is available.
- **Share options:** menus close when clicking outside or pressing Escape.
- **Troubleshooting:** clarified same-network, guest Wi-Fi/client isolation, Windows Firewall, and hotspot requirements.
- **Verification:** added Windows adapter-merge and real-Wi-Fi-priority tests; `npm test` (482 passed, 0 failed), `npm run typecheck`, targeted ESLint, and `npm run build` passed.

## Release 2026.11.11-R48 - simpler reorder list wording

- **Reorder list:** removed the separate quantity-in-selected-packs column from the list and its exports. The exact stock shortfall and whole packs to order remain; units-per-pack explains the selected pack. Replaced confusing "base" wording with "stock unit" or the actual unit name, and avoided duplicate unit choices.
- **Verification:** added a dropdown de-duplication check; `npm test` (478 passed, 0 failed), `npm run typecheck`, targeted ESLint, and `npm run build` passed.

## Release 2026.11.11-R47 - reorder unit dropdowns

- **Product settings:** replaced the free-text reorder unit and manual pack-size fields with a dropdown for base, selling, or purchase unit. Pack size now follows that unit's conversion automatically, including when its conversion is edited.
- **Reorder list:** changed pack selection to a dropdown and recalculate from the exact required stock quantity whenever the unit changes, avoiding pack-rounding excess from being carried into a new unit.
- **Verification:** added tests for reorder unit conversions; `npm test`, `npm run typecheck`, targeted ESLint, and `npm run build` passed.

## Release 2026.11.11-R46 - product reorder packs and link sharing

- **Product reorder settings:** the Wholesale prices & reorder levels section now includes selectable reorder packs independent from the product's purchase pack. Superseded by R47's conversion-aware unit dropdown.
- **Access-link sharing:** all LAN, hotspot, Tailscale, and alternate network address rows offer the system share sheet, WhatsApp, email, text message, and rich-link copy. Plain URL content is included so receiving apps can auto-detect a hyperlink when supported.
- **Limitations:** destination apps control link detection and formatting, so clickability cannot be guaranteed in every app. LAN/hotspot links work only for devices connected to that network; Tailscale links require Tailscale connectivity.
- **Verification:** `npm test`, `npm run typecheck`, targeted ESLint, and `npm run build` passed.

## Release 2026.11.11-R45 - adjustable reorder pack size

- **Reorder list:** product managers can edit the number of base units in each reorder pack. Pack count, delivered quantity, and estimated cost recalculate from the exact stock need; saving changes only the reorder unit/pack setting and does not change the product's purchase pack.
- **Verification:** added a focused test for adjusting a 24-unit pack to 20 units; `npm test`, `npm run typecheck`, targeted ESLint, and `npm run build` passed.

## Release 2026.11.11-R44 - clearer reorder quantities

- **Reorder list:** renamed the two quantity columns to distinguish the exact amount needed to reach maximum stock (`maximum − usable physical stock`) from the amount purchased in selected whole packs. When those values differ, the row shows how far the selected order is above or below the exact need. CSV/PDF/print columns use the same explicit wording.
- **Verification:** added focused checks for the visible 40-needed/50-per-pack and 91-needed/24-per-pack cases; `npm test`, typecheck, and production build passed.

## Release 2026.11.10-R43 - reorder quantities, audible actions and rich URL copy

- **Reorder math:** the list shows the exact shortfall (maximum minus usable on-hand stock) separately from the whole-pack order quantity. Unit changes recalculate base quantity and cost. Saved manual adjustments are discarded when stock or the maximum changes. Totals update as quantities/costs are edited; only the monetary total is summed across products with different units.
- **Audible completion alerts:** successful report exports/print preparation, product and supplier file imports, report-template/logo uploads, and backup restores now show a toast and play the existing chime. Low-stock sounds remain transition-based, not repeated on every poll.
- **URL copy:** both network-address copy actions now provide rich HTML hyperlinks plus a plain-text fallback, including on browsers restricted to the legacy clipboard path.
- **Limitations:** whether pasted URLs remain clickable depends on the destination app accepting rich clipboard HTML; a destination that strips formatting cannot be forced to keep a hyperlink. Clipboard access may fall back to plain text on browser/HTTP restrictions.
- **Verification:** `npm test` (473 passed, 0 failed), `npm run typecheck`, targeted ESLint, and `npm run build` passed. `Settings.tsx` still has the pre-existing unused `sideFilter` lint error at line 716; its other lint checks pass with that rule suppressed. Build reports the existing outdated Browserslist data and large-chunk advisories.

## Release 2026.11.10-R42 - persistent sign-in, lock-time LAN service and direct links

- **Sign-in:** refreshing/reloading the app no longer signs the user out. Explicit sign-out and the configured inactivity timeout remain.
- **LAN while locked:** the host keep-awake helper prevents automatic sleep while the server is running. Start-at-boot setup now also enables Wi-Fi connectivity during Modern Standby on AC and battery where supported, so LAN and Tailscale clients can continue reaching the server after screen lock. The Sleep button still intentionally sleeps the computer.
- **Direct links:** LAN, hotspot, Tailscale, peer and approval URLs are tappable and open directly in a browser tab. Includes R41 plain URL copy and all R40 audible alerts.
- **Verification:** `npm test` (465 passed, 0 failed), `npm run typecheck`, targeted ESLint on changed app files, and `npm run build` passed. Build reports the existing Browserslist data and large-chunk advisories.

## Release 2026.11.10-R41 - plain URLs for WhatsApp

- **WhatsApp:** added **Copy URL**, which copies only the full `http://` address as plain text. Paste and send it in a WhatsApp chat; WhatsApp detects the URL as tappable after sending. The draft may not show it as underlined while composing.
- Includes all R40 and prior updates.
- **Verification:** `npm test` (465 passed, 0 failed), `npm run typecheck`, targeted ESLint on `Network.tsx`, and `npm run build` passed. Build reports the existing Browserslist data and large-chunk advisories.

## Release 2026.11.10-R40 - WhatsApp sharing and audible alerts

- **WhatsApp:** LAN and Tailscale addresses include **Share on WhatsApp**, which opens a prepared message with the plain URL. Send the message in WhatsApp; the recipient can then tap the address. Copy/paste into WhatsApp's draft may appear as plain text until sent.
- **Alert sounds:** expiry pop-ups and new low-stock, out-of-stock and backup notices play a short chime. The app primes browser audio on the first user interaction; alerts can sound while Pharmacy Manager is open. Browser/OS notifications remain subject to notification permission.
- Includes all R39 and prior updates.
- **Verification:** `npm test` (465 passed, 0 failed), `npm run typecheck`, targeted ESLint on changed UI/sound files, and `npm run build` passed. Build reports the existing Browserslist data and large-chunk advisories.

## Release 2026.11.10-R39 - offline hotspot and steadier LAN links

- **Offline Wi-Fi hotspot:** Settings → Network & VPN opens Windows Mobile Hotspot settings on the main Windows computer and explains how nearby devices can access Pharmacy Manager when internet is unavailable. Windows hotspot adapters are recognized as LAN addresses and automatically preferred unless an administrator explicitly chose a different address. Requires Windows and a Wi-Fi adapter/driver that support Mobile Hotspot; no internet access is provided to connected devices.
- **LAN links:** Copy link preserves a clickable hyperlink for Word and WhatsApp where supported. Network details refresh on reconnect and periodically, while temporary refresh failures retain the last-known address with a warning. Other discovered LAN addresses are clickable. Reserve the host's address in the router for a fixed link.
- Includes all R38 and prior updates.
- **Verification:** `npm test` (465 passed, 0 failed), `npm run typecheck`, targeted ESLint on changed app/server/test files, and `npm run build` passed. Build reports the existing Browserslist data and large-chunk advisories.

## Release 2026.11.10-R38 - Reorder list print and download controls

- **Reorder list:** the Print columns panel now includes Print, Download and Close actions. Print and PDF download use the selected columns and current filters. Clicking outside the panel closes it.
- **Verification:** `npm test` (461 passed, 0 failed), `npm run typecheck`, targeted ESLint on `Reports.tsx`, and `npm run build` passed. The build reports the existing Browserslist data and large-chunk advisories.

## Release 2026.11.07-R37 - POS-only integrations, integration reports and refreshed sign-in

- **POS-only integration actions:** EFRIS submission and Glovo order review/processing now appear only in POS. Integration setup tabs in Settings are visible only to the main administrator. Reports contain read-only summaries and do not expose order-processing controls.
- **Reports:** added an EFRIS invoice status report and a Glovo sales report. The Glovo report endpoint requires sales-report permission and returns only linked completed-sale details, not the webhook payload or customer/order contents.
- **Dashboard:** added a month-to-date Glovo linked-sales card. Administrators can hide it for all users in Settings → Business; the Glovo sales report remains available.
- **Landing page:** redesigned sign-in and first setup with a clearer, responsive layout and stronger visual hierarchy.
- **Verification:** `npm test` (461 passed, 0 failed), `npm run typecheck`, and `npm run build` passed. ESLint passed on the updated UI and server files with two existing hook-dependency warnings in AppShell; `Settings.tsx` still reports the pre-existing unused `sideFilter` declaration. The build reports the existing Browserslist data and large-chunk advisories. No live URA or Glovo provider request was made.

## Release 2026.11.07-R36 - Integration quick actions and Glovo Partner POS

- **POS, Dashboard and Reports:** a shared Integrations bar shows EFRIS quick submission and Glovo order notifications wherever these modules are open. EFRIS provides a limited list of eligible completed invoices and submits only the checked invoices manually; automatic queueing remains administrator-only.
- **Tiered access:** the main administrator grants or removes other administrators' EFRIS and Glovo access. Administrators with staff-management authority can separately grant staff selected-invoice EFRIS submission and Glovo order processing. Routes and table reads enforce these grants server-side; job-title presets keep both features blocked unless explicitly allowed.
- **Glovo Partner POS:** added HTTPS webhook paths for dispatched, picked-up and cancelled order notifications. Requests are authenticated with the Glovo `Authorization` shared token, checked against the configured store ID, persisted before HTTP 200, and deduplicated by store/order ID. POS staff review and manually match items to the pharmacy catalogue before recording the sale; no imported price or product ID is trusted as the pharmacy sale line.
- **Order lifecycle:** completed Pharmacy Manager sales can be linked to a Glovo order. Authorized staff can explicitly notify Glovo when an order is ready for pickup. Uncertain network outcomes are surfaced and not automatically retried.
- **Credential handling:** Settings → Glovo now expects Partner POS stage/production details (store address external ID, public HTTPS base URL and shared token). The shared token is protected by Windows DPAPI for the current host account and is never placed in pharmacy records or backups. R35 Business API credential files are not used or overwritten.
- **Deployment boundary:** Glovo Partner requires an HTTPS webhook publicly reachable from any IP. A public-domain reverse proxy/hosting endpoint and Glovo-issued store ID/token plus onboarding are still required. The app does not verify external reachability or claim a live Glovo/URA connection without provider-approved credentials and testing.
- **Verification:** `npm test` (459 passed, 0 failed), `npm run typecheck`, and `npm run build` passed. Targeted ESLint found no errors in the changed files except the existing unused `sideFilter` declaration in `Settings.tsx:711`; AppShell has two existing hook-dependency warnings. Build also reports the outdated Browserslist data and large-chunk advisory. No live Glovo or URA credentials were available, so provider connectivity and the public webhook were not tested.

## Release 2026.11.07-R35 - EFRIS bulk controls and Glovo credential setup

- **Main administrator controls:** the Access table now controls which administrator accounts may view EFRIS and Glovo. Server routes enforce the grants. Only the main administrator can change either visibility grant or save/remove Glovo credentials.
- **EFRIS bulk actions:** invoices must be explicitly selected. Manual sends process only the selected invoices; automatic mode queues only those selected invoices. An unconfigured certificate or invalid invoice remains unaccepted; uncertain submissions are not retried.
- **Glovo setup:** Settings → Glovo accepts the API key and secret for the selected Glovo Business API sandbox/production environment and protects them with Windows DPAPI for the current host account. Credentials are excluded from pharmacy data and backups.
- **Glovo limitation:** this is credential setup only. It does not create courier orders, receive Glovo callbacks or verify connectivity. The supplied `osenco/glovo` project describes Glovo's Business delivery API; this does not implement the separate partner POS API from the earlier definition file. An approved API scope and reachable HTTPS callback service are still required before either order flow is operational. Do not treat saved credentials as a successful connection.
- **Verification:** `npm test` (447 passed, 0 failed), `npm run typecheck`, `npm run build`, and targeted ESLint passed. EFRIS self-tests disable external network requests; no Glovo or URA request was made and neither external account was validated.

## Release 2026.11.07-R34 - EFRIS sandbox connector

- **Certificate setup:** administrators configure the URA PFX/P12 path and password on the Windows host from localhost.
  The connector checks the certificate/private-key match and validity; only the password encrypted by Windows DPAPI for
  the current Windows user and the certificate path/thumbprint are stored outside pharmacy data and backups.
- **Sandbox protocol:** added a fixed URA test endpoint for T104 symmetric-key handshake and encrypted/signed T109 invoice
  upload. HTTPS certificate verification stays enabled, redirects are rejected, and there is no production endpoint.
  Settings displays the certificate thumbprint and includes the official URA onboarding, API and device-registration links.
- **Fiscalisation controls:** completed sales can be sent manually, or automatically after sale completion. Queued work is
  recovered after restart; any sale left submitting on restart is marked uncertain and is never resent automatically.
  Missing values, discounts and excise items are rejected before invoice submission; unsupported excise and discount
  calculations are not guessed.
- **Mappings:** Settings captures URA taxpayer, seller, branch, device and walk-in buyer information; products and
  registered customers hold exact URA item/tax/category/unit/flag mappings. Invoice totals and tax are checked against the
  saved sale before transmission.
- **Important limit:** the connector has not been tested with this pharmacy's URA-issued sandbox credentials. Successful
  T104/T109 operation and URA-specific mapping still require the taxpayer's authorized sandbox setup. Production is not
  supported.
- **Verification:** `npm test` (424 passed, 0 failed, including Windows DPAPI/PFX, encryption and signature tests),
  `npm run typecheck`, `npm run build`, and targeted ESLint passed for changed files except Settings' pre-existing unused
  `sideFilter` warning. `npm audit --omit=dev` reports one existing high-severity `xlsx` advisory with no available fix.
  No real URA request was made.

## Release 2026.11.07-R33 - EFRIS sandbox preparation (submissions disabled)

- **Settings → EFRIS:** administrators can choose Manual or Automatic as a preference and enter the URA-issued branch
  and device identifiers. A manual-send control lists completed sales. The server validates that the sale is completed
  and required seller/device/product mappings exist, then explicitly refuses transmission while the secure connector
  is unavailable. It never marks a sale fiscalised on refusal.
- **Product mapping:** product editing now stores the exact URA item code, goods category ID, tax category code and unit
  of measure. Values are not inferred or fabricated.
- **Security boundary:** this release does not accept or store PFX files/passwords, does not send any EFRIS request, and
  does not activate automatic submission. No production endpoint is available. The official SDK with disabled TLS
  verification is not used. Secure OS-protected certificate storage and a complete verified signed/encrypted T109
  adapter remain prerequisites.
- **Verified:** `npm test` (418 passed, 0 failed), `npm run typecheck`, `npm run build`, and targeted ESLint for Products,
  the central server and self-tests. ESLint on Settings continues to report the pre-existing unused `sideFilter`
  declaration. Actual URA sandbox verification still requires authorized credentials installed through a future secure
  local setup flow.

## Release 2026.11.07-R32 - automatic online-folder backups and editable reorder printouts

- **Backups:** choosing a new backup folder immediately writes a current copy there, then existing daily automatic
  backups keep going to that folder. OneDrive, Google Drive or Dropbox sync apps upload the local files when online.
- **Reorder list:** permitted users can directly change packs to order and use buttons to select the order unit, avoiding
  the order-unit dropdown. The selected unit and quantity are saved independently and do not change the product's
  receiving/purchase pack. The quantity is stored in base units and rounds to full order packs.
- **Reorder printouts:** **Print columns** selects which columns appear in downloads and printouts.
- **EFRIS / Glovo:** EFRIS preparation is in R33; actual submission requires authorized URA technical access and
  specifications; Glovo requires partner/API authorization and a defined scope (for example orders or stock/catalog
  synchronization). No production secrets should be sent in chat.
- Verified: `npm test` (406 passed), `npm run typecheck`, `npm run build`, and targeted ESLint.

## Release 2026.11.07-R31 - supplier balances, searchable reports, synced backups and VPN test

- **Supplier reports:** Creditor and Purchases-by-supplier reports show total supplied, amount paid and still owed.
  Totals include fully settled purchases and opening balances; cancelled purchases are excluded from purchase totals.
- **Reports navigation:** search matches report names, descriptions and groups. The left navigation can collapse to an
  icon rail and expand again.
- **Online backup folders:** folder selection recognizes OneDrive personal/work folders, Google Drive and Dropbox
  folders when present on the main computer. Automatic and manual backups continue to be written locally to the
  selected folder; the installed and signed-in sync provider uploads them when it is online. This is folder-based sync,
  not direct provider sign-in. If the sync app is paused or offline, upload is delayed.
- **Tailscale troubleshooting:** an administrator can test reachability from the pharmacy computer to a device listed
  on its tailnet. The test only targets peers returned by Tailscale. Tailscale still requires an internet connection
  on both ends; a successful peer test checks the VPN path from the main computer.
- Verified: `npm test` (405 passed), `npm run typecheck`, `npm run build`, and targeted ESLint. `Settings.tsx` still
  reports the pre-existing unused `sideFilter` declaration at line 386.

## Release 2026.11.07-R30 - cash flow, smart reordering and combined reports

- **Accounting:** adds a Cash flow statement for Cash on Hand, Bank and Mobile Money, with opening/closing balances and
  posted cash movements grouped into operating, investing and financing activities.
- **Maximum stock and reorder:** products now store a maximum stock level. Reorder quantities are calculated from
  maximum stock minus usable physical stock, rounded up to whole order packs; products without a maximum use twice the
  minimum as their target. The reorder list can be filtered by product, supplier, category and item type and exported
  as a customized list. Low-stock notices continue to trigger when products cross below their minimum.
- **Product status:** the product editor and import template use Active, Inactive and Discontinued; legacy Blocked
  products display as Inactive.
- **Retail + Wholesale reporting:** supported side-specific reports can be run for Retail + Wholesale together when
  the system is in both-side edition and the signed-in user is permitted on both sides. Rows, summaries and export
  sections identify their Retail or Wholesale source. Shared inventory reports remain single/shared.
- Verified: `npm test` (404 passed), `npm run typecheck`, `npm run build`, and targeted ESLint (no errors; three
  React Fast Refresh warnings in `NetProfit.tsx`).

## Release 2026.11.07-R29 - supplier credit at stock receiving

- **Receive stock:** adds **Credit** under **Paid by**. Selecting it sets the amount paid now to zero and adds the full
  purchase amount to the supplier balance; record the later payment from **Suppliers → Pay**. Partial payments remain
  available with Cash, Mobile Money or Bank.
- Verified: `npm test` (403 passed), `npm run typecheck`, `npm run build`, and ESLint on `Purchases.tsx`.

## Release 2026.11.07-R28 - audit trail opens affected records

- **Audit trail navigation:** clicking an audit summary opens the page for the affected record and opens its product/batch,
  sale receipt, purchase, customer, supplier, expense or stocktake details where available. Related sale, purchase,
  payment and stocktake-line IDs are resolved to their parent record. Deleted or unavailable records show an error.
- **Audit details:** a separate **Details** action keeps the readable audit description available without navigating.
- Verified: `npm test` (403 passed), `npm run typecheck`, and `npm run build`. Targeted ESLint passed for the navigation
  files; `Settings.tsx` has a pre-existing unused `sideFilter` error, suppressed only while lint-checking its new code.

## Release 2026.11.07-R27 - live till count and inventory item types

- **Tills connected:** signed-in devices register and check in automatically. The dashboard counts devices seen in the
  last two minutes, whether or not they have completed a sale; device records are private and shared across Retail and
  Wholesale. Removed the Cashiers dashboard card as requested.
- **Inventory report:** category filtering now uses the product type/class (OTC medicines, prescription medicines,
  controlled medicines, medical supplies, devices, cosmetics and other items), rather than the user-created product
  category.
- **Audit trail:** audit entries are clickable and open a readable details view.
- Verified: `npm test` (403 passed), `npm run typecheck`, `npm run build`, and targeted ESLint (no errors; two existing
  React Hook dependency warnings in AppShell.tsx).

## Release 2026.11.07-R26 - category inventory and dashboard sales counts

- **Profit by product:** adds overall net profit for users with the existing net-profit permission. Shared costs are
  not attributed to individual products.
- **Dashboard:** adds today's completed receipt count, distinct cashiers and registered tills. The POS stores a
  stable per-device till ID with online and offline sales; older sales without an ID are not counted as known tills.
- **Inventory by category:** adds date-range and category filters, with opening, sold and closing quantities per
  batch, expiry, status, value at buying and value at selling.
- Verified: `npm test` (401 passed), `npm run typecheck`, and `npm run build`.

## Release 2026.11.07-R25 - batch-by-batch POS selection and clearer sign-out settings

- **POS batch selection:** selecting a product with multiple active batches opens the batch chooser. It displays each
  batch's available quantity and expiry; the cashier can split the sale across batches. Product cards also show each
  batch's remaining quantity.
- **Automatic sign-out setting:** moved to its own **Settings → Security & sign-out** tab, separate from Business.
  The timeout is a system-wide setting shared by Retail and Wholesale.
- Verified: `npm test` (400 passed), `npm run typecheck`, and `npm run build`. Targeted ESLint reports one pre-existing
  unused `sideFilter` declaration in `src/components/Settings.tsx`.

## Release 2026.11.07-R24 - editable reorder list and automatic sign-out

- **Reorder list editing:** product managers can save an order quantity and choose an order unit from the product's
  purchase, selling or base units. The quantity is stored in base units; users permitted to change prices can also
  edit cost per selected order unit. Estimated order cost updates accordingly.
- **Automatic sign-out:** Settings → Business now sets an inactivity timeout (15 minutes by default, configurable from
  1 to 1,440 minutes). R42 changes refresh behavior: reloading no longer clears the current sign-in; explicit sign-out
  and inactivity timeout remain.
- Verified: `npm test` (400 passed), `npm run typecheck`, and `npm run build`. Targeted ESLint reports one pre-existing
  unused `sideFilter` declaration in `src/components/Settings.tsx`.

## Release 2026.11.07-R23 - no freezing on print, sales by user, clickable reports

- **Freeze fixed.** Invoice, delivery note, receipt and report "Print" used to open a pop-up window that printed itself;
  in the installed app that window could sit hidden behind the main window with its print dialog open, freezing the
  system. Now they open in a **preview inside the app** with **Print / Save PDF**; printing runs in a hidden frame of the
  same window, Esc closes only the preview, and the keyboard returns to the app after printing.
- **Sales by user** (Reports → Sales): receipts, items, sales, share %, average sale, per working day, discounts, gross
  profit, unpaid and voided per user, ranked. Cards: Top performer, Most receipts, Biggest average sale, Total sales.
  Tap a user to see their receipts (Sales transactions now filters by "Served by").
- **Everything in Reports is clickable**: every card opens its report (or jumps to the rows); every row opens the
  linked report (e.g. a day → that day's receipts, a staff row → Sales by user, a receipt → the customer statement)
  or, when there is no link, a details window with all its values.
- Verified: `npm test` 408 checks, browser runs (R23 print/preview + reports, R22, R21, R19), R6 → R23 upgrade.

## Release 2026.11.06-R22 - Retail and Wholesale restrictions set separately

- Restrictions are kept per side: a **Retail** list and a **Wholesale** list for each staff member and administrator.
- **Works in → Retail only** shows only Retail restrictions; **Wholesale only** only Wholesale; **Retail + Wholesale** both,
  one after the other. Each item says its side, e.g. *Block: Void sales (Retail)*. Search covers both ("void retail").
- The server applies the list of the side being used. Until a Wholesale list is saved, Wholesale uses the Retail one.
  Works in, staff management, backups and network stay the same for both sides.
- Verified: `npm test` 408 checks, browser runs (R22 restrictions, R21, R20, R19), R6 → R22 upgrade.

## Release 2026.11.06-R21 - Main admin, plain audit, linked reports, pack units, steadier install

- **Main admin** (menu): Retail & Wholesale, Updates & install, Test data & fresh start, and **Access**, where the main
  administrator ticks which other administrators or staff may use each page (server enforced). Choosing Retail only /
  Wholesale only, erasing everything, restricting administrators and handing over stay with the main administrator.
- In a Retail only or Wholesale only system, **Use Retail / Use Wholesale** are hidden from Restrictions and ignored.
- **Audit trail in plain words**: "Changed product Panadol 500mg - Selling price: UGX 1,000 → UGX 900"; linked records
  by name (category, supplier), not codes. Same text in the export and the Audit report.
- **Reports** refresh by themselves (on return to the window and when stock changes). Dashboard tiles open the matching
  report (sales, profit, cash-up, debtors, creditors, stock value, reorder, expiry). Debtors open the customer statement,
  creditors open the supplier's purchases, expense categories open their entries.
- **Receive stock**: each line shows the product's pack units (purchase pack, selling pack, loose units), **+ Other pack**
  for one delivery, and **Change pack sizes** (saved to the product). Stock (base units) stays; cost and price per pack
  follow the new size on the delivery, in Products, the POS and Wholesale. Products form does the same when pack sizes
  change and prices are left alone.
- **Install on another computer**: the installer uses the libraries in the full package (no internet needed), opens the
  Node.js download page when Node.js is missing, warns about synced/Downloads folders; the desktop shortcut finds Node.js
  directly; a supervisor restarts the server after an unexpected error. See MOVE_TO_NEW_COMPUTER.txt.
- Shorter words on tabs, cards, hints and messages.
- Verified: `npm test` 395 checks, browser runs, fresh install from the full package, R6 → R21 upgrade.

## Release 2026.11.06-R20 - one inventory, no duplicate categories, backups you control, reorder alerts

- **One inventory for Retail and Wholesale.** Products, stock batches, categories, suppliers, stock movements and
  stocktakes are shared: stock bought or sold on either side is seen on both. **Selling prices are separate**: a price
  (and box price) changed in Wholesale is a Wholesale price; Retail keeps its own. Until Wholesale sets one it uses the
  Retail "wholesale price", else the Retail price. Sales, customers, purchases, expenses, books, settings and every
  report except stock stay separate per side. Stock movements record which side made them.
- **Upgrade:** Wholesale stock kept separately by R13-R19 is joined into the shared stock once, when the server starts:
  products with the same name and strength are joined (stock added together, the Wholesale price kept as the Wholesale
  price); other products, batches and movements are added; Wholesale sale and purchase lines are pointed at the joined
  products and suppliers. Safe to run again (nothing is added twice).
- **Duplicate product categories** are merged on start (the one used by the most products is kept; products are
  moved to it). A category with the same name (any capitals or spaces) cannot be added again; renaming to an existing
  name is refused. The Products screen also never lists a name twice.
- **Automatic backup** (Settings → Backups → Automatic backup): choose the time (one time for the whole system), choose
  the **folder** on the server computer with a folder browser (USB drive, second disk, OneDrive/Google Drive; Retail and
  Wholesale each get a sub-folder; if the folder cannot be reached the backup goes to the default folder and you are
  told), **Back up now**, and **notifications** when the backup time is reached and when the backup has finished (or
  failed). Optional Windows pop-ups (Turn on notifications).
- **Main administrator only:** Settings → Retail & Wholesale, Updates & install (and the Update ready pop-up), and Test
  data & fresh start - in the app and on the server. "Install updates" is no longer a separate administrator restriction.
- **Low stock pop-up:** whenever a product falls to or below its minimum stock (or runs out), everyone who can see stock
  gets a message (and a Windows pop-up if turned on, in Settings → Appearance). Clicking the pop-up opens the
  **Reorder list** in Reports, which is made from the current stock every time and now shows Category and Status (Low /
  Out of stock) with the suggested order quantity and estimated cost. The Dashboard reorder card refreshes by itself.
- Verified: `npm test` 368 checks (38 new), browser run for R20 (7 steps), R19 → R20 stock-joining test (13 checks),
  earlier browser runs, R6 → R20 upgrade.

## Release 2026.11.02-R19 - who works in Retail, Wholesale or both

- **Restrictions → Works in**: Retail only, Wholesale only, or Retail + Wholesale for each staff member and each
  administrator (shown when the system is Retail + Wholesale). New rights **Use Retail** (staff) and **Use Retail**
  (administrators) next to **Use Wholesale**.
- A person on one side always opens there and sees no switch. Switching to the other side does not work - not from
  the switch, not by changing the device, not from another computer: the server answers from their own side and refuses
  to save anything on the blocked one.
- Nobody can be blocked from both sides (refused with a clear message), and in a Retail only or Wholesale only system
  that side must stay allowed. The main administrator is never restricted.
- Verified: `npm test` 330 checks (17 new), browser run for R19 (19 steps), all earlier runs, R6 → R19 upgrade.


## Release 2026.11.02-R18 - new features added to Restrictions

- **Staff restrictions** (Settings → Staff & access → Restrictions, searchable):
  - **See net profit** - new, blocked unless allowed (also needs "View profits & costs" and "View expense records").
    The Accountant job title allows it.
  - **Add expense categories** - the + beside Category when recording an expense (allowed unless blocked).
  - **Download or print reports** - now also hides the Download / print button everywhere.
  - **Use Wholesale** - as before; job-title presets no longer allow it by themselves.
- **Administrator restrictions** (main administrator only):
  - **See net profit** - hides the net profit card, the Net profit report and Profit & Loss in Accounting.
  - **Letterhead & report templates** - logo, letterhead position and uploaded templates (separate from business settings).
- The server enforces every one of these, not just the screens.
- One-time check: staff who were allowed Wholesale through a job-title preset (R13-R16) are blocked again; allow
  Wholesale per person in Restrictions if they should have it.
- Locking the system to Retail / Wholesale / both stays with the main administrator only.
- Verified: `npm test` 313 checks (16 new), browser runs, R6 → R18 upgrade.


## Release 2026.11.02-R17 - lock to Retail, Wholesale or both

- **Settings → Retail & Wholesale → Use this system as**: **Retail only**, **Wholesale only** or **Retail + Wholesale**.
  Only the main administrator can change it (other administrators see it read-only; the server refuses them too).
- **Wholesale only**: every device and every staff member works on Wholesale, with the amber Wholesale marker and no
  switch. **Retail only**: Wholesale is hidden everywhere. Data on the hidden side is kept and comes back if chosen again.
- Devices on the wrong side move over by themselves (they can read from the allowed side), but nothing is ever written to
  a side the device did not ask for, so offline sales always go to the side they were made in.
- Replaces the old "Turn on Wholesale" tick box (existing systems with Wholesale on become Retail + Wholesale).
- Settings stays on the same tab after switching sides.
- Verified: `npm test` 297 checks (11 new), browser run for R17 (18 steps), all earlier runs, R6 → R17 upgrade.


## Release 2026.11.02-R16 - all reports in Reports, printed by, letterhead position

- **Every report in Reports.** New: Sales by category (also by kind of item and by staff), VAT summary, Customer
  statement (one customer, running balance), Stocktake results, Creditors (what you owe, by age), Customer payments
  received, Supplier payments, Balance sheet, Trial balance, Audit trail and Closed days - next to Net profit, sales,
  stock, purchases, expenses and debtors. Accounting and admin reports show only to administrators allowed to see them.
- **Proper report format.** Every download (PDF, Word, Excel) and the new **Print on headed paper** carry the logo,
  business name, address, phone, email and TIN (or your uploaded template), and **Printed by <name> (<role>) on
  <date, time>** - on every PDF page - plus a signature line. The button is now called **Download / print**.
- **Letterhead position**: Settings → Reports & letterhead → Left, Centre or Right, with a live preview. Used on
  reports, invoices and delivery notes; uploaded header pictures follow it too.
- **New expense categories**: the + beside Category in Record expense adds one for everyone (per Retail / Wholesale).
- **Windows reload themselves after an update** (any device), so new screens appear without pressing refresh. If a
  sale is open, a bar asks to reload when it is done.
- Verified: `npm test` 286 checks, browser runs, R6 → R16 upgrade.


## Release 2026.11.02-R15 - net profit report and chart

- **Net profit on the Dashboard.** A Net profit card with Today / 7 days / This month / Last month shows the path from
  sales to what is really left: Sales - Cost of goods = Gross profit - Stock losses - Expenses = **Net profit** (or net
  loss, in red), with net and gross margin and the biggest expenses.
- **Reports → Money → Net profit (Profit & Loss)** for any period: the same profit bridge, net profit by day (or by
  month for long periods), a Profit & Loss statement (discounts, cost of goods, stock losses, each expense category),
  a by-day/month table and expenses by category. Export to PDF, Excel or Word on your headed paper.
- Figures come from the books, so voided sales, edited expenses and stock write-offs are counted correctly. Purchases
  are not costs until the stock is sold. Retail and Wholesale each have their own net profit.
- Who sees it: administrators (unless costs and profits are restricted) and staff allowed both "View profits & costs"
  and "View expense records".
- Verified: `npm test` 281 checks (12 new: net = gross - losses - expenses, matches the books, an expense lowers net by
  exactly its amount, staff blocked), browser runs, R6 → R15 upgrade.


## Release 2026.11.02-R14 - instant update detection, bulk wholesale selling, smoother switch

- **Updates found the moment they are downloaded.** The main computer watches Downloads, Desktop, Documents, OneDrive
  and WhatsApp folders. When a browser finishes downloading `Pharmacy_Manager_update_<version>.zip`, it is copied and
  checked within seconds, and administrators get a **New version ready** message with **Install now** (backup and
  tests still run first). Full check a few seconds after start and every 2 minutes; online link every 30 minutes.
- **Wholesale sells in bulk and in small quantities.** Each product can be sold by the whole purchase pack (box,
  carton), by the selling unit (strip, bottle) or loose. Wholesale opens on the whole pack; Retail on the selling unit.
  **Price per whole box/carton** can be set on the product (staff without price rights are held to it). Stock shows
  in packs too. Large quantities take stock across batches, first expiry first.
- **Same look as Retail.** Wholesale keeps the Retail design; only an amber strip at the top, an amber **Wholesale**
  marker and the amber side of the switch show the mode.
- **Better switching.** One sliding Retail | Wholesale switch (or Alt+W). It switches instantly without reloading,
  stays on the same page, and asks first if a sale is open.
- **Search in Restrictions** (staff and administrators), with All / Blocked / Allowed filters.
- Verified: `npm test` 269 checks; browser runs for R14 (16 steps), update detection, all earlier runs; 300 mixed
  Retail/Wholesale requests at once with no mixing; R6 → R14 upgrade.


## Release 2026.11.02-R13 - supplies & devices, Retail / Wholesale, headed paper

- **Any kind of item.** Products have a kind: Medicine, Medical supply, Device or equipment, Cosmetic or personal care,
  Other. Non-medicines hide medicine-only fields (generic name, dosage form, OTC/POM, controlled) and get sensible units
  (piece, pair, set, kit, roll, dozen, litre...). **Track batches & expiry dates** can be switched off per product (e.g.
  wheelchairs): deliveries then need no batch or dates and stock is one running total. New categories: Gloves & PPE,
  Sanitizers & Disinfectants, Dressings & Bandages, Syringes & Consumables, Diagnostics & Test Kits, Mobility Aids,
  Medical Equipment. POS has **Medicines** and **Supplies & devices** chips; Products can be filtered by kind; Excel
  import reads "Item Type" and "Track Expiry".
- **Retail / Wholesale switch** (top of the screen). Turn it on in **Settings → Retail & Wholesale**. Wholesale is a
  separate copy of the system with its own stock, prices, customers, sales, purchases, expenses, books, settings and
  backups (data/wholesale). It starts with **every Retail setting**, the chart of accounts and categories; **Copy from
  Retail** brings products (priced at the Retail wholesale price, no stock), suppliers and later setting changes. Staff
  sign in once; administrators can use Wholesale (main administrator can restrict), staff only when allowed
  ("Use Wholesale" in Restrictions). Wholesale shows a purple band. Offline selling works in both, each with its own queue.
- **Business customers**: contact person, TIN and licence / NDA number.
- **A4 invoice and delivery note** from any sale (Invoice / Delivery note buttons), on the headed paper, with due date
  from the customer's credit days or the invoice terms.
- **Company headed paper for reports.** **Settings → Reports & letterhead**: one business logo for all devices, website,
  built-in letterheads (Classic, Centred, Colour banner, Plain) and **upload your own templates**: a full A4 letterhead
  (PDF, PNG or JPG; reports print inside the margins you set) or a header and footer picture. Choose the default; each
  Export menu can pick another. PDF, Word and Excel downloads carry the details.
- Verified: `npm test` 262 checks (45 new), new browser run (13 steps) plus all earlier runs; R6 → R13 upgrade.


## Release 2026.11.01-R12 - finds updates by itself

- **Automatic update search.** A minute after start and every 30 minutes the main computer looks in Downloads, Desktop
  and Documents of every Windows user (also OneDrive and WhatsApp download folders) for
  `Pharmacy_Manager_update_<version>.zip`. A file newer than the running version is copied to the updates folder and
  **Update ready** appears for administrators. Older or already installed files are ignored and marked as such.
  **Settings → Updates & install → Check now** searches at once. Installing is still one click (with all checks).
- **Online update link** (optional, same screen): a link to a small JSON file
  `{"version":"2026.11.01-R12","url":"https://…/Pharmacy_Manager_update_2026.11.01-R12.zip","notes":"…"}` or straight to
  the zip. Newer versions download by themselves. Publish it once and every pharmacy using the system finds it.
- **Sleep button**: if R11 could not restore it silently, R12 asks Windows for permission once by itself on the main
  computer. The **Restore Sleep button** button stays in Network & VPN.
- Includes all of R11 (Sleep button back, stay-on when locked, shorter wording, short dashes).
- Verified: `npm test` 217 checks (6 new: newer zip found, older/other zips ignored, online download once, staff blocked).


## Release 2026.11.01-R11 - Sleep button back, shorter wording

- **Sleep button restored.** R9 switched off Sleep. R11 puts back the Windows defaults: Sleep button and power button
  put the computer to sleep, and Sleep / Hibernate are back in the Start menu. Done automatically when the server runs
  as the start-at-boot task; otherwise click **Settings → Network & VPN → Restore Sleep button** (or run
  `RESTORE_SLEEP_BUTTON.cmd`) on the main computer.
- **Tills keep working when the computer locks itself.** While Pharmacy Manager runs it holds Windows "power requests",
  so the computer does not fall asleep on its own - also on newer laptops (Modern Standby) - while the screen still
  turns off and locks. The setup also keeps Wi-Fi on when the screen is off. If someone presses Sleep, tills keep
  selling offline (R9) and send sales when it wakes.
- **Shorter wording** on every screen, hints, messages and restriction names. **Long dashes** replaced with short ones.
- Verified: `npm test` 211 checks, all browser runs (sales, offline, purchases, sale editor, scrolling, every screen).


## Release 2026.10.27-R10 - correct posted sales, date locks, more restrictions

**Edit a posted sale** (POS → Sales history → **Edit**): opens the whole sale. Change quantities and units, prices,
add or remove items, the discount, the payments (method, amount, reference), the customer, the prescriber and note.
A reason is required. The receipt number and time stay the same; the old items go back to stock, the corrected items
are taken (earliest expiry first, starting with the batches the sale used), the customer's balance and the accounts are
corrected on the sale's own date, and the change (before → after, with the reason) goes into the Audit Trail.
Debt payments the customer already made against the sale are kept; the sale cannot be reduced below them. Selling more
than is in stock is refused, as at the POS. **Void** stays in the list and inside the editor (*Void whole sale*).

**Restrictions** (Settings → Staff & access → Restrictions), all **blocked for staff unless you allow them**, for every
job title - Dispenser, Cashier, Pharmacist, Store keeper, Accountant, Receptionist, Nurse:
- *Edit & correct posted sales* - without it, staff with "Edit existing records" can only change the customer/note.
- *Void sales*.
- *Record or change entries on earlier dates* (see Date locks).
- Price changes inside an edit still need *Change prices & give discounts* (keeping the original price is allowed).
Administrators: both edit and void follow *void sales or expenses*; earlier dates follow the new administrator
restriction *Work on earlier dates*, which the main administrator can block.

**Date locks** (Settings → Business → Date locks):
- *Block future dates* (on by default): nothing dated after today (expenses; manufacturing dates on purchases).
- *Lock earlier dates* (on by default) with *Days back allowed for everyone* (default 0 = today only): back-dated
  expenses, and editing or voiding sales, purchases and expenses from earlier days, need the right to work on earlier dates.
- *Books closed up to and including* (optional date): nothing on or before it can be added, changed or voided by anyone.
  Only administrators who may change settings can set or remove it.
- Sales made offline on tills keep their real time and are still accepted when they arrive.

**No selling at zero**: unchanged rule, re-checked - out-of-stock items cannot be added at the POS or in the sale editor,
quantities above stock stop payment, and the server refuses it.

Verified: `npm test` 211 checks (26 new: sale correction with credit and debt payments, accounts and stock after edits,
staff edit/void rights, original-price rule, date locks for staff/admins/closed books, future manufacturing dates),
browser run of the sale editor, zero stock, restrictions and date-lock settings.


## Release 2026.10.27-R9 - keep working when the main computer is off or asleep

**A. Tills can reopen the system while the main computer is off.** Settings → Network & VPN → **Turn on secure address**
gives the main computer a secure Tailscale address, `https://<computer>.<your-tailnet>.ts.net/`. Browsers keep a full
offline copy of an app only when it comes from an https address, so a till opened through it (Tailscale switched on,
signed in once, ideally installed as an app) can be closed, restarted and opened again while the main computer is off,
and goes straight to the Point of Sale. The first time, Tailscale may ask you to allow HTTPS for your network on its
website (one click; the link opens by itself). The plain Wi-Fi address keeps working as before.

**B. More work offline** (on any till that has the system open, or opens it through the secure address):
- **POS → Stock & prices**: every product with price, OTC/POM, stock, batches and expiry dates, with a *Sell* button.
- **POS → Sales on this device**: the sales and payments made offline that are waiting to be sent, with **reprint**.
- **Customers**: the balances last seen, and **Receive** a debt payment (receipt OFFP-…). Sent automatically later,
  each once. If the customer had meanwhile paid elsewhere, the extra is kept as an advance (new account 2200 Customer
  Deposits & Advances) and flagged, instead of being lost.
- The menu dims the screens that need the main computer and marks POS and Customers *offline OK*.
- Purchases, stock changes, expenses, reports and accounting still need the main computer (two devices changing them
  at once would clash).

**C. Sleep and power buttons on the main computer.** The setup (Settings → Network & VPN → *Set up start-at-boot &
no-sleep*, or `SETUP_AUTO_START.cmd`) now also removes **Sleep** and **Hibernate** from the Start menu, makes the
**Sleep button do nothing**, sets the **power button to shut down properly**, and turns off hibernation/fast startup.
Computers set up with R7 - R8 show *Run setup again (protect power buttons)*. Network & VPN shows the status.

Verified: `npm test` 185 checks (12 new: offline payments incl. duplicates and advances, secure address on/off and
permissions), browser run with the server switched off: stock lookup, offline sale and reprint, offline customer
payment, reopening the app, and automatic sending when it is back.


## Release 2026.10.27-R8.3 - the page follows your click

- **POS**: on laptops, tablets and phones (where *Current sale* sits below the products), tapping a product scrolls
  straight to the Current sale and briefly highlights the item added. **Add more items** (top of Current sale) goes
  back to the search box. On wide screens the sale panel is already beside the products, so nothing moves and the
  search box stays ready for the next barcode.
- **Reports**: on small screens, choosing a report scrolls to it. **Stocktake**: opening a count starts at the top.
- **Receive stock / Edit purchase**: a new or reopened line is scrolled into view.


## Release 2026.10.27-R8.2 - expiry bell number clears after viewing

- The number on the expiry bell counts only **new** alerts. Opening the list (clicking the bell, or the daily pop-up)
  clears it. It comes back when another batch comes within the alert window or a batch expires. The full list is
  always available by clicking the bell. Remembered for each person on each device.


## Release 2026.10.27-R8.1 - two initials, expiry bell always on

- The account button (top right) shows **two initials** - first and last name (e.g. GN for Grace Namuli).
- The **expiry bell** stays in the top bar for every signed-in person, with the number of batches expired or expiring
  soon, even when the daily pop-up is switched off in Settings → Business. Clicking it opens the list. The automatic
  daily pop-up still opens only for administrators and staff who manage stock.
- Includes all of R8 and R7.


## Release 2026.10.27-R8 - purchase lines fold into summary rows

- **Receive stock / Edit purchase**: when you click **Add another line**, every finished line folds into a single
  summary row - line number, product, batch, expiry, quantity × cost (and base units), line total - with **Edit** and
  remove buttons. The new line opens below with the product search ready, so a long delivery from one supplier stays
  visible on one screen. Click a summary row (or Edit) to change it; the other finished lines fold back.
  A line with something missing (batch, dates, quantity, cost) stays open and says why. **Done** folds a line yourself;
  **Fold finished lines / Open all lines** above the list. Editing a saved purchase opens with its lines folded.
  A running count and total of lines is shown above the list.
- Includes all of R7; install over R6 or R7 with Settings → Updates & install.
- Verified: `npm test` 173 checks, type check and lint clean, browser run of multi-line entry, editing a folded line,
  saving, and reopening a saved purchase.


## Release 2026.10.27-R7 - receipts, price lock, editing purchases & expenses, credit at POS, offline tills

Install over R6 with **Settings → Updates & install → Upload update file → Install update**. Then, once, on the
main computer: **Settings → Network & VPN → Set up start-at-boot & no-sleep** (or double-click `SETUP_AUTO_START.cmd`).

**Receipts**
- Receipts print the **customer's name, tel, email and address** (from the customer record, or typed at the POS for a
  walk-in under *Add customer details for the receipt*). On screen, PDF and the 80 mm print-out.
- **Edit receipt** (on the receipt after a sale, and on any reprint from Sales history): change the customer details,
  the item names as printed, add **directions** (e.g. "1 capsule 3 times a day"), the note, the prescriber and the
  footer, then print or save the PDF. Changes are saved with the sale. Quantities, prices and payments cannot change.
  Staff can edit the receipts of their own sales on the same day; older ones need "Edit existing records".

**Prices locked for staff**
- Dispensers and other staff **cannot change selling prices or give discounts** (POS price box locked, discount box
  hidden, product prices locked in Products, purchase lines do not change POS prices). Enforced on the server.
- New restriction default: *Change prices & give discounts at POS* is **blocked unless an administrator allows it** for a
  person (Settings → Staff & access → Restrictions → untick). On upgrade it is blocked once for every existing staff
  account, because R6 job-title presets had allowed it. The *Pharmacist* job title allows it.

**Purchases**
- **View and edit purchases** after they were entered: quantities, costs, batches, dates, add/remove lines, supplier,
  invoice number, amount paid on receipt. Stock, supplier balance and the accounts are corrected (old entries reversed,
  new ones posted on the purchase date) and the change is in the Audit Trail; edited purchases are marked *edited*.
  A batch can never be reduced below what has already been sold from it.
- New restriction **Receive & edit purchases** (blocked for staff unless allowed). Staff who may *View purchase reports*
  can open the Purchases page read-only. Paying suppliers stays with administrators.
- **Reports → Purchases**: filter by **supplier**, totals for that supplier, and **Edit** on every row.

**Expenses**
- **Edit** a posted expense (category, amount, method, date, description, reference) on the Expenses page or in
  **Reports → Expenses**, which now filters by **category** (export shows the category). Accounts follow the edit.

**Accounting**: **Financial year** filter (FY 2026/27 etc.) plus *This FY* / *Last FY* buttons, also in Reports. The year
starts in July by default (Uganda); change it in Settings → Business → *Financial year starts in*.

**Point of Sale**
- **Sell by type**: OTC, POM / Rx, Controlled, plus a category list; the products of that group are listed to tap.
- **Sell on credit**: in Take payment choose the customer (or add one with the + person button) and *Whole amount on
  credit* or a part payment. The balance goes straight to **Customers → Credit customers**. Credit limits are checked.
- **More than one batch**: if the first batch runs out the next one is added automatically (earliest expiry first);
  **Choose batches** lets you pick the batches and quantities yourself. Empty and expired batches cannot be sold.
- A till that loses its answer from the server and retries never records the same sale twice.

**Dashboard**: **Money received by payment method** - Cash, Mobile Money, Bank and Card for today, 7 days or this month
(sales paid plus customer debts collected), with a share bar and a day-by-day stacked chart.

**Backups**: automatic backup **every day at 8:00 PM** (time adjustable in Settings → Business). If the computer was off
at 8 PM, a catch-up copy is saved as soon as it starts. Keeps the last 30.

**One network address**: Settings → Network & VPN now shows **one main Wi-Fi address** to use on every device. The
several links in R6 were the same computer seen through different adapters (Wi-Fi, cable, VirtualBox, Hyper-V/WSL,
VPN). Virtual adapters are ignored; an administrator can pick a different main address if needed.

**Keep working when the main computer's screen locks or it goes off**
- While Pharmacy Manager runs, the main computer no longer goes to sleep; the screen may still turn off and lock and
  the tills keep working. `SETUP_AUTO_START.cmd` (or the button in Network & VPN) also starts the server when Windows
  starts - before anyone signs in - restarts it if it stops, and stops sleep/hibernate and lid-close sleep while plugged in.
- **Offline selling**: every open till keeps a copy of products, stock, customers and receipt settings. If the main
  computer goes off, the till shows a banner and keeps selling at the POS (receipts numbered OFF-…); stock on that till
  is reduced as it sells. When the main computer is back the sales are sent automatically with their original time,
  each one once, and stock and accounts update. If two tills sold the last packets of the same batch, stock is set to
  zero (never negative) and the sale is flagged "made offline - check" in Sales history. Only the POS works offline;
  keep the till's window open (a device opened from scratch while the main computer is off works only where the
  browser kept the app, e.g. the main computer or an installed app).

**No negative stock**: negative quantities, prices, costs, counts and credit limits are refused everywhere (screens and
server); selling with zero stock is refused.

**Verified**: `npm test` 173 checks (52 new for R7), type check and lint clean, browser run of every R7 screen
(18 checks, including switching the server off and on during selling), and an R6 → R7 in-app update with R6 data.


## Release 2026.10.25-R6 - phones, system name, cashiers, daily expiry alert

- **Daily expiry alert**: the first time each day the system is opened, a pop-up lists every batch in stock that has
  expired or expires within 60 days (2 months; adjustable in Settings → Business), soonest first, with quantities.
  A bell in the top bar shows the count and reopens the list. "Also notify me on this device" adds a desktop/phone
  notification where the browser allows it (main computer, installed app).
- **Job titles and cashiers**: when adding staff, choose Cashier, Dispenser, Pharmacist, Store keeper, Accountant,
  Receptionist, Nurse or type any title. Each title starts with sensible restrictions (e.g. a cashier sells and takes
  payments only), which can still be changed per person. New restriction "Sell at the POS" (store keepers etc.).
- **System name**: Settings → Business → System name renames the software everywhere (menu, sign-in screen, browser
  tab, installed-app name, reports, backups). Default "Pharmacy Manager".
- **iPhone, iPad and Android**: phone-sized layout checked; "Add to this phone's home screen" button on the sign-in
  screen with Safari/Chrome steps; home-screen app support for iOS; a "Phone cannot connect?" checklist in
  Settings → Network & VPN (http:// and :4174, same Wi-Fi, Tailscale app, iPhone Local Network permission, firewall).
- **WhatsApp**: both Nayotec Solutions numbers are shown as Call/WhatsApp, with WhatsApp buttons in About & support.
- Verified: `npm test` 121 checks (7 new), type check and lint clean, browser run on desktop and iPhone-size screen.


## Release 2026.10.25-R5 - OTC categories, fresh start, colour themes, Excel backups

- **OTC / prescription-only categories**: each category is OTC, Rx or Mixed (Products & Stock → Categories). Choosing an
  OTC or Rx category sets the product's medicine type; *Apply to products* updates existing products; the product
  list filters by OTC / Rx and shows the type on every row and in exports. Standard categories are pre-classified.
- **Remove test data / start fresh** (Settings → Test data & fresh start): removes every DEMO record with its stock,
  payments and accounting lines (real records untouched, books stay balanced), or - main administrator, with
  password - erases all business records while keeping staff, settings, categories and accounts. Safety copy first.
- **Phone numbers spaced automatically**: +256 778 453 970 (also 2 numbers separated by /), on screen and on the
  server for imports; existing numbers are tidied once. Searching by 0778… still finds them.
- **Colour themes**: 8 themes plus any custom colour, per device or for all devices; also used on PDF/Word reports.
- **Excel backups**: the backup is now one readable Excel workbook (sheet per record type, Read me sheet). Restore
  accepts that .xlsx, older .json backups, and the automatic daily backups (now listed with a Restore button).
- **Nayotec Solutions** credit and contacts: footer of every screen, sign-in screen, Settings → About & support
  (email, call, WhatsApp), PDF/Word report footers and receipts.
- Verified: `npm test` 114 checks (17 new), type check and lint clean, browser run of each new screen including an
  Excel backup → remove → restore round trip.


## Release 2026.10.25-R4 - Tailscale sign-in, main administrator, install after upload

- **Tailscale VPN sign-in from the app** (Settings → Network & VPN, and a *Network & Tailscale VPN* button on the
  first-time setup / sign-in screen of the main computer). Shows whether Tailscale is installed, signed in or off;
  **Sign in to Tailscale** opens the Tailscale sign-in page and the screen updates by itself. Once connected it shows
  this computer's Tailscale IP and app address, the device you are using, and every device on the Tailscale network
  with its own Tailscale IP and online status. Also: Connect, Switch account, Sign out, and a Download link when
  Tailscale is missing. Uses the official `tailscale` command; nothing else is contacted.
- **Main administrator and administrator restrictions.** The account created at first-time setup is the main
  administrator (existing databases: the earliest administrator account). Only the main administrator can create,
  promote, change, reset or delete administrators, and can block 12 areas for other administrators (staff, settings,
  backups, network, updates, purchases, accounting, audit, voids, day closing, deleting, costs & profits).
  Enforced on the server, not just hidden. Ownership can be handed over (password required).
- **Install update straight after uploading.** Uploading shows a progress bar, checks the file automatically and then
  shows a green **Install update** panel. Install is no longer greyed out before Check (it checks first itself).
  Update files with names like `Pharmacy update (1).zip` are accepted.
- Verified: `npm test` - 97 business checks (25 new: main administrator rules, administrator restrictions, ownership
  hand-over, Tailscale status / sign-in link / device list), type check and lint clean, and a browser run of the
  Tailscale sign-in, restricted-administrator and upload-then-install screens.
- Install this release with the in-app updater (Settings → Updates & install → Upload update file → Install update).


## Release 2026.10.25-R3 - in-app updates and Install app

- **Settings → Updates & install** (administrators): an `updates` folder inside the installation. Copy an update
  .zip there (or click **Upload update file** from any device), click **Check**, then **Install update**.
  The updater backs up the database, prepares the new version in a separate staging folder, runs the type check,
  the 72-check business self-test and the build there, and only then backs up the current program, copies in the
  new files and restarts the server. Screens reconnect and reload on their own. If any check fails nothing changes.
- **Previous versions**: the last 3 program versions are kept; **Roll back** restores one in a click.
- **"Update ready"** button in the top bar when a file is waiting in the updates folder.
- **Install app** button (top bar and Settings) to add Pharmacy Manager as its own window with a desktop/taskbar icon.
- `npm run make-update` creates a small (~0.6 MB) update package without libraries or data.
- Verified: updater test (14 checks incl. a deliberately broken update being rejected with no change, data and
  sign-ins surviving the restart, rollback) and a browser run of Check → Install → restart → reload.
- First time only: install this release the usual way (APPLY_REFRESH_TO_EXISTING_INSTALL.cmd or ONE_TIME_INSTALL.cmd),
  because older versions do not contain the updater. All later updates can be installed from inside the app.

## Release 2026.10.25 (R2) - full review, fixes and redesign

### How this release was verified
- `npm run typecheck`: 0 errors (previously 9 errors, which made `ONE_TIME_INSTALL.cmd` fail at step 3).
- `npm run lint`: 0 errors (previously 228).
- `npm run selftest`: 72 automated business checks on a temporary database - setup, staff restrictions, products,
  purchases, POS (cash, credit, mobile money, Rx, price control, overselling), debt payments, voids, expenses,
  supplier payments, batches, disposal, stocktake adjustments, day closing, double-entry balance, backups,
  restore and crash recovery. The installer and refresh scripts now run this automatically.
- Browser end-to-end test of every screen as administrator and as dispenser (25 scenarios, no console errors).
- Upgrade test: a database created by the previous version opens correctly; old logins, sales, balances work.
- Load test with ~1 year of data (200,000 records, 49 MB): a sale is saved in about 5 ms (previously 1.7 s);
  a screen loads in 20-130 ms (previously every query downloaded the entire 51 MB database).

### Critical fixes
- **Dispenser restrictions were inverted.** Settings stores "Block" = true but the server treated true as
  "allowed": unrestricted dispensers were blocked from customers/sales/expenses and blocked features became allowed.
  Both sides now use the same rule (anything not blocked is allowed; administrators are never restricted).
- **Performance.** Every query used to download the whole database to the browser and joins were quadratic;
  every save rewrote the whole file. Queries now run on the host with permissions applied there, and saves are
  appended to `data\pharmacy-manager.log`, which is merged into the JSON file automatically.
- **Crash safety.** Changes are flushed to disk per transaction; after a power cut the change log is replayed.
- **Accounting** P&L/balance sheet were computed from only the last 200 journal lines; trial balance showed
  liabilities in the debit column. Expense journals used today's date instead of the expense date.
- **Purchases** reset a product's selling price and minimum stock to 0 when the line left them blank; two lines for
  the same batch overwrote each other; the purchase line selling price was never saved.
- **POS** two cart lines on the same batch could oversell (only one deduction was saved); a sale failed when the
  first batch ran short; cash change was impossible (overpayment rejected); dispensers' "Edit sale" always failed.
- **Products** could not be given a selling price, barcode, minimum stock or shelf - new items sold at UGX 0.
- **Stocktake** "Complete" did not change stock at all.
- **Reports** dates were filtered in UTC, so sales between midnight and 3 a.m. (EAT) fell on the wrong day.
- Cost prices leaked to dispensers through the inventory-valuation permission.
- Sessions were lost whenever the server restarted; now kept (30 days idle) and dropped when an account is
  deactivated or its password reset. Sign-in is locked for 5 minutes after 8 wrong passwords.
- The last administrator can no longer be demoted, deactivated or deleted.

### New features
- Customer debt payments (oldest balance first, opening balance included) and supplier payments, with statements.
- Credit limits enforced at the POS; walk-in sales must be paid in full.
- Void a sale (stock restored, books reversed) and void an expense - administrator only, reason required.
- POS: barcode scan + Enter, quick picks, first-expiry-first-out allocation across batches, loose-unit selling
  (e.g. single tablets), cash tendered and change, split payments, prescription reference for Rx items,
  sale notes, sales history by day with receipt reprint, 80 mm receipt with TIN and batch/expiry.
- Restriction "Change selling prices at POS".
- Opening stock batches and batch status changes (quarantine, recall, expired, dispose/write-off) are journalled.
- Opening balances for cash, bank and Mobile Money.
- Mobile Money is its own account (1020); stock losses have their own account (5100).
- Automatic daily backup in `data\backups` (30 kept), plus a safety copy before any restore.
- Report centre: sales summary, transactions, profit by product, daily cash-up with opening float,
  prescription register, stock valuation, expiry, reorder list, stock movements, purchases, expenses,
  debtors ageing. PDF/Excel/Word/CSV exports carry the pharmacy name, address, TIN and logo, totals rows,
  and real numbers in Excel.
- Redesigned interface: bundled Inter font (works offline), one consistent green theme, grouped navigation,
  toasts and in-app confirmation dialogs instead of browser pop-ups, mobile layout, Change-my-password.
- Uganda defaults: UGX, Africa/Kampala business day, VAT off by default (most medicines exempt), expense
  categories (UMEME/Yaka, NWSC, NSSF, PAYE/URA, NDA/PSU licences, medical waste...), NDA registration number.

### Behaviour changes to note after upgrading
- Prescription-only items now need a prescription reference at the POS. Turn this off in
  Settings > Business if you do not want it.
- "Delete all test data" was removed: demo data now goes through real sales/purchases and is in the books.
  Load test data only on a training copy, or restore a backup taken before loading it.
- Posted sales, purchases, payments and expenses cannot be deleted; they are voided.
- Back up the whole `data` folder (it now also holds the change log, sessions and automatic backups).

### Known limits
- Not tested on the Windows target in this review (built and tested on Linux with the same Node version).
  The installer runs typecheck, self-test and build on the target and stops if anything fails.
- No EFRIS (URA e-invoicing) integration. Single pharmacy branch only.
- Stocktake compares against the stock snapshot taken when the count started; avoid selling during the count.

---

## Earlier releases

## Appearance Update Notes

Appearance and Purchase Entry Update

Changes:
- Reduced default overall application typography to 14px while retaining user-adjustable font size.
- Added Settings > Appearance & Pharmacy Logo controls for font family and font size (12-17px).
- Added pharmacy logo/DP image upload (image files up to 2 MB), preview, and remove option.
- Custom logo appears in the application sidebar.
- Font and logo preferences are stored in browser localStorage on the current device/browser. They do not automatically synchronize to other devices.
- Purchase entry input sizing is constrained to avoid overflow.

Important: Back up the current application and data before applying. Typecheck could not complete because the package's installed dependency/type definitions are incomplete in this environment. Build/runtime testing is therefore not confirmed.

---

## Design Refresh Notes

PHARMACY MANAGER - DESIGN REFRESH

Design direction
- Inspired by the leaf-green, white and charcoal visual identity visible on First Pharmacy Uganda’s website and app branding.
- This is a palette/type treatment inspiration only; the application does not use First Pharmacy’s logo or claim affiliation.
- Main palette: leaf green #8CC63E, primary green #6DA92D, deep green #2F6724, charcoal #26372A, pale green #EFF7E6, off-white #F6F9F2.
- Typography: system sans-serif stack led by Inter/Segoe UI, chosen for legibility on Windows and offline use. No web font download is required.

Included changes
- Re-themed buttons, focus rings, navigation states, cards, table headers, scroll divider and app background.
- Updated app icon SVG accent colors and browser theme color to match the new palette.
- Existing product/purchase workflow and one-time installer retained.

The production build and TypeScript check were not confirmed in this environment: available cached node_modules were incomplete (missing Vite and TypeScript type definitions). Run ONE_TIME_INSTALL.cmd on the Windows target, which runs npm ci, audit, typecheck and build, and only proceed if all checks pass.

---

## Money Fields Readability Update

MONEY FIELDS READABILITY UPDATE

Changes:
- Numeric/money inputs have a minimum width of 120px and minimum height of 44px.
- Amount text uses 16px type and tabular numerals for clearer reading.
- Total Amount display is larger and does not clip currency text.
- New Purchase item rows can scroll horizontally on smaller screens rather than squeezing fields into narrow columns.

Install/update:
1. Close Pharmacy Manager.
2. Keep a backup of data/pharmacy-manager.json and .env.
3. Extract this package into a separate folder.
4. Run APPLY_REFRESH_TO_EXISTING_INSTALL.cmd and follow its prompts.
5. Reopen Pharmacy Manager and hard-refresh the browser with Ctrl+F5 if needed.

This is a source/package change. It has not been applied to your computer from this chat.

---

## Premium Refresh Notes

PHARMACY MANAGER - PREMIUM REFRESH NOTES

WHAT'S INCLUDED
- First Pharmacy-inspired green/white visual refresh and matching app icon assets.
- Improved visual consistency for controls, cards, tables, scrollbars, focus states, and page transitions.
- Product-category initialisation for a fresh/empty category table, using standard starter categories. Existing categories are not overwritten.
- Existing local-first Windows server, Director/Dispenser role model, pharmacy modules, and installer scripts retained.

IMPORTANT VERIFICATION NOTE
- Static audit completed with 0 failures and 2 warnings.
- The warnings are expected limitations: the production build is created during installation, and static audit cannot verify live sales, purchases, stock, restore, login, or remote-access workflows on the target Windows machine.
- A full production build/typecheck was not confirmed in this packaging environment because dependency installation did not complete. Run the included one-time installer on the target Windows PC and test before operational use.

SAFE INSTALLATION
1. Back up the existing pharmacy data folder/database first. Do not delete or overwrite the existing data file.
2. Extract this package to a new test folder.
3. Run ONE_TIME_INSTALL.cmd and follow its instructions.
4. Sign in as Director and confirm Products > Add Product shows the category list.
5. Test login for both roles, a test sale, a test purchase/stock receipt, reports, backup/restore, and any configured LAN/Tailscale access.
6. Only move to production after the test checks pass.

The included app is not represented as independently validated for regulated dispensing or as a substitute for pharmacy professional checks.

---

## Purchase Cost Capture Update

PURCHASE COST CAPTURE UPDATE

- Cost field label follows the selected unit, for example “Cost per box (UGX)” or “Cost per bottle (UGX)”.
- Added a clear instruction that the entered cost is for one selected purchase unit.
- Shows the conversion into base units and the equivalent cost per base unit.
- Widened the cost capture area and made the amount easier to read.
- Purchase total remains quantity × cost per selected purchase unit; stock quantity is converted to base units using the Product module conversion.

Before updating, back up data/pharmacy-manager.json and .env. This package does not change the user's live installation automatically.

---

## Report Export Formats Update

PHARMACY MANAGER - REPORT EXPORT FORMATS UPDATE

This source update adds Word-compatible .doc export to the shared Export menu.
The Export menu now offers:
- CSV (.csv)
- Excel workbook (.xlsx)
- Word-compatible document (.doc, opens and edits in Microsoft Word)
- PDF (.pdf)

The shared export utility is used by the Reports page and existing export menus in products/stock, purchases, customers, suppliers, expenses, stocktake, and audit trail. The report page's description and the export permission description were updated to include Word.

Build on Windows from this folder:
1. Install Node.js LTS if needed.
2. Open PowerShell in this folder.
3. Run: npm ci
4. Run: npm run build
5. Run: npm run typecheck

NOTE: The build and TypeScript check were not completed in the authoring environment because the local Vite executable and required TypeScript type packages are missing. Run the commands above before replacing the live application. The Word file is HTML-based Word-compatible .doc, not a native OOXML .docx file.

---

## Signup 404 Fix Notes

PHARMACY MANAGER - SIGN-UP 404 FIX

Root cause:
The Vite development UI on port 5173 sent /api/auth/signup requests to the Vite server itself. The central pharmacy API runs on port 4174, and Vite had no /api proxy. The API route existed in scripts/central-server.mjs, but the development UI was not connected to it.

Fixes:
- npm run dev now uses scripts/dev.mjs.
- The dev launcher checks the central API health endpoint, starts the central server if needed, and then starts Vite.
- vite.config.ts proxies /api requests to the configured central server (default 127.0.0.1:4174).
- The static audit now checks that the development launcher and proxy are present.

Tests performed in the authoring environment:
- Central API health endpoint: HTTP 200.
- First administrator sign-up on a disposable test database: HTTP 201.
- Sign-in using that test account: HTTP 200.
- Second sign-up after first-time setup: rejected as expected.
- Node syntax checks for scripts: passed.
- Static audit: 0 failures.

Important limitations:
- The full Vite production build and TypeScript check could not be rerun in this authoring environment because dependencies were unavailable after the dependency-install attempt timed out. Run npm ci, npm run typecheck, and npm run build on the Windows machine before deploying.
- Static/API tests do not replace testing actual sales, purchases, inventory, backup restore, LAN/Tailscale access, and UI workflows on the target Windows computer.
- The ZIP excludes node_modules, dist, .env, and the data directory. The Windows installer builds the production files. It does not include or replace your existing pharmacy database.


## Selling price and POS quantity clarity update
- Purchase receiving now labels the customer selling price by the product's configured sell unit and explicitly distinguishes it from supplier purchase cost.
- The selling-price field is highlighted, wider, and uses bold numeric text for easier reading.
- POS cart now has an explicitly labelled editable “Quantity to sell” field showing the selling unit, with larger text and increment/decrement controls retained.
- POS shows the selling price per unit and line total in the same clearly labelled area; direct quantity entry validates against the selected batch's available quantity.
- Static audit passed. Production build and live Windows workflow testing remain outstanding.


## Historical entry lookup and compact display refinement

- Purchases now have date-range filters and quick presets for Today, Yesterday, Last 7 days, This month, and All dates. The list displays how many records match the filter.
- Expenses now have the same date-range presets, based on the recorded expense date.
- Reports retain their date-range queries and now include quick presets for Yesterday, Last 7 days, This month, and Last 30 days, allowing older sales, purchase and expense entries to be reviewed.
- Reduced the default application font to 13px and tightened table spacing, line heights, and input layout while keeping numeric/money fields larger for safe entry.
- These controls filter existing entries; they do not change original transaction dates or permit altering posted sales/purchases.
- Static audit passed. Production build and live Windows workflow testing remain to be completed.

### 2026-10-25 - Repeating-entry layout clarity
- Purchase lines are now visually separated into individual Line 1, Line 2, etc. cards.
- Every purchase line repeats its own field headings so later lines are as clear as the first line.
- POS cart items and split-payment entries use the same separated-line treatment to reduce entry mistakes.
- Added accessible remove-line controls and responsive spacing for repeated entries.
- Static audit remains the primary verification available in this offline build environment.
