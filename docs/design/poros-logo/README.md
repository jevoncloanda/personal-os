# Poros Brand & Logo Assets (Swiss Monochrome & Signal Vermilion)

Poros (*central axis*) uses a vector-first orbital-axis emblem: two concentric, counter-rotated segmented orbital rings in pure monochrome anchored around a solid **Signal Vermilion** central core.

## Canonical SVG Masters

All masters share an exact mathematical `64 × 64` unit geometry (outer orbital ring `r = 21.5–26.0`, inner orbital ring `r = 13.5–17.0`, central axis core `r = 6.25`, square architectural breaks):

- `poros-logo-dark.svg` — `#0A0A0B` canvas, `#F4F4F5` orbital rings, `#FF4B3A` Signal Vermilion core.
- `poros-logo-light.svg` — `#F5F5F3` warm architectural paper canvas, `#111113` orbital rings, `#D93829` Signal Vermilion core.
- `poros-logo-transparent-dark.svg` — Transparent canvas, `#F4F4F5` rings + `#FF4B3A` core (for dark surfaces).
- `poros-logo-transparent-light.svg` — Transparent canvas, `#111113` rings + `#D93829` core (for light surfaces).
- `poros-logo-monochrome.svg` — Transparent canvas, `#FFFFFF` rings and core (for Android themed icons and dark overlays).
- `poros-logo-monochrome-ink.svg` — Transparent canvas, `#111113` rings and core (for monochrome print/light overlays).

## Android Assets (`app/src/main/res/` & `app/src/debug/res/`)

- **Production Launcher (`com.jevon.personalos`):**
  - `drawable/ic_poros_foreground.xml` — 108dp vector foreground (`#F4F4F5` rings + `#FF4B3A` core, max outer radius `28.08dp` inside the `33dp` adaptive safe circle).
  - `drawable/ic_poros_monochrome.xml` — 108dp white vector with transparent negative space for API 33+ themed icons.
  - `values/colors.xml` — `poros_icon_background` `#0A0A0B`.
  - Android 12+ splash uses `@color/poros_icon_background` and `@drawable/ic_poros_foreground`.
  - In-app mark: `drawable/ic_poros_mark_dark.xml` & `drawable/ic_poros_mark_light.xml` (plus `drawable/ic_poros_mark.xml` and `drawable-night/ic_poros_mark.xml`).
- **DEV Launcher (`com.jevon.personalos.dev`):**
  - Uses `#0A0A0B` obsidian icon background with `drawable/ic_poros_dev_mark.xml` (canonical `#F4F4F5` rings + `#FF4B3A` core shifted cleanly above the badge) and `drawable/ic_poros_dev_badge.xml` (Warm Terracotta `#FFBA9B` tag with Warm Chocolate `#3B291F` outlined `DEV` lettering, paired with Warm Chocolate & Terracotta DEV widgets).
  - `drawable/ic_poros_dev_monochrome.xml` — White vector with `evenOdd` transparent `DEV` cutout for API 33+ themed icons.

## Web & PWA Assets (`web/public/`)

- `favicon.svg` — Crisp `#0A0A0B` badge (`rx=12`), `#F4F4F5` rings, `#FF4B3A` core.
- `poros-mark-dark.svg` & `poros-mark-light.svg` — Theme-responsive vector marks for Sign-In and Sidebar.
- `poros-mark.png` (256×256), `poros-192.png` (192×192), `poros-512.png` (512×512), and `poros-maskable-512.png` (512×512 with safe-zone padding) rendered at 4× supersampling from the canonical geometry.
- `manifest.webmanifest` & `index.html` — `theme_color` and `background_color` set to `#0A0A0B`.
