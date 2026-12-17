# Pharmacy Manager - Daily User Guide

A short guide for owners (administrators) and dispensers.

## Find modules and reports

The module menu follows a practical workflow order: Dashboard and Point of Sale are at the top, with Audit Trail and
Admin Controls near the bottom. Admin Controls brings system-wide settings together; its **Main Administrator Only**
tab contains private owner controls. Reports are alphabetized. Open **Keyboard shortcuts** at the bottom of
the left menu, or **Shortcuts** in the top bar, for the complete keyboard shortcut reference. The Reports search field
finds reports throughout the list.

On Windows, if the installed Pharmacy Manager app opens automatically at sign-in, turn off **My Pharmacy** under
**Settings → Apps → Startup**. This only disables the app window launching; it does not remove the desktop shortcut.

## First day (administrator)

1. **Admin Controls → Business**: enter the pharmacy name, address, phone and URA TIN. These print on receipts and reports.
2. **Admin Controls → Staff & access**: create one login per staff member. Dispensers can sell, manage stock, customers and expenses unless you block something with **Restrictions**. Staff **cannot change prices or give discounts**, and **cannot receive or edit purchases**, unless you allow it for that person (untick it in Restrictions). Staff who may view purchase reports see Purchases read-only. Only administrators see Accounting, Audit Trail and Admin Controls.
   In **Admin Controls → Business → Rules**, administrators can enable **Block sales at or below buying cost**. It checks the selected batch's cost after discounts and before VAT; the POS also prevents qualifying offline sales.
   The account created at first-time setup is the **main administrator** (crown icon). Only the main administrator can
   add, change or delete other administrators, and can click an administrator's **Restrictions** button to block parts of
   the system for them (staff, settings, backups, network/Tailscale, browser-device blocking, updates, purchases,
   Stocktake access, saved-result editing and completed-stocktake corrections, accounting, audit trail, voids, day closing,
   deleting, and cost/profit visibility for other administrators. Dispensers can see purchase and stock costs by default;
   profit reports, margins and sale-item costs remain administrator-only.
   Browser-device controls are restricted separately from Network & Tailscale. Stocktake module access and editing
   recorded counts and correcting completed stocktakes are separate restrictions. Corrections require a reason and are
   audited; the main administrator is never restricted. To pass the role to someone else,
   click the crown button on their row (your password is asked).
   Before going live, remove practice data in **Admin Controls → Main Administrator Only → Test data & fresh start**: *Remove test data* deletes only the
   DEMO records; *Erase all records* (main administrator) clears everything except staff, settings and categories.
3. **Accounting → Opening balances**: enter the cash in the till, bank and Mobile Money balances you start with.
4. **Suppliers**: add your wholesalers (enter any amount you already owe as the opening balance).
5. **Products & Stock → Categories**: mark each category **OTC**, **Rx** (prescription-only) or **Mixed**. New products in an
   OTC or Rx category get that medicine type automatically; *Apply to products* updates existing ones. The product list
   can be filtered to *OTC only* or *Prescription-only*.
   **Products & Stock**: add products (or **Import** from Excel using the template). Set the selling price, barcode,
   minimum and maximum stock, status (Active, Inactive or Discontinued), and whether it is prescription-only.
   In **Admin Controls → Product tracking**, search for a product and independently choose whether staff must record its
   supplier batch/lot number, expiry date and manufacturing date. These settings are saved per product and require
   administrator business-settings permission. Turning off expiry tracking stops expiry blocking and expiry alerts for
   that product; old batch history is retained. Turning off supplier batch numbers hides that field but the system keeps
   internal stock lots where needed.
6. Stock you already have on the shelf: open a product → **Batches** → **Add opening-stock batch**. Only the tracking
   fields enabled for that product are required. Normal deliveries should be entered in **Purchases**.
7. **Customers**: manage regular/credit customers and starting balances. The customer directory lets you search
   by contact and business details, filter by account status, sort by name/balance/date, and open a profile with
   customer details, recent sales and payments, and the full statement.

In **Admin Controls → Business**, edit **Receipt safety message** to customize the thermal receipt notice. Clear and save the
field to omit the message. Older installations with no saved value continue to show “Keep medicines out of reach of
children.” Receipts printed while offline use the last downloaded settings.

## URA EFRIS - sandbox preparation only

Only the main administrator can configure or test EFRIS, change its settings and product/buyer mappings, or submit invoices as an administrator. A dispenser may view candidates and send selected invoices only when explicitly granted EFRIS submission access; dispensers cannot queue automatic submissions. **Reports → EFRIS invoice status** is read-only and requires sales-report access. Request sandbox onboarding from URA.
Enter the exact seller, taxpayer, branch and registered-device values URA gives you. Edit each
product and enter its URA item, goods category, tax category, unit, deemed, excise and VAT flags and rate mappings. Do not
guess these values. Registered buyers need their own URA buyer codes on the customer record; walk-in values and payment-mode
codes are set in EFRIS settings. The Business settings TIN, email, address and phone are used as seller contact details.

For onboarding, contact URA and say: **“I need EFRIS System-to-System sandbox onboarding and test access for my pharmacy.”**
Ask about taxpayer/branch/device registration, the sandbox taxpayer ID, registering the RSA certificate thumbprint, and the
exact seller, buyer, product, tax and payment codes. Keep the PFX/private key in its existing secure location; never share
its password or private key in chat or email. Use the [URA EFRIS test portal](https://efristest.ura.go.ug/efrissite),
[official S2S onboarding guide](https://efris.ura.go.ug/site/manualDownload/downloadManualById?id=569326253531712032&language=),
[official S2S API documentation](https://efris.ura.go.ug/site/manualDownload/downloadManualById?id=299638647648159087&language=),
and [device thumbprint registration guide](https://efris.ura.go.ug/site/manualDownload/downloadManualById?id=102729662704726203&language=).

This update connects only to the URA sandbox. It stores the certificate password using Windows DPAPI for the signed-in
Windows account; the certificate file stays where you put it. Configure and test the certificate on the pharmacy host at
`http://localhost:4174`. Select the exact invoices to send; **Send selected now** submits only those invoices, while
**Automatically submit selected** queues only those selected invoices. The connector fails closed for missing mappings,
discounted sales and excise items. Review failed or uncertain statuses in Admin Controls → Main Administrator Only → EFRIS and never resend an uncertain
submission. The connector has not been validated against URA using this pharmacy's authorized sandbox credentials.
Production submission is not supported.

## Glovo Partner POS order setup

The **POS** shows incoming Glovo order notifications for authorized users. Glovo order review, sale matching and ready-for-pickup actions are available from POS only; only the main administrator can open **Admin Controls → Main Administrator Only → Glovo** to manage the webhook setup. **Reports → Glovo sales** shows linked completed sales only. The Dashboard Glovo sales card shows the current month's linked sales; an administrator can hide it for everyone under **Admin Controls → Business**.
The main administrator selects which administrators can process Glovo orders in **Admin Controls → Main Administrator Only → Access**. An
administrator with staff-management permission can separately allow staff under **Admin Controls → Staff & access →
Restrictions → Process Glovo orders**. Only the main administrator can configure the Partner webhook token.

Ask Glovo for Partner POS stage onboarding and a shared webhook token/store address external ID. Email
[partner.integrationseu@glovoapp.com](mailto:partner.integrationseu@glovoapp.com) with the country (Uganda) and public
HTTPS endpoint URLs shown in **Admin Controls → Main Administrator Only → Glovo**; request the dispatched-order endpoint and, if wanted, picked-up and
cancelled callbacks. See the [official Partner POS API guide](https://api-docs.glovoapp.com/partners/). Save the exact
store ID, token, environment and public HTTPS origin at `http://localhost:4174` on the Windows pharmacy host. The token
is submitted to the local host setup endpoint and protected by Windows DPAPI; it is not included in pharmacy records or
backups.

**A publicly reachable HTTPS reverse proxy or hosting endpoint is required.** Glovo must be able to reach
`/glovo/orders/dispatched` from any IP address; a local-only or Tailscale-only URL is not sufficient. Route HTTPS traffic
to the Pharmacy Manager host securely and do not expose the app's administrative routes publicly. The app persists and
deduplicates order callbacks, then shows them in the Integrations bar. In POS, staff must match each Glovo product to the
correct local stock item and confirm quantities/prices before taking payment; imported Glovo names and prices are not
automatically treated as the pharmacy sale. After recording the sale, staff can link it to the Glovo order and explicitly
notify Glovo when it is ready for pickup.

The update includes the Partner webhook receiver and the manual ready-for-pickup action, but it does **not** configure
your public domain/reverse proxy, complete Glovo onboarding, or verify your live credentials/reachability. Until Glovo
provides its stage/production token and confirms the callback, treat the connection as not verified. The older Glovo
Business API credential file (if present from R35) is not used by this Partner POS workflow and is left untouched.

## Every day

**Selling (Point of Sale)**
- Scan the barcode, or type part of the name and press **Enter**. Quick picks show your best sellers.
- **Sell by type**: tap **OTC**, **POM / Rx** or **Controlled**, or pick a category, to list just those products.
- Product stock shows the base-unit count and its equivalent whole selling/purchase units (for example, **240 tablets · 24 strips · 2 boxes**), including when starting a sale from a customer's **Add credit sale** button.
- Change quantity with + / −. Use the unit dropdown to sell loose (e.g. single tablets). Stock can never go below zero.
- The system picks the batch that expires first; if it runs out, the next batch is added automatically. **Choose batches**
  on a cart line lets you pick the batches and quantities yourself. Expired, quarantined or recalled stock cannot be sold.
- Prescription-only items need the prescription number or prescriber before payment.
- Prices are set by the administrator. Staff see a lock; only people allowed to *change prices & give discounts* can.
- **Customer details on the receipt**: choose the customer, or for a walk-in click *Add customer details for the receipt*
  (name, tel, email, address).
- **Take payment**: type the cash the customer gave you - the change to give is shown in large text. Use **Split payment** for cash + Mobile Money.
- **Proforma invoice**: choose **Generate proforma invoice** to save and print a separate proforma without recording a sale, changing stock, or reserving inventory. In **Proforma invoices**, use **Edit invoice** to revise a pending invoice, **Cancel invoice** to cancel it, or **Confirm sale** and record payment. Stock, sale history, customer balances and accounts update only when confirmation succeeds. Stock availability is checked again when saving edits and confirming; revise the invoice if the stock has since been sold.
- **Sell on credit**: in Take payment choose the customer under *Sell on credit* (or add a new one with the person + button),
  then **Whole amount on credit** or take part payment. The balance goes to **Customers → Credit customers**. Credit limits are enforced.
- **Add products for an existing credit customer**: in Customers, select **Add credit sale** next to their name. The POS opens
  with that customer selected; search the product catalogue, add as many products as needed, set quantities, and complete the
  sale using **Whole amount on credit** or a part payment. This uses the normal sale flow, so stock, batches, receipts and the
  customer balance are updated together.
- The Customers list shows the products and quantities on each customer's outstanding credit sale. Sale-item costs and
  margins are hidden from dispensers. Use the minus **Hide optional business and URA details** control to close that optional section.
- **Costs**: dispensers with cost-view access can see purchase and stock costs in product, batch, inventory and supplier views.
  Profit reports, margins and sale-item costs remain administrator-only. Optional business and URA buyer details remain separate from product entry.
- **Customer and supplier reports**: the module's export/print report and each statement show the initial total, paid amount,
  outstanding balance, and percentage covered. Sale and purchase statement entries also list their associated products and quantities.
- **Edit receipt** (on the receipt, before you print or save the PDF): change the customer's details, item names, add
  directions such as "1 tablet 3 times a day", the note and the footer. Amounts cannot be changed.
- **Sales history** tab: reprint or edit the receipt wording (printer button). **Edit** opens the sale to correct quantities,
  prices, items, payments or customer (a reason is required; the receipt number stays). **Void** cancels the whole sale
  (stock goes back). Staff can do these only if an administrator allows *Edit & correct posted sales* / *Void sales*.
- **Date locks** (Admin Controls → Business): future dates are blocked; entries and changes on earlier days need the right
  *Record or change entries on earlier dates*; after month-end you can close the books up to a date.

**Receiving stock (Purchases, administrator)**
- **Receive stock** → choose supplier → enter the invoice number → one line per batch: product, batch no., manufacture and expiry dates, quantity and cost in the unit on the invoice (box, strip or tablet). Enter the selling price to update the POS price.
- Several products on one invoice: after each line click **Add another line** - the finished line folds into one summary row
  so you can see everything entered so far. Click a row (or **Edit**) to change it.
- Under **Paid by**, choose **Credit** when the supplier lets you pay later. The amount paid now becomes zero and the full
  purchase is added to the supplier balance; use **Suppliers → Pay** when you pay them. For a deposit or partial payment,
  choose Cash, Mobile Money or Bank and enter the amount paid now; the remainder is still owed.
- A mistake on a purchase? **Purchases → Edit** (or **Reports → Purchases → Edit**): change quantities, costs, batches, dates,
  supplier or invoice number. Stock, the supplier balance and the accounts are corrected. Stock already sold from a batch
  cannot be taken back. **Reports → Purchases** can be filtered by supplier.
- Expenses can be corrected with **Edit** on the Expenses page or in **Reports → Expenses** (filter by category).

**Money in and out**
- Customer pays a debt: **Customers → Receive**. Paying a supplier: **Suppliers → Pay**.
- Expenses: **Expenses → Record expense** (rent, Yaka, salaries, NSSF, licences…).

**Audit trail (administrator)**
- In **Audit Trail**, click an entry's summary to open the affected page and record when it is still available. Sale entries
  open the receipt, and related payment or line entries open the parent sale. Click **Details** to read the audit description
  without leaving the log.

**End of day (administrator)**
1. **Reports → Daily cash-up**: enter the opening float. Count the drawer and compare with *Expected cash in drawer*.
2. Export/print the cash-up (PDF).
3. **Close business day** (top right of Reports). Nothing more can be recorded today until you reopen it.

Daily sales, receipts, profit and cash-up use the pharmacy server's business date and time zone (Africa/Kampala by default). Open Dashboard and cash-up screens refresh at the next business-day boundary; sales history and stock are never cleared at midnight. Weekly/monthly figures and current balances are not reset.

## Weekly / monthly

- **Dashboard → Expiry watch** and **Reports → Expiry report**: return near-expiry stock to suppliers where possible.
- Expired stock: **Products → Expired batches → Dispose** (keep your destruction record with the NDA/PSU paperwork).
- **Reports → Reorder list**: **Exact qty needed** is maximum stock minus current usable stock (active, unexpired batches); each row shows quantities in that product's stock-counting unit, such as tablets or bottles. The list shows the number of whole packs to order and the selected order unit, not a second calculated quantity. People allowed to manage products can select the reorder pack unit from the product's stock-counting, selling, or purchase units under **Wholesale prices & reorder levels**. The units-per-pack value follows that unit's conversion automatically; changing the unit in the reorder list recalculates the pack count from the exact stock need. This setting does not change the product's normal purchase pack. A saved order quantity is used while stock and the maximum stay unchanged; when either changes, the suggestion is recalculated from the current exact stock shortfall. People allowed to change prices can also adjust its cost per order unit.
- **Stocktake**: count the shelves, enter counts, then **Complete** - stock is corrected and shortages are written off.
  Counts auto-save to the pharmacy server and are also kept in this browser for recovery until confirmed saved. If another
  device has changed the same line, the local draft is kept for review rather than silently overwriting the newer value.
  The main administrator can independently block administrators from using the module, editing recorded counts during an
  open stocktake, or correcting a completed stocktake. Completed corrections require a reason, reconcile stock and
  accounting, and are recorded in the audit trail; they can be rejected when later stock movements make a safe correction
  impossible.
- **Reports → Debtors ageing**: follow up on customers who owe for over 30/60/90 days.
- **Accounting**: Profit & Loss and Balance Sheet for any period.

## Backups - please read

- **Admin Controls → Backups → Download backup (Excel)** saves one Excel workbook with all your records - a sheet each for
  Products, Stock batches, Sales, Customers, Suppliers, Expenses and more. It opens in Excel, Google Sheets or LibreOffice.
- Do this at least once a week and keep the file **off this computer** (USB stick, Google Drive, email to yourself).
- **Restore from a backup file** puts the data back from that Excel file (or an older .json backup) - on this computer
  or on a new one. Staff logins are kept, and a safety copy of the current data is saved first.
- The computer also saves an **automatic backup every day** (8:00 PM unless you change it) and before every update,
  restore or reset. If it was switched off at that time, a copy is made as soon as it starts again. They are listed
  under *Automatic backups on this computer*, each with a **Restore** button.
- **Admin Controls → Backups → Automatic backup**: set the **backup time**, **Choose folder…** to save backups on a USB drive,
  a second disk or a synced OneDrive / Google Drive / Dropbox folder (you can make a new folder there), or press
  **Back up now**. Choosing a new folder writes a backup there immediately; daily backups continue automatically to
  the same location. Install and sign in to that provider's sync app on the main computer. Pharmacy Manager writes
  backup files into its local sync folder; the provider uploads them when online. If syncing is paused or offline,
  upload happens later. Keep another backup copy too. You get a message when the backup time is reached and another
  when the backup is finished. Press **Turn on notifications** to also get Windows pop-ups.

## Installing the app on a computer or tablet

Click **Install app** (top right, or Admin Controls → Main Administrator Only → Updates & install). Pharmacy Manager then opens in its own window
with a desktop and Start-menu/taskbar icon. On the main computer this works at `http://127.0.0.1:4174`.
On other devices opened by network address, use Chrome menu ⋮ → *Cast, save and share → Install page as app*
(or Edge menu … → *Apps → Install this site as an app*).

## Installing updates (administrator)

Download the update zip on the main computer. Within seconds **New version ready** appears - click **Install now**.


Updates are now **found by themselves**: save the update zip in Downloads, Desktop or Documents on the main computer
(WhatsApp and browser downloads go there). Within 30 minutes - or at once with **Check now** - **Update ready** appears.

1. Copy the update `.zip` into the **updates** folder of the installation (the exact path is shown in
   Admin Controls → Main Administrator Only → Updates & install), or click **Upload update file** there from any device.
   When a file is waiting, an **Update ready** button appears at the top of every screen.
   After an upload the file is checked automatically and a green **Install update** button appears straight away.
2. (Optional) **Check** shows the new version and what's new for files copied into the folder by hand.
3. Ask staff to finish any sale in progress, then click **Install update**.
   The app backs up your data, tests the new version, installs it and restarts (tills are offline for a few seconds).
   If any check fails, nothing is changed and the reason is shown.
4. If a new version causes a problem, use **Previous versions → Roll back**.

## Using other devices

Other devices on the same Wi-Fi open the **one main address** shown in **Admin Controls → Network & VPN** (bookmark it or
install the app from it). The address is selected from active Windows Wi-Fi/Ethernet adapters; virtual adapter
addresses (for example Hyper-V or VirtualBox) are not offered as the main link. Check the detected adapter name under
the link, and make sure other devices are on that same network.
Use **Share options** beside an address to open the device's share sheet, prepare a WhatsApp message, start an
email or text message, or copy a rich hyperlink for Word and other supported apps. The copied link also includes
plain text as a fallback. Shared URLs are written out in full so receiving apps can recognize them as links, but
each destination app decides whether to make them clickable and may strip formatting. A Wi-Fi address only works
for devices on that network; use the Tailscale address for remote access. If another device cannot open the link,
make sure it is not on guest Wi-Fi and that router/client isolation is off. Windows Firewall must allow Pharmacy
Manager on the local network; on the main computer, double-click `SETUP_LOCAL_NETWORK.cmd` and approve the Windows
Administrator prompt if the firewall rule is missing. This adds an inbound TCP 4174 rule for the directly connected
local subnet and Tailscale only, not arbitrary private networks or public internet addresses. After approving the prompt,
return to Pharmacy Manager and refresh the address. If Windows is managed by an organization and the prompt is blocked,
ask its administrator to allow the rule.
Windows Mobile Hotspot must be running on the main computer before sharing its hotspot link. If the router changes the
main computer's local IP address, the displayed address refreshes
automatically; reserve that IP in the
router's DHCP settings if you need a link that stays the same across network restarts.

**No internet? Use the main computer as a local Wi-Fi hotspot.** On the main Windows computer, open **Admin Controls →
Network & VPN → Create a Wi-Fi hotspot without internet → Open Windows Mobile Hotspot settings**. Turn on Mobile
Hotspot and set/check its network name and password. On the main computer, double-click `SETUP_LOCAL_NETWORK.cmd` and
approve the Administrator prompt so TCP 4174 is allowed from the directly connected hotspot subnet. Connect the other
devices to that Wi-Fi, then return to Pharmacy Manager and click **Refresh**. The Windows hotspot address is identified
and preferred automatically unless an administrator has already selected another main address; if needed, make the
hotspot address the main address from the list of other links. Devices on the hotspot can use Pharmacy Manager locally,
but cannot browse the internet. This
requires a Windows version and Wi-Fi adapter/driver that support Mobile Hotspot; if Windows cannot start it, use a
supported Wi-Fi adapter or a separate travel router.

**Block a browser device.** In **Admin Controls → Network & VPN → Device access**, an administrator with device-access permission can block a browser ID.
The server refuses that browser's API requests, revokes its active sign-in and keeps the block after a server restart;
unblock it from another administrator device. Browser IDs are not MAC addresses: clearing browser site data, using a
different browser/profile, or reinstalling the app can create a new ID. Use trusted Wi-Fi credentials, router controls,
or Tailscale device authorization when stronger device-level restriction is required.

**Alert preferences.** In **Admin Controls → Appearance → Pop-up alerts**, choose low-stock and out-of-stock browser
alerts for this device. Low-stock alerts use each product's **Minimum stock** setting. An administrator with business
settings permission controls global notification sounds under **Admin Controls → Appearance → System-wide feedback
sounds**; sounds are off by default and apply across signed-in devices. Text feedback remains available if sounds are off
or the browser blocks audio.
Desktop pop-ups are separate and require browser permission. Browsers require one user interaction before playing audio.

**When the main computer's screen locks, sleeps or is shut down.**
1. Once, on the main computer: Admin Controls → Network & VPN → **Set up start-at-boot & no-sleep** (or double-click
   `SETUP_AUTO_START.cmd`) and allow the Windows prompt. The system then starts by itself when the computer is switched
   on and does not fall asleep by itself. The Pharmacy Manager server keeps the computer awake while it is serving;
   Windows Wi-Fi stays connected through lock on AC and, where supported, battery. The screen may still turn off and
   lock - tills keep working. Keep the computer plugged in for long shifts.
   The Sleep button still works; while the computer sleeps, tills sell offline.
2. Once: **Turn on secure address** (same screen). Use this same HTTPS link for nearby tills and remote devices:
   switch Tailscale on, open the `https://….ts.net` address shown on each device while the host is awake, sign in,
   and click **Install app**. This lets the browser securely cache the app shell and POS data on that device.
3. If the main computer is off anyway, the till shows a yellow banner and you can still: **sell** (receipts OFF-…),
   look up **Stock & prices** (POS tab), see and reprint **Sales on this device**, and **receive customer payments**
   (Customers). Each device saves its own queue locally and retries automatically when the host returns. The server
   de-duplicates retries; if there is a stock conflict, the sale is recorded with a warning for review. Do not clear
   browser data or uninstall the app while a queue is waiting. A sale is not confirmed if the device reports that it
   could not save the queue.
   Purchases, stock changes, expenses and reports wait until it is back.
   (A till opened by the plain Wi-Fi HTTP address keeps working while its window stays open, but browser security
   prevents reliable offline app caching on that address. Use the secure HTTPS address for nearby and remote devices.)

**Sign-in and refresh.** Refreshing the page keeps the current sign-in. Use **Sign out / switch user** when finished;
the app also signs out after the configured inactivity timeout.

**Remote access with Tailscale** (e.g. a till in another branch, or the owner at home):
1. Install Tailscale on the main computer (Admin Controls → Network & VPN has a **Download Tailscale** button if it is missing).
2. Click **Sign in to Tailscale** - in Admin Controls → Network & VPN, or on the sign-in / first-time setup screen
   (**Network & Tailscale VPN** button, on the main computer). A Tailscale sign-in page opens; sign in with the
   pharmacy's Tailscale account. The screen updates by itself and shows this computer's Tailscale IP (100.x.x.x)
   and the full address to open, e.g. `http://100.101.102.103:4174/`.
3. Install Tailscale on each remote device and sign in with the **same** account. Every device and its Tailscale IP is
   listed under *Devices on this Tailscale network*. On the remote device, open the main computer's address.
4. If the in-app sign-in is refused by Windows, use the Tailscale icon near the clock → **Log in…**, then click Refresh.
5. To troubleshoot, click **Test VPN link** beside a listed device. This checks whether the main computer can reach
   that peer over Tailscale. Tailscale needs internet access on both computers; it is not an offline VPN.

Never open the port to the public internet.

## Phones and tablets (iPhone, iPad, Android)

Open the address shown in **Admin Controls → Network & VPN** (e.g. `http://192.168.1.20:4174`) in **Safari** on iPhone/iPad
or **Chrome** on Android, on the pharmacy Wi-Fi (or with the Tailscale app switched on). Then use **Add to home screen**
(the sign-in screen has a button with the steps). If it will not connect, open the "Phone cannot connect?" checklist
on that settings page.

## Medical supplies and devices

- **Add product → Kind of item**: Medicine, Medical supply, Device or equipment, Cosmetic, Other.
- Untick **Track batches & expiry dates** for things that do not expire (wheelchairs, crutches, BP machines). Then
  purchases need no batch or dates.
- At the POS tap **Supplies & devices** to see only non-medicines.

## Retail and Wholesale

- Choose how the system is used (main administrator only): **Admin Controls → Main Administrator Only → Retail & Wholesale → Use this system as** Retail only, Wholesale only, or Retail + Wholesale.
- Switch with **Retail | Wholesale** at the top. Both sides sell from the **same stock** (one list of
  products, batches, categories and suppliers). Each side has its **own selling prices**, customers, sales, purchases,
  expenses, books and reports; only the stock reports are the same.
- In supported reports, choose **Retail + Wholesale** under **Report data** to view both sides together. The report
  labels each side and its exported sections separately. You need permission to view both sides; shared stock reports
  remain single/shared.
- To set Wholesale prices: switch to Wholesale, open the product and change the price (the box says *These prices are for
  Wholesale only*). Retail prices are not changed.
- In Wholesale the POS sells by the whole box or carton. Use the unit list on the line, or **By strip** / **Loose**, for small quantities.
- Set a **Price per whole box** on the product if the bulk price is not just strips x number.
- A new Wholesale has all your Retail settings (copy again any time: **Admin Controls → Main Administrator Only → Retail & Wholesale → Copy now**).
  Products and suppliers need no copying - they are shared.
- **Admin Controls → Main Administrator Only → Retail & Wholesale**, **Updates & install** and **Test data & fresh start** are for the main administrator only.
- Let a staff member use Wholesale: **Admin Controls → Staff & access → Restrictions → Use Wholesale**.
- After a sale, print an **Invoice** or **Delivery note** (A4).

## Printing invoices, delivery notes and receipts

- After a sale, tap **Invoice**, **Delivery note** or **Receipt**. A preview opens in the app.
- Tap **Print / Save PDF**. To keep a file, choose "Save as PDF" in the print window. Esc closes the preview.
- Configure thermal receipt **paper width (58 or 80 mm), text size and margins** in **Admin Controls → Business**. The saved pharmacy
  logo and business contact details appear on receipts, including offline receipts. Browser print preview and receipt PDF use
  the configured width; the printer driver may still apply its own margins.
- Receipts, invoices/delivery notes and reports include an offline QR code with pharmacy contact and document details.
  Receipt/invoice codes may include a few product names and quantities; they exclude customer and price/payment data.
- Configure title alignment and the faint logo watermark in **Admin Controls → Reports & letterhead**. Watermarks apply to
  reports and A4 documents, not thermal receipts. Developer contact details are not printed.

## Sales by user

- **Reports → Sales by user**: each user's sales, ranked. The first card shows the top performer.
- Tap a user to see their receipts. Every card and row in Reports can be tapped.
- **Dashboard** shows today's completed receipts, distinct cashiers and registered tills. A till is a browser/device
  profile; sales made before this update have no till ID and are not included in that count.
- Click an entry in **Audit Trail** to open its recorded details.

## Inventory by item type

- **Reports → Inventory by category**: choose a date range and, optionally, an item type such as OTC medicines,
  prescription medicines, controlled medicines, medical supplies, devices, cosmetics or other items. This filter uses
  the product's item type, not its user-created product category.
- Each batch shows opening quantity, quantity sold in the period, balance, expiry and stock status, plus the balance's
  value at buying cost and current selling price. Quantities use the product's base unit. Cost valuation requires cost-view access.
- **Reports → Profit by product** also shows overall net profit to administrators allowed to see profits. This is a
  business-wide figure and is not allocated across individual products.
- The Dashboard's **Tills connected** count includes signed-in devices that checked in during the last two minutes.

## Restrictions for Retail and Wholesale

- **Admin Controls → Staff & access → Restrictions**. Pick **Works in** first.
- Retail only: Retail list. Wholesale only: Wholesale list. Both: both lists.
- Tick to block, e.g. *Void sales (Retail)* blocked, *Void sales (Wholesale)* allowed.

## Main admin

- **Admin Controls → Main Administrator Only** is private to the main administrator; its controls cannot be delegated.
- **EFRIS** and **Glovo** setup, system-wide sound control, and staff/admin integration permissions are managed there.
- **Access & privacy** controls whether the owner's profile is hidden from other staff/admin lists. Audit entries still
  preserve the actor's name, email and role.
- **Tamper alerts** controls remote delivery of security incidents to `nayotecsolutions@gmail.com`. Incidents are
  always recorded locally; email delivery also requires the provider-issued HTTPS endpoint and installation credential
  to be configured on the host. Until then, incidents stay queued locally.
- During update checks and installation, a progress banner appears on other modules so work can continue. The main
  computer briefly reconnects sessions when the update finishes.

## Receiving stock in packs

- Each line shows the product's packs: tap **box of 100**, **strip of 10** or **tablet (loose)**.
- **+ Other pack**: a different pack for this delivery only.
- **Change pack sizes…**: saves new pack sizes to the product. Prices per pack adjust; stock does not change.

## Low stock and the reorder list

- Give each product a **Minimum stock** (Products → edit). When stock falls to or below it, a message pops up on every
  computer where **Admin Controls → Appearance → Stock alerts & sounds → Low-stock alerts** is enabled. Out-of-stock
  browser alerts can be switched independently on each device. Notification sounds are controlled globally by an
  administrator authorized for business settings and remain separate from browser permission for desktop pop-ups.
- Set a **Maximum stock** too. **Reports → Reorder list** shows every product at or below its minimum and calculates
  the quantity needed as maximum minus usable physical stock, rounded up to whole order packs. If no maximum is set,
  the target is twice the minimum. Filter by product, supplier, product category or item type, then export the filtered
  custom list with the usual supplier and estimated cost.

## Cash flow statement

- **Accounting → Cash flow statement** shows opening cash and cash-equivalent balances, cash movements during the
  selected period and the closing balance. Cash on Hand, Bank and Mobile Money movements are grouped into operating,
  investing and financing activities and can be exported.

## Net profit

- Administrators granted profit access can open **Dashboard → Net profit** or **Reports → Net profit (Profit & Loss)**.
- Choose Today, 7 days, This month or Last month on Dashboard, or a date range in Reports; then **Export** for PDF/Excel/Word.
- Net profit = sales after discounts (without VAT) - cost of goods sold - stock losses - expenses. Record every expense (rent, salaries, power, transport) so the figure is right.

## Reports on headed paper

- **Admin Controls → Reports & letterhead**: upload your logo once (all devices use it).
- Pick the default letterhead, or **Upload template**: your A4 letterhead as PDF/PNG/JPG (set the space at the top and
  bottom), or a header and footer picture. Press **Sample** to check.
- Every **Export** menu has **Headed paper** to choose another one for that download.

## Staff job titles

When adding a staff member, choose a job title - Cashier, Dispenser, Pharmacist, Store keeper, Accountant,
Receptionist, Nurse, or type your own. The title sets sensible starting restrictions (a cashier only sells and takes
payments); adjust them any time with the person's **Restrictions** button.

## Daily expiry alert

Once a day a pop-up lists medicines that have expired or expire within 2 months (change the number of days in
Admin Controls → Business). The bell at the top of the screen opens the list again at any time.

## Automatic sign-out

In **Admin Controls → Security & sign-out**, set **Sign out after inactivity (minutes)** (15 minutes by default; 1–1,440 minutes).

The main administrator can also review the local security event queue and delivery status in this tab. The integrity baseline is unsigned and stored with local application data, so it can identify changes but cannot prove that installed files came from a trusted release. The Tamper alerts preference is managed in **Admin Controls → Main Administrator Only → Tamper alerts**. Remote alerts and the optional daily heartbeat require a Nayotec HTTPS notification endpoint and per-installation credential; they do not send until those are configured on the server.
The app signs out after that long without activity. Refreshing the page keeps the current sign-in; use **Sign out /
switch user** when finished.

## Selling from multiple batches

When you select a product that has more than one available batch at the POS, the **Choose batches** window opens.
It lists each batch's available stock and expiry and lets you enter the amount to sell from each batch. Split one
product across multiple batches, then choose **Use these batches**; the receipt records the selected batches.
Quantities per batch are also shown on POS product cards. You can reopen **Choose batches** on the cart line to adjust
the allocation, or return to automatic earliest-expiry allocation.

## System name

The product name is fixed as **Pharmacy Manager** throughout the app and cannot be changed. The pharmacy/facility
name remains configurable in **Admin Controls → Business** and appears on business documents.

## Colours and phone numbers

- **Admin Controls → Appearance → Colour theme**: pick one of 8 colour themes or your own colour (e.g. your logo colour).
  An administrator can click **Use this colour on all devices**.
- Phone numbers are spaced automatically when you leave the box: `0778453970` becomes `+256 778 453 970`.
  For two numbers, separate them with `/`.

## Support

Pharmacy Manager is designed and supported by **Nayotec Solutions** - nayotecsolutions@gmail.com,
+256 778 453 970 / +256 757 138 745 - both on WhatsApp (also in **Admin Controls → About & support**).

## Problems

- *"Cannot reach the pharmacy server"* / yellow *main computer cannot be reached* banner: the main computer is off, asleep, or Pharmacy Manager is not running - start it with the desktop shortcut. Keep selling at the POS meanwhile.
- *Sale marked "made offline - check"*: two tills sold the last stock of a batch while the main computer was off. Count the shelf and correct with a stocktake.
- *"Business day is closed"*: an administrator must reopen it in Reports.
- *Forgot password*: an administrator resets it in **Admin Controls → Staff & access**.
- Anyone can change their own password from the account menu (top right).
