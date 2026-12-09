# TravelFX — Currency Converter for Travelers

A clean, mobile-first currency converter built for iPhone. Daily exchange rates,
pinned currencies, VAT / tax / discount math, and offline support after first load.
All your data stays on your phone.

## Features

- **USD ↔ foreign currency** with rates from `open.er-api.com` (no API key, no signup)
- **Pin any currencies** for one-tap conversion at a glance
- **Foreign → USD**: the headline shows the direct conversion. A separate comparison removes included VAT (`price ÷ (1 + VAT%)`) and shows its pre-tax USD equivalent.
- **USD → Foreign**: the headline shows the direct conversion; a separate VAT-inclusive comparison estimates the foreign price tag.
- **U.S. sales tax** (configurable, default 7.5%) is shown as a comparison line only — never baked into conversions
- **Phone-to-phone transfer**: export/import a JSON backup of all your settings
- **Excel export (.xlsx)**: full rate table + your pinned currencies + settings
- **Works offline** after first visit (PWA / service worker)
- **Dark mode** automatic
- **Local-only data** — nothing is sent anywhere except the rate API

## Run on your iPhone (GitHub Pages)

1. Create a new public repo on GitHub, e.g. `travelfx`.
2. Upload everything in this folder to the repo root.
3. **Settings → Pages → Source: `main` / root** → Save.
4. Wait ~1 minute for the green check, then visit
   `https://YOUR-USERNAME.github.io/travelfx/` in **Safari** on your iPhone.
5. Tap **Share → Add to Home Screen**. The app launches full-screen with its own icon.

## Phone transfer

On the old phone:
- Settings → **Export** → save the JSON to Files / iCloud / AirDrop.

On the new phone:
- Open the app → Settings → **Import** → pick the JSON file.

Your pinned currencies, defaults, and last-known rates come across.

## Files

| File | Purpose |
|---|---|
| `index.html` | The whole app (HTML + CSS + JS in one file) |
| `manifest.json` | PWA manifest (name, icons, colors) |
| `service-worker.js` | Offline cache |
| `icon.svg` | Vector icon (plane + dollar) |
| `icon-192.png` / `icon-512.png` | PWA icons |
| `apple-touch-icon.png` | 180×180 iOS home-screen icon |
| `favicon-32.png` | Tab favicon |

## Privacy

No analytics. No accounts. Rate requests go directly from your browser to
`open.er-api.com`. Settings live in `localStorage` on this device only.

## Tech notes

- Single-file vanilla HTML/CSS/JS — no build step.
- Uses `SheetJS` (loaded from cdnjs) for Excel export.
- Rate provider: `https://open.er-api.com/v6/latest/USD` (free, public).
- iOS-friendly: safe-area insets, 44px+ tap targets, no zoom on focus, full PWA.

## Local checks

The app remains buildless. Development dependencies are used only for tests:

```sh
npm ci --ignore-scripts
npm test
CHROMIUM_PATH=/path/to/chromium node tests/service-worker-ui.cjs
CHROMIUM_PATH=/path/to/chromium node tests/startup-excel-ui.cjs
CHROMIUM_PATH=/path/to/chromium node tests/picker-ui.cjs
CHROMIUM_PATH=/path/to/chromium node tests/refresh-ui.cjs
```

Tests use local synthetic settings/rates and backup files. The browser check covers
current and legacy restore, failed and successful worker updates, sibling isolation
and offline navigation at a mobile-sized viewport. It does not establish physical
iPhone, installed Home Screen or production behavior.

The startup/Excel check preserves unreadable saved bytes until an explicit restore,
checks legacy saved settings, and downloads/reads zero and decimal XLSX workbooks
at 320px and 390px. Its development-only SheetJS dependency is pinned to the same
0.18.5 version already loaded by the app; tests serve that file locally. An XLSX
round trip here means encoding and reading the exported workbook, not a new Excel
import feature.

The picker checks use ordinary keyboard selection, pinning, Tab/Shift+Tab, Escape,
focus return and literal empty searches at 320px/390px. Closed picker controls are
not in the tab order. Refresh callers share one pending request; a 15-second
request deadline restores the controls and keeps good cached rates on timeout.
Live responses must contain a supported foreign rate; legacy stored/imported
rate-table formats keep their existing validation rules. Provider timestamps
that cannot form a valid date remain explicitly unknown.

Native JSON import checks saved settings and rates before publishing the new
model. A failed write rolls back completed writes; if recovery is refused too,
the error asks you to retain the file and reload. This is not a cross-tab
transaction. Missing/null rates and older partial settings retain their prior
compatibility rules. Restored rate tables are labeled Cached. The mobile
startup check includes actual file-input quota failure and retry.

An unreadable automatic-backup folder configuration leaves manual file restore
available and keeps its local success separate from folder attention. Both
helper entry points retain the older TravelFX no-digest format and read-only
legacy recovery slots; synthetic tests cover connection-metadata migration.

Ordinary settings saves show a persistent retry/export notice if storage refuses
or discards a write. An optimistic saved-value check also refuses known-stale
settings from another tab, retaining the local edits for export and offering an
explicit reload of the latest saved settings. This is not an atomic cross-tab
transaction; truly simultaneous writes and older clients remain outside that
check. A deliberately selected native or automatic restore keeps its existing
replacement policy. Superseded/canceled native file reads are ignored before
applying data, and current read errors are reported.

