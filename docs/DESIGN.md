---
name: Poros Design System
description: Architectural Swiss Monochrome & Signal Vermilion system shared across Poros Web, Poros Android, and Android Glance Widgets.
colors:
  dark-canvas: "#0A0A0B"
  dark-panel: "#151517"
  dark-surface-secondary: "#1E1E22"
  dark-border: "#26262B"
  dark-text: "#F4F4F5"
  dark-muted: "#9A9AA3"
  dark-primary-action: "#F4F4F5"
  dark-on-primary-action: "#0A0A0B"
  dark-signal: "#FF4B3A"
  dark-positive: "#4ADE9F"
  dark-warning: "#F5B14C"
  dark-error: "#F43F5E"
  light-canvas: "#F5F5F3"
  light-panel: "#FFFFFF"
  light-surface-secondary: "#EBEBE7"
  light-border: "#DFDFDA"
  light-text: "#111113"
  light-muted: "#66666E"
  light-primary-action: "#111113"
  light-on-primary-action: "#FFFFFF"
  light-signal: "#D93829"
  light-positive: "#1E8E5A"
  light-warning: "#C67D14"
  light-error: "#BE123C"
  dev-dark-surface: "#3B291F"
  dev-dark-panel: "#483127"
  dev-dark-accent: "#FFBA9B"
  dev-light-surface: "#FBEBE1"
  dev-light-panel: "#F5DFD2"
  dev-light-accent: "#823C26"
typography:
  display-small: { fontFamily: Inter, fontSize: 34sp, fontWeight: 600, lineHeight: 40sp, letterSpacing: -0.9sp, fontFeature: tnum }
  headline-large: { fontFamily: Inter, fontSize: 26sp, fontWeight: 600, lineHeight: 32sp, letterSpacing: -0.65sp, fontFeature: tnum }
  headline-medium: { fontFamily: Inter, fontSize: 22sp, fontWeight: 600, lineHeight: 28sp, letterSpacing: -0.45sp, fontFeature: tnum }
  headline-small: { fontFamily: Inter, fontSize: 20sp, fontWeight: 600, lineHeight: 26sp, letterSpacing: -0.35sp, fontFeature: tnum }
  title-large: { fontFamily: Inter, fontSize: 18sp, fontWeight: 600, lineHeight: 24sp, letterSpacing: -0.25sp, fontFeature: tnum }
  title-medium: { fontFamily: Inter, fontSize: 15sp, fontWeight: 600, lineHeight: 21sp, letterSpacing: -0.15sp, fontFeature: tnum }
  title-small: { fontFamily: Inter, fontSize: 14sp, fontWeight: 500, lineHeight: 20sp, letterSpacing: -0.1sp, fontFeature: tnum }
  body-large: { fontFamily: Inter, fontSize: 15sp, fontWeight: 400, lineHeight: 22sp, letterSpacing: 0sp }
  body-medium: { fontFamily: Inter, fontSize: 14sp, fontWeight: 400, lineHeight: 20sp, letterSpacing: 0sp }
  body-small: { fontFamily: Inter, fontSize: 12sp, fontWeight: 400, lineHeight: 17sp, letterSpacing: 0.05sp }
  label-large: { fontFamily: Inter, fontSize: 14sp, fontWeight: 500, lineHeight: 20sp, letterSpacing: -0.05sp }
  label-medium: { fontFamily: Inter, fontSize: 12sp, fontWeight: 500, lineHeight: 16sp, letterSpacing: 0.1sp }
  label-small: { fontFamily: Inter, fontSize: 11sp, fontWeight: 500, lineHeight: 15sp, letterSpacing: 0.15sp }
rounded:
  extra-small: 6dp
  small: 8dp
  medium: 10dp
  large: 12dp
  extra-large: 16dp
spacing:
  detail: 4dp
  compact: 8dp
  row: 12dp
  section: 16dp
  content: 20dp
  wide: 24dp
components:
  card-dark: { backgroundColor: "{colors.dark-panel}", borderColor: "{colors.dark-border}", textColor: "{colors.dark-text}", rounded: "{rounded.large}", padding: "{spacing.section}" }
  card-light: { backgroundColor: "{colors.light-panel}", borderColor: "{colors.light-border}", textColor: "{colors.light-text}", rounded: "{rounded.large}", padding: "{spacing.section}" }
  primary-action-dark: { backgroundColor: "{colors.dark-primary-action}", textColor: "{colors.dark-on-primary-action}", rounded: "{rounded.small}", height: 48dp }
  primary-action-light: { backgroundColor: "{colors.light-primary-action}", textColor: "{colors.light-on-primary-action}", rounded: "{rounded.small}", height: 48dp }
  field: { rounded: "{rounded.small}", borderWidth: 1dp }
  ledger-row: { borderBottomWidth: 1dp, padding: 12dp }
  icon-badge: { rounded: "{rounded.extra-small}", size: 34dp }
---

# Poros Design System

## Overview

**Creative North Star — Swiss Monochrome & Signal Vermilion**

Poros is an architectural, Braun and Nothing OS-inspired Swiss utilitarian personal operating system. Ninety-five percent of every surface is crisp monochrome: disciplined grid alignment, hairline `1px` / `1dp` borders, flat tonal layering, and tabular numerals (`tnum` / `tabular-nums`) for every IDR amount, date, and timestamp.

**Key Characteristics**

