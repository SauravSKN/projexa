# PROJEXA Design System (Warm Studio)

PROJEXA uses **one** unified Warm Studio design system across all three roles (`student`, `mentor`, `admin`).

## Color Tokens

| Token | Hex | Usage |
| :--- | :--- | :--- |
| `--bg-canvas` | `#F8F6F2` | Application background |
| `--bg-surface` | `#FFFEFA` | Cards, sidebar, header, inputs |
| `--bg-subtle` | `#F2ECE3` | Hover states, neutral pills |
| `--text-ink` | `#2D211C` | Primary headings and body text |
| `--text-muted` | `#61524B` | Secondary labels and metadata |
| `--accent-primary` | `#A54D39` | Primary actions and active nav |
| `--accent-hover` | `#893B29` | Primary hover state |
| `--bg-cream` / `--bg-mint` / `--bg-blush` | `#FFEAC5` / `#E4F5EA` / `#FFF0EE` | Semantic info, success, error surfaces |

## Typography & Accessibility

- **Display:** `Plus Jakarta Sans Variable` (`--font-display`)
- **Body:** `DM Sans Variable` (`--font-body`) with `tabular-nums` for statistics
- **Accessibility:** Visible 2px focus rings (`:focus-visible`), skip-to-content link, Escape-to-close mobile drawer, text labels paired with status colors, and `prefers-reduced-motion` support.
- **Responsive Shell:** Collapsible desktop sidebar (`w-64` / `w-16`) and mobile slide-over drawer.
- **Standardized Modals & Inline Validation (Phase 03.10.1):** Shared `Modal` (`sm` / `md` / `lg` / `xl`) with sticky header, internal body scrolling, stack-aware Escape/z-index, focus restoration, in-modal `<Notice tone="error">`, `<Field required error={...}>` with `#B42318` invalid borders, and `Button variant="danger"` for destructive actions.
- **Standardized Buttons & Tabs:** Shared `TabButton` (`role="tablist"` / `role="tab"`, `shrink-0 whitespace-nowrap`, active `--accent-primary` `#A54D39` + white ink, inactive `--bg-subtle` `#F2ECE3` neutral fill + `--border-warm` border with `--bg-subtle-hover` `#E8DDD1` hover and `--bg-subtle-active` `#DFD2C3` pressed states); `Button` variants (`primary`, `secondary` with `--bg-subtle` fill + `--border-strong` border, `danger` `#B42318`, and `ghost`) using `min-h-[2rem]` / `min-h-[2.5rem]` and `shrink-0` so labels never clip or overflow vertically; `PasswordInput` with independent Eye/EyeOff visibility toggles across all password inputs.
