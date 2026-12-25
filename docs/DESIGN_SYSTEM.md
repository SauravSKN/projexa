# PROJEXA Design System (Ink-Indigo & Violet)

PROJEXA uses **one** unified shell across all three roles (`student`, `mentor`, `admin`) sharing the ink-indigo and violet colour family with Light and Dark modes. **The login and auth pages (`[data-theme='auth']`) remain unchanged** (original violet styling, button shape, video overlay, and `ProjexaMark` logo).

## Role Colour Palettes (Light Mode)

| Theme | Primary | Hover | Sidebar Gradient | Canvas | Surface / Body Text / Border |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Student** (`student`) | `#6D28D9` | `#5B21B6` | `#1E1B4B` → `#5B21B6` | `#F6F5FC` | `#FFFFFF` / `#1C1A33` / `#E3E0F2` |
| **Mentor** (`mentor`) | `#A21CAF` | `#86198F` | `#1E1B4B` → `#86198F` | `#F6F5FC` | `#FFFFFF` / `#1C1A33` / `#E3E0F2` |
| **Admin** (`admin`) | `#4338CA` | `#3730A3` | `#1E1B4B` → `#3730A3` | `#F6F5FC` | `#FFFFFF` / `#1C1A33` / `#E3E0F2` |
| **Auth / Login** (`auth`, unchanged) | `#6D28D9` | `#5B21B6` | N/A (split video layout) | `#F5F3FF` | `#FFFFFF` / `#1E1B2E` / `#E2DCF5` |

## Dark Mode Palette (Dashboards Only — Auth Unchanged)

| Token | Value | Usage |
| :--- | :--- | :--- |
| `--bg-canvas` | `#0F0E1A` | Application background |
| `--bg-surface` | `#1A1830` | Cards, panels, modals |
| `--bg-raised` | `#24213F` | Inputs, secondary surfaces, raised tiles |
| `--text-ink` | `#EDEBFA` | Primary headings and body text |
| `--text-muted` | `#B4B0D0` | Secondary labels and metadata |
| `--border-warm` | `#34305A` | Card and layout borders |
| Role Dark Accents | Student `#C4B5FD` · Mentor `#F0ABFC` · Admin `#A5B4FC` | Lighter text and icons on dark surfaces |

## Shared Semantic & Brand Tokens

| Token | Light / Dark | Usage |
| :--- | :--- | :--- |
| `--color-success` / `--color-success-bg` | `#15653A` / `#E8F7EE` · `#6EE7B7` / `#064E3B` | Success text and surface |
| `--color-warning` / `--color-warning-bg` | `#854D0E` / `#FEF3C7` · `#FCD34D` / `#451A03` | Warning text and surface |
| `--color-danger` / `--color-danger-bg` | `#B42318` / `#FFF0EE` · `#FCA5A5` / `#450A0A` | Error / destructive text and surface (non-shifting) |
| `--color-info` / `--color-info-bg` | `#0369A1` / `#E0F2FE` · `#93C5FD` / `#172554` | Informational text and surface |
| `ProjexaMark` | `#4C1D95` → `#6D28D9` → `#DB2777` | Exact login-page brand mark reused unchanged across all dashboards |

## Typography & Accessibility

- **Display:** `Plus Jakarta Sans Variable` (`--font-display`)
- **Body:** `DM Sans Variable` (`--font-body`) with `tabular-nums` for statistics
- **Accessibility:** Visible 2px focus rings (`:focus-visible`), skip-to-content link, Escape-to-close mobile drawer, text labels paired with status colors, WCAG AA contrast across all role palettes, and `prefers-reduced-motion` support.
- **Responsive Shell:** Collapsible desktop sidebar (`w-64` / `w-16`) and mobile slide-over drawer.
- **Standardized Modals & Inline Validation (Phase 03.10.1):** Shared `Modal` (`sm` / `md` / `lg` / `xl`) with sticky header, internal body scrolling, stack-aware Escape/z-index, focus restoration, in-modal `<Notice tone="error">`, `<Field required error={...}>` with `#B42318` invalid borders, and `Button variant="danger"` for destructive actions.
- **Standardized Buttons & Tabs:** Shared `TabButton` (`role="tablist"` / `role="tab"`, `shrink-0 whitespace-nowrap`, active role `--accent-primary` + white ink, inactive role `--bg-subtle` neutral fill + `--border-warm` border with `--bg-subtle-hover` hover and `--bg-subtle-active` pressed states); `Button` variants (`primary`, `secondary` with `--secondary-bg` fill + `--secondary-border` border, `outline`, `danger` `#B42318`, and `ghost`) using `min-h-[2rem]` / `min-h-[2.5rem]` and `shrink-0` so labels never clip or overflow vertically; `PasswordInput` with independent Eye/EyeOff visibility toggles across all password inputs.