- **Signature Dark Mode** (`#0A0A0B` obsidian canvas, `#151517` elevated panels, `#26262B` hairlines) paired with **Warm Architectural Paper Light Mode** (`#F5F5F3` canvas, `#FFFFFF` panels, `#DFDFDA` hairlines).
- **High-Contrast Monochrome Actions:** Primary buttons use `#F4F4F5` fill with `#0A0A0B` ink in dark mode, and `#111113` fill with `#FFFFFF` ink in light mode — never loud colored slabs.
- **Surgical Signal Vermilion:** `#FF4B3A` (dark) and `#D93829` (light) are reserved strictly for the Poros axis core, active status indicators, primary budget progress emphasis, and active navigation accents.
- **Tighter Geometry:** Crisp `8–12dp` (`8–12px`) corners on panels and cards, `6–8dp` (`6–8px`) on inputs, controls, and buttons. No oversized pill containers, decorative gradients, glows, or drop shadows.

## Color Architecture

### Surface & Ink Tokens

| Role | Dark Mode (Signature) | Light Mode (Warm Paper) | Usage |
|---|---|---|---|
| Canvas | `#0A0A0B` | `#F5F5F3` | Screen background, shell base |
| Elevated Surface / Panel | `#151517` | `#FFFFFF` | Cards, panels, dialogs, navigation rails |
| Secondary / Interactive Surface | `#1E1E22` | `#EBEBE7` | Inputs, segmented tracks, pressed states, secondary badges |
| Hairline Border / Divider | `#26262B` | `#DFDFDA` | `1px`/`1dp` panel borders, ledger dividers, field outlines |
| Primary Text | `#F4F4F5` | `#111113` | Headings, values, active labels |
| Secondary Text | `#9A9AA3` | `#66666E` | Metadata, captions, inactive icons/labels |
| Primary Action | `#F4F4F5` / `#0A0A0B` | `#111113` / `#FFFFFF` | Save, primary CTA, active segmented selection |
| Signal Accent (Vermilion) | `#FF4B3A` | `#D93829` | Poros core, active nav indicator, budget progress, live dots |

### Semantic Status Tokens (Distinct from Vermilion)

| Status | Dark Mode | Light Mode | Rule |
|---|---|---|---|
| Success / Under-budget / Synced | `#4ADE9F` | `#1E8E5A` | Income figures, positive net, synced status |
| Warning / Approaching Cap | `#F5B14C` | `#C67D14` | 80%+ budget threshold, pending sync, overdue caution |
| Destructive / Over-budget / Error | `#F43F5E` | `#BE123C` | Always paired with explicit icon or label so it never reads as Signal Vermilion |

### Poros DEV Variant (`com.jevon.personalos.dev`)

Production (`com.jevon.personalos`) owns Swiss Monochrome & Signal Vermilion across the app, logo, and all 4 widgets. To keep DEV widgets unmistakable on Samsung home screens, **Poros DEV** retains its **Warm Chocolate & Terracotta** widget color palette while sharing the revamped Swiss widget layout, typography, hairline spacing, and plain `"Quick Expense"` header (no redundant DEV badge):
- **Dark:** `#3B291F` surface, `#483127` panel, `#614538` hairline, `#FFBA9B` Terracotta accent, `#633B2C` action tile, `#FFF0E7` primary ink.
- **Light:** `#FBEBE1` surface, `#F5DFD2` panel, `#DFC2B2` hairline, `#823C26` Terracotta accent, `#8B422B` action tile, `#301C16` primary ink.

## Typography

- **Primary Family:** Bundled variable **Inter** (`@fontsource-variable/inter` on Web, `inter_variable.ttf` on Android) with crisp weight contrast (`400` / `500` / `600`).
- **Monospace Accent:** Clean monospace (`ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace` on Web; `FontFamily.Monospace` on Android) reserved strictly for technical identifiers, tabular micro-metadata, timestamps, and calendar feed/sync codes.
- **Tabular Numerals:** `font-variant-numeric: tabular-nums` (Web) and `fontFeatureSettings = "tnum"` (Android) on every IDR currency figure, date, time, progress count, and budget percentage.
- **Hierarchy by Scale, Weight & Space:** No uppercase kicker spam above headings, no gradient text, no color fills to manufacture hierarchy.

## Layout & Component Primitives

- **Flat Hairline Panels (`PorosCard` / `.poros-panel`):** Zero shadow elevation, `1dp`/`1px` hairline border (`#26262B` dark / `#DFDFDA` light), `10–12px` radius. Never nest cards inside cards.
- **Ledgers & Tables:** Full-width rows separated by hairline horizontal dividers instead of stacked boxes; right-aligned tabular IDR values; crisp inline actions.
- **Inputs & Segmented Controls:** Compact `6–8px` rounded rectangles on Secondary Surface with `1px` hairline borders and crisp focus states. Touch targets remain `>= 48dp` on Android and `>= 40px` on Web.
- **Navigation:**
  - **Web:** Hairline-bordered collapsible desktop sidebar + mobile top bar and bottom navigation with a crisp Signal Vermilion active indicator bar/dot and monochrome active typography.
  - **Android:** Hairline top-bordered bottom navigation bar (`600dp+` rail) with Signal Vermilion active indicator pip and monochrome active label/icon, plus a crisp high-contrast Quick Add action button.
- **Progressive Disclosure:** Preserve budget-first Money defaults, integer-minor-unit IDR formatting, and "More options" disclosure on Expense, Reminder, and Event editors across Web and Android.
- **Glance Widgets:** All 4 widgets (**Quick Expense**, **Budget Tracker**, **Today Overview**, **Upcoming Schedule**) share flat hairline monochrome containers, tabular figures, and surgical Vermilion emphasis on Production (Warm Chocolate & Terracotta on DEV), matched 1:1 by regenerated light/dark Samsung picker previews.

## Brand Mark

See [docs/design/poros-logo/README.md](design/poros-logo/README.md) for canonical SVG masters, Android adaptive/monochrome/DEV VectorDrawables, and Web/PWA icon assets.
