# PROJEXA Design System (Role-Themed)

PROJEXA uses **one** unified shell across all three roles (`student`, `mentor`, `admin`), themed with role-specific colour tokens via `data-theme` (`auth`, `student`, `mentor`, `admin`).

## Role Colour Palettes

| Theme | Primary | Hover | Accent | Sidebar Gradient | Canvas | Cards / Body Text |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Student & Auth** (`auth`, `student`) | `#6D28D9` | `#5B21B6` | `#DB2777` | `#4C1D95` → `#7C3AED` | `#F5F3FF` | `#FFFFFF` (frosted) / `#1E1B2E` |
| **Mentor** (`mentor`) | `#BE185D` | `#9D174D` | `#0F766E` | `#134E4A` → `#0F766E` | `#FDF2F8` | `#FFFFFF` (frosted) / `#1E1B2E` |
| **Admin** (`admin`) | `#C2410C` | `#9A3412` | `#0369A1` | `#172033` → `#273653` | `#FFF7ED` | `#FFFFFF` (frosted) / `#1E1B2E` |

## Shared Neutral & Semantic Tokens

| Token | Value | Usage |
| :--- | :--- | :--- |
| `--text-ink` | `#1E1B2E` | Primary headings and body text across all themes |
| `--text-muted` | `#524B68` | Secondary labels and metadata |
| `--color-success` / `--color-success-bg` | `#15653A` / `#E8F7EE` | Success text and surface |
| `--color-warning` / `--color-warning-bg` | `#854D0E` / `#FEF3C7` | Warning text and surface |
| `--color-danger` / `--color-danger-bg` | `#B42318` / `#FFF0EE` | Error / destructive text and surface |
| `--color-info` / `--color-info-bg` | `#0369A1` / `#E0F2FE` | Informational text and surface |

## Typography & Accessibility

- **Display:** `Plus Jakarta Sans Variable` (`--font-display`)
- **Body:** `DM Sans Variable` (`--font-body`) with `tabular-nums` for statistics
- **Accessibility:** Visible 2px focus rings (`:focus-visible`), skip-to-content link, Escape-to-close mobile drawer, text labels paired with status colors, WCAG AA contrast across all role palettes, and `prefers-reduced-motion` support.
- **Responsive Shell:** Collapsible desktop sidebar (`w-64` / `w-16`) and mobile slide-over drawer.
- **Standardized Modals & Inline Validation (Phase 03.10.1):** Shared `Modal` (`sm` / `md` / `lg` / `xl`) with sticky header, internal body scrolling, stack-aware Escape/z-index, focus restoration, in-modal `<Notice tone="error">`, `<Field required error={...}>` with `#B42318` invalid borders, and `Button variant="danger"` for destructive actions.
- **Standardized Buttons & Tabs:** Shared `TabButton` (`role="tablist"` / `role="tab"`, `shrink-0 whitespace-nowrap`, active role `--accent-primary` + white ink, inactive role `--bg-subtle` neutral fill + `--border-warm` border with `--bg-subtle-hover` hover and `--bg-subtle-active` pressed states); `Button` variants (`primary`, `secondary` with `--secondary-bg` fill + `--secondary-border` border, `outline`, `danger` `#B42318`, and `ghost`) using `min-h-[2rem]` / `min-h-[2.5rem]` and `shrink-0` so labels never clip or overflow vertically; `PasswordInput` with independent Eye/EyeOff visibility toggles across all password inputs.
