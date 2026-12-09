# Dubard Brand DNA

This document extracts the reusable visual identity of SlipDesk for TerraLearn and SkillPass. It describes visual tokens and component patterns; it does not prescribe desktop page layouts.

## 1. Core palette

### Brand colors

| Role | Hex | RGB | Usage |
|---|---|---|---|
| Deep Navy / primary | `#002147` | `0, 33, 71` | Brand surfaces, headers, primary text on light surfaces, primary app actions |
| Emerald / accent and success | `#50C878` | `80, 200, 120` | Accent, success, focus, active states, brand calls to action |
| Emerald hover / dark emerald | `#3AA85F` | `58, 168, 95` | Hover state for emerald actions |
| Emerald pale | `#A7F3C4` | `167, 243, 196` | Shimmer highlight and soft emerald surface accents |

The navy and emerald pair is deliberately high-contrast:

- On `#002147`, use white or `#50C878`.
- On `#50C878`, use `#002147` or dark navy text.
- Do not use `#50C878` as body text on white when contrast is important; reserve it for accents and large brand marks.

### Neutral slate scale

| Token | Hex |
|---|---|
| Slate 50 | `#F8FAFC` |
| Slate 100 | `#F1F5F9` |
| Slate 200 | `#E2E8F0` |
| Slate 300 | `#CBD5E1` |
| Slate 400 | `#94A3B8` |
| Slate 500 | `#64748B` |
| Slate 600 | `#475569` |
| Slate 700 | `#334155` |
| Slate 800 | `#1E293B` |
| Slate 900 | `#0F172A` |
| Slate 950 | `#020617` |

Frequently used neutral values:

- Page background: `#F8FAFC` (`slate-50`)
- Primary text: `#002147` or `#0F172A` / `#1E293B`
- Secondary text: `#64748B` (`slate-500`) or `#94A3B8` (`slate-400`)
- Borders: `#E2E8F0` (`slate-200`)
- Subtle backgrounds: `#F1F5F9` (`slate-100`)
- Light separators: `#E2E8F0` / `slate-100`

### Gray scale

The implementation uses Tailwind gray scale less often than slate. The exact Tailwind defaults are:

| Token | Hex |
|---|---|
| Gray 50 | `#F9FAFB` |
| Gray 100 | `#F3F4F6` |
| Gray 200 | `#E5E7EB` |
| Gray 300 | `#D1D5DB` |
| Gray 400 | `#9CA3AF` |
| Gray 500 | `#6B7280` |
| Gray 600 | `#4B5563` |
| Gray 700 | `#374151` |
| Gray 800 | `#1F2937` |
| Gray 900 | `#111827` |
| Gray 950 | `#030712` |

Prefer slate for SlipDesk's primary neutral system. Use gray only when matching existing Tailwind defaults or generic neutral components.

### Semantic colors

| Role | Hex / Tailwind reference |
|---|---|
| Success | `#50C878` / Emerald |
| Success tint | `#F0FDF4` / `green-50` |
| Success border | `#86EFAC` / `green-300` |
| Error / destructive | `#DC2626` / `red-600` |
| Warning | `#F59E0B` / `amber-500` |
| Warning text | `#92400E` / `amber-800` |
| Warning surface | `#FFFBEB` / `amber-50` |
| Info | `#3B82F6` / `blue-500` |

### CSS variable theme

The app theme is declared in `globals.css` and uses OKLCH values. The user-facing brand equivalents are:

```css
:root {
  --background: /* warm off-white: oklch(0.98 0.01 60) */;
  --foreground: /* soft charcoal: oklch(0.2 0.02 60) */;
  --card: /* very light warm: oklch(0.99 0.01 60) */;
  --primary: /* brand green: oklch(0.65 0.2 150), approx. #50C878 */;
  --primary-foreground: /* oklch(0.98 0.01 60) */;
  --muted: /* oklch(0.93 0.01 60) */;
  --muted-foreground: /* oklch(0.45 0.02 60) */;
  --border: /* oklch(0.88 0.01 60) */;
  --input: /* oklch(0.95 0.01 60) */;
  --ring: var(--primary);
  --radius: 0.625rem;
}
```

Use the literal navy/emerald/slate values for cross-product brand components. The CSS variables are appropriate for product-specific light/dark app surfaces.

## 2. Typography

### Font families

SlipDesk has two complementary font systems:

**Premium marketing system**

