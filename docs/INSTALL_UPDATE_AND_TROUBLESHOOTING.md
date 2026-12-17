# Install, update and troubleshoot

## One offline installer

Use the single `updates/CARRY_ME_ONLY_TO_INSTALL_ANOTHER_COMPUTER.zip` file in
the application folder. On Windows x64 it is refreshed after each successful
in-app update or rollback and is capped at 230 MiB compressed.
It includes the app and matching Node.js runtimes for 64-bit Windows
(x64/ARM64), macOS (Intel/Apple silicon), and Linux (x64/ARM64). No separate
Node.js/npm download or internet connection is needed on the destination
computer.

After an update or rollback, wait for
`CARRY_ME_INSTALLER_REFRESH.log` to report the verified installer and included
version before copying it. If an update, business test, or refresh fails, the
last verified ZIP remains unchanged and may not contain the newest version. The ZIP contains a clean
`updates/` folder with instructions; it does not copy cached update archives
or staging data from the source computer.

The local app automatically prunes unused platform runtimes when its folder
reaches 1.6 GB, keeping the runtime for the current computer and the newest
valid rollback. It also removes older/incomplete rollback snapshots and older
installed update ZIPs. Pharmacy data and rollback safety copies are preserved,
and software updates are not blocked. The live database is not compressed:
if pharmacy data itself grows beyond the 2 GB folder target, the updater warns
but continues rather than rejecting pharmacy activity or updates.

The ZIP is sufficient to install the software, but it deliberately excludes
pharmacy records and `.env` credentials. To move an existing pharmacy, follow
the separate data-transfer steps below.

1. Extract the ZIP completely.
2. Windows 10/11: extract to `C:\PharmacyManager`, then run
   `INSTALL_PHARMACY.cmd` and approve its Administrator prompt.
3. macOS/Linux: open Terminal in the extracted folder and run
   `sh INSTALL_UNIX.sh`. It installs for the current user without requiring
   Administrator/root access.
4. Open Pharmacy Manager from the created Desktop shortcut and create the
   main administrator.

Install locations:

- Windows: the folder where the ZIP was extracted (recommended:
  `C:\PharmacyManager`); database in `data\`.
- macOS: `~/Applications/Pharmacy Manager`; database in its `data/` folder.
- Linux: `~/.local/share/pharmacy-manager` (or `$XDG_DATA_HOME`); database in
  its `data/` folder.

The installer configures the background server to start at login. Windows
also sets a private-network firewall rule. macOS/Linux firewall settings are
not changed automatically; for access from other devices, allow inbound TCP
4174 only from trusted private-network devices. Never expose this port to the
public internet.

## Moving an existing pharmacy

1. Back up through Settings and stop the old server so its database is idle.
2. Copy the complete old `data` folder next to the installer script in the
   extracted package. Do not copy only `pharmacy-manager.json`, and do not copy
   the old `.env`.
3. Run the installer for the new computer. The `data` folder is carried into
   the new installation.
4. Sign in and verify records and staff before resuming business.

If the installation target already exists, the installer stops without
overwriting it or its data. For an existing installation, use the app's
Settings > Updates & install workflow instead of installing over its folder.

## Network and platform notes

- Other devices use a browser and the host address shown under Settings >
  Network & VPN on port 4174. They should not run a second host against the
  same database.
- Same trusted Wi-Fi/LAN works without internet. Tailscale is optional for
  remote VPN access and must be installed/authorized separately.
- EFRIS and Glovo credential integrations currently require Windows DPAPI;
  they are not available on macOS/Linux.
- Keep the host awake and the network connected while other devices need
  access. Protect the database and backups; the app does not encrypt the JSON
  database file itself.

## Updates

Use Settings > Updates & install. Update packages created by the project use
maximum ZIP compression. ZIP files copied or uploaded into the `updates`
folder are already compressed and are preserved unchanged rather than
repacked. After a successful install, the updater keeps the newly installed
ZIP in `updates/installed` and deletes older archived update ZIPs; rollback
snapshots are kept separately. The first in-app update may need internet to
download application development libraries; the initial installation itself
does not. Back up the `data` folder before updates and keep the generated
rollback copy until the new version is verified.

## Troubleshooting

- **Unsupported architecture:** this package supports 64-bit x64 and ARM64
  desktop operating systems only.
- **Runtime or integrity verification failed:** extract the complete ZIP again
  and run the platform installer from the extracted folder. Do not download
  individual files to repair it.
- **App does not open:** check `pharmacy-manager-server.log` in the installed
  folder and confirm TCP port 4174 is not already in use.
- **Other devices cannot connect:** confirm the host is awake, both devices
  are on the trusted LAN or authorized Tailscale network, and the host firewall
  allows TCP 4174 from that private network.
- **Do not delete** the installed `data` folder to troubleshoot.

## Before live use

The offline package builder runs the static audit, TypeScript check,
business-logic self-test on temporary data, and production build. Before using
real pharmacy records, still test administrator setup, a sample sale and
purchase, stock changes, backup and restore, and a second-device connection.