Additional local release checks:

```sh
CHROMIUM_PATH=/path/to/chromium node tests/settings-recovery-ui.cjs
CHROMIUM_PATH=/path/to/chromium node tests/release-readiness-ui.cjs
```

The release test serves the prior published PR commit from the local Git object
store (`d2a630b6cb15723552f9962a0696f2c8b3ce8a20`) and the current working files
at one localhost origin. Keep that commit available when running this check.
It observes the real v14-to-v15 worker/controller/cache transition with populated
synthetic settings, rate and older-recovery stores, then tests failed navigation,
true offline startup, native and older automatic-file recovery, and keyboard
focus return. It performs no GitHub write or production application request.

Refresh ordering compares known, non-future provider update timestamps and keeps
a newer usable in-memory or saved table when an older response arrives. A failed
refresh can adopt a newer known saved table from another tab. Equal/unknown
timestamps retain their prior behavior; these are optimistic checks, not an
atomic cross-tab protocol. A same-page native rate restore takes precedence
over an already pending refresh. No rate-provider request contains user amounts.

Additional phase-seven local checks:

```sh
CHROMIUM_PATH=/path/to/chromium node tests/rate-order-ui.cjs
CHROMIUM_PATH=/path/to/chromium node tests/phone-flow-ui.cjs
```

The phone check exercises 280/320/390 CSS-pixel widths with ordinary and controlled
doubled authored text. It enlarges explicit stylesheet and inline pixel font
declarations through CSSOM, preserving viewport and root units, and disables transitions to measure settled
font sizes. This diagnoses
reflow and clipped actions; it is not physical Dynamic Type, browser zoom or an
accessibility certification. Header, buttons, pin rows, direction controls, comparison values and small fields wrap/grow
without removing actions. Escape in the picker leaves the current amount intact;
invalid imports do not write and valid export remains available.

A completed peer rate restore/update also wins over an already-pending refresh,
even for deliberately older source timestamps. A new explicit Refresh remains
available. This snapshot guard is optimistic, not a cross-tab storage lock.

### Storage ownership and recovery

| Writer | Owns | Failure/recovery boundary |
|---|---|---|
| Ordinary controls through `saveState` | Saved settings, then external backup capture | Refused/discarded writes keep the current model and show Retry/Export. A known peer conflict requires reviewing/exporting edits before Reload latest. |
| Rate refresh | Rate table only | Bounded request; preserves usable cache and observes completed peer updates. It does not write settings or user amounts. |
| Native JSON restore | Supplied settings and optional rates | Validate both sections before writes; verify each write; roll back completed writes in reverse on failure. Publish the model only after success. |
| Automatic adapter | Validated settings only | Keeps the deliberate TravelFX legacy/current format and external-only destination. It does not restore rates. |
| JSON/Excel export | Downloaded file only | JSON includes the current in-memory model, including ordinary edits that failed to save. Excel is a review export, not a restore format. |

A delayed native settings file refuses to overwrite settings changed locally or
by a peer while its bytes were being read, including an unsaved in-memory edit.
Nothing from a combined file is written on that refusal. Review your current
edits, then select the file again to deliberately apply it. An unavailable saved
settings read asks you to keep the file and retry; rates-only restore remains
available and does not replace settings. Current/legacy partial settings and
missing/null rates retain their established behavior.

```sh
CHROMIUM_PATH=/path/to/chromium node tests/native-state-order-ui.cjs
```

For failed saves, keep the page open and export JSON before closing or reloading
if those edits matter. If an import says previous data was kept, retain the
source file, resolve storage availability and retry. If rollback itself failed,
keep both the source backup and a separate current export; reload to inspect the
actual saved state before another restore. Do not clear site data as recovery.

Code rollback and data restoration are different operations: reverting reviewed
code does not undo stored writes. Keep these review PRs unmerged until approved;
a future code rollback should retain storage and use a compatible reviewed
revision. Choose a data backup deliberately, rather than automatically restoring
an older file when reverting code. These checks are optimistic and best effort;
they do not provide multi-key crash safety or a cross-document lock.

Automatic settings restore also verifies the saved value before adopting its new
model. Discarded or altered writes keep the prior model; completed changes are
restored to the previous raw value where possible. A recovery failure asks you
to retain the source backup and save the current in-memory copy before reload.
This is best effort, not a cross-tab lock or guaranteed rollback. Rates and old
recovery slots are unchanged by this settings-only apply.

```sh
CHROMIUM_PATH=/path/to/chromium node tests/automatic-restore-ui.cjs
```

A verified automatic restore is not rolled back because its view fails to refresh.
The adapter may return an optional `{warning: string}` committed outcome; both
helper entry points keep **Backup restored** and append that reload guidance.
Boolean/void apply results and all saved formats remain unchanged. Synchronous
folder-preparation warnings remain separate from the completed local restore.

The release fixture preloads only its explicit prior shell blobs before starting
browser navigation, so a partial clone's lazy Git-object download is preparation
time rather than part of the app's navigation deadline.