- Display: `'Libre Baskerville', Georgia, serif`
- UI and body: `'DM Sans', sans-serif`
- Technical labels and data: `'DM Mono', monospace`

**Application system**

- Sans: Geist Sans, variable `--font-geist-sans`
- Mono: Geist Mono, variable `--font-geist-mono`
- In components that use explicit inline styles, DM Sans and DM Mono remain common fallbacks.

The code exposes `DM Sans` through the Google Fonts import and Geist through Next.js' local `next/font/google` configuration.

### Heading sizes and line heights

| Element | Size | Weight | Line height | Letter spacing |
|---|---:|---:|---:|---:|
| Marketing hero | `clamp(2rem, 5.5vw, 4rem)` = 32-64px | 400-700 (Libre Baskerville) | `1.12` | Default |
| Marketing section heading | `3xl` to `4xl` = 30-36px | 400-700 | `1.25` / tight | Default |
| Page H1 | `26px` | `800` | Default | `-0.02em` |
| Major card H2 | `19px` | `800` | Default | Default |
| Authentication H1/brand | `24px` | `700` | Default | Default |
| Modal title | `18px` / `14px` depending context | `600-700` | Default | Default |
| Small card title | `14px` | `700-800` | Default | Default |

For standard body copy:

- Marketing body: 16-18px, weight 300-400, `1.625` line height
- App body: 13-14px, default line height
- Compact labels: 11-12px, often `font-mono`, `text-transform: uppercase`, and wide tracking
- Eyebrow label: 10px, weight 600, `letter-spacing: 0.08em`

Reusable tracking values found in the interface:

- Tight tracking: `-0.02em`
- Standard tracking-tight: `-0.025em`
- Technical uppercase tracking: `0.05em` to `0.08em`
- Input/payment labels: `0.05em` / `tracking-wider`

## 3. Shapes

The visual system uses deliberately soft but controlled radii.

| Surface | Radius |
|---|---:|
| Base design radius | `0.625rem` / `10px` |
| Small controls and status chips | `8px` / `rounded-lg` |
| Buttons and inputs | `10px-12px` |
| Standard app cards | `16px` |
| Authentication and modal cards | `16px` / `rounded-2xl` |
| Large marketing cards and panels | `16px-24px` |
| Pill-shaped badges | `9999px` / `rounded-full` |

Precise radii observed in components:

- Module card: `16px`
- Module primary/ghost button: `11px`
- Standard Tailwind primary button: `12px`
- Input: `12px`
- Modal: `16px`
- Small icon tile: `11px-12px`
- Compact status chip/badge: `9999px`

## 4. Shadows

SlipDesk resolves Tailwind shadow utilities to the standard CSS box-shadow values below.

### Card shadows

**`shadow-sm`**

```css
box-shadow:
  0 1px 2px 0 rgb(0 0 0 / 0.05);
```

Used for authentication cards and restrained light surfaces.

**`shadow-lg`**

```css
box-shadow:
  0 10px 15px -3px rgb(0 0 0 / 0.1),
  0 4px 6px -4px rgb(0 0 0 / 0.1);
```

Used for marketing cards, dropdowns, and elevated panels.

**Colored emerald hover shadow**

```css
box-shadow:
  0 10px 15px -3px rgb(16 185 129 / 0.10),
  0 4px 6px -4px rgb(16 185 129 / 0.10);
```

When the implementation uses `hover:shadow-lg hover:shadow-emerald-50`, the colored variant adds a soft emerald tint rather than the darker neutral elevation.

**Toast shadow**

The toast uses `shadow-lg shadow-slate-200/60`, conceptually resolved as:

```css
box-shadow:
  0 10px 15px -3px rgb(226 232 240 / 0.60),
  0 4px 6px -4px rgb(226 232 240 / 0.60);
```

### Modal shadows

**`shadow-xl`**

```css
box-shadow:
  0 20px 25px -5px rgb(0 0 0 / 0.1),
  0 8px 10px -6px rgb(0 0 0 / 0.1);
```

Used for payslip previews, bulk-upload dialogs, confirmation surfaces, and demo dialogs.

**`shadow-2xl`**

```css
box-shadow:
  0 25px 50px -12px rgb(0 0 0 / 0.25);
```

Used for major marketing panels and checkout/payment modal surfaces.

The modal standard is: navy/slate backdrop at 45% opacity, 16px card radius, white or theme card surface, and `shadow-xl` or `shadow-2xl`.

## 5. Component styles

### Primary button

The default brand primary action is emerald with navy text. Use a 10-12px radius, 13-14px semibold/bold text, and no heavy shadow.

```tsx
<button
  type="button"
  style={{
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    minHeight: 40,
    padding: "9px 16px",
    borderRadius: 11,
    border: "none",
    background: "#50C878",
    color: "#002147",
    fontFamily: "'DM Sans', sans-serif",
    fontSize: 13,
    fontWeight: 700,
    cursor: "pointer",
  }}
>
  Continue
</button>
```

Tailwind equivalent:

```tsx
<button className="inline-flex items-center justify-center gap-2 min-h-10 px-4 py-2.5 rounded-xl bg-[#50C878] text-[#002147] text-sm font-bold hover:bg-[#3AA85F] disabled:cursor-not-allowed disabled:opacity-40 transition-colors">
  Continue
</button>
```

Dark primary variant:

```tsx
<button className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#002147] text-white text-sm font-semibold hover:bg-[#002147]/80 transition-colors">
  Continue
</button>
```

### Input

The standard input is white or warm light, uses a 1px slate border, 12px radius, 14px text, and an emerald focus ring.

```tsx
<input
  type="text"
  placeholder="Enter a value"
  style={{
    width: "100%",
    minHeight: 44,
    boxSizing: "border-box",
    border: "1px solid #E2E8F0",
    borderRadius: 12,
    background: "#FFFFFF",
    color: "#1E293B",
    padding: "10px 16px",
    fontFamily: "'DM Sans', sans-serif",
    fontSize: 14,
    outline: "none",
  }}
/>
```

Tailwind/React equivalent:

```tsx
<input
  className="w-full px-4 py-3 text-sm border border-slate-200 rounded-xl bg-white text-slate-800 placeholder-slate-300 focus:outline-none focus:ring-2 focus:ring-[#50C878] focus:border-transparent transition-all"
  placeholder="Enter a value"
/>
```

Field label pattern:

```tsx
<label className="block text-xs font-mono text-slate-400 uppercase tracking-wider mb-1.5">
  Field label
</label>
```

### Card

The standard application card is quiet rather than heavily shadowed: 1px border, 16px radius, white/warm card fill, and restrained 20-22px padding.

```tsx
<section
  style={{
    background: "#FFFFFF",
    border: "1px solid #E2E8F0",
    borderRadius: 16,
    padding: 22,
  }}
>
  <h2
    style={{
      margin: "0 0 8px",
      color: "#002147",
      fontFamily: "'DM Sans', sans-serif",
      fontSize: 19,
      fontWeight: 800,
      letterSpacing: "-0.01em",
    }}
  >
    Card title
  </h2>
  <p
    style={{
      margin: 0,
      color: "#64748B",
      fontFamily: "'DM Sans', sans-serif",
      fontSize: 13,
      lineHeight: 1.6,
    }}
  >
    Supporting content.
  </p>
</section>
```

Tailwind equivalent:

```tsx
<section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
  <h2 className="text-lg font-bold text-[#002147]">Card title</h2>
  <p className="mt-2 text-sm leading-relaxed text-slate-500">
    Supporting content.
  </p>
</section>
```

### Modal card

```tsx
<div
  role="dialog"
  aria-modal="true"
  className="relative w-full max-w-md rounded-2xl bg-white p-6 shadow-xl"
  style={{ border: "1px solid #E2E8F0" }}
>
  {/* Modal content */}
</div>
```

Backdrop:

```css
background: rgb(0 33 71 / 0.45);
```

For the confirmation-dialog pattern, use the same modal shell with a destructive icon surface:

```css
background: rgb(220 38 38 / 0.18);
border: 1px solid rgb(220 38 38 / 0.35);
color: #DC2626;
border-radius: 12px;
```

## 6. Interaction and density rules

- Buttons: 40px minimum target height; 44px is preferred on mobile.
- Inputs: 44px minimum target height.
- Mobile horizontal page padding: 16px.
- Mobile card padding: 20-24px.
- Page-to-page vertical rhythm: 16px, 24px, 32px.
- Keep corners crisp but soft: 10-16px for controls and cards.
- Use pill shapes for statuses and short category labels, not primary mobile actions.
- Use 1px borders instead of heavy shadows for most application cards.
- Reserve `shadow-xl` and `shadow-2xl` for overlays and major marketing surfaces.
- Use emerald for active/focused/success states; use navy for authoritative text and dark surfaces.
