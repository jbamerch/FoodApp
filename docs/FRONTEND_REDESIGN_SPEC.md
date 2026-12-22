# FoodApp Storefront Redesign — Developer-Ready Business Requirements Specification (PRD)

**Approved Design System:** **Saffron & Slate** (Modern Warm Ordering Storefront — Separate Home Page `/` & High-Volume Menu Page `/menu`)  
**Role:** Senior Business Analyst (BA)  
**Audience:** Frontend & Backend Engineering Team  
**Scope:** Customer-facing storefront (`/` and `/menu`, plus shared Header, Footer, Item Modal, and Slide-Over Pickup Bag). Admin Portal (`/admin/*`) remains strictly isolated on its independent Light/Dark theme.

---

## 1. Executive Summary & Design Goals

1. **Multi-Restaurant Reusability:** One clean, high-converting storefront architecture that any restaurant owner (North Indian, Pizza, Italian, Chinese, American, Cafe) can re-brand in under 5 minutes via `/admin/settings` without touching code.
2. **High-Volume Menu Readiness:** Designed for real menus with **20–30+ items per category** (80–150 total items) using compact scannable cards, instant search, dietary filters, and graceful handling of mixed photo / no-photo dishes.
3. **Zero Hidden Mobile Scrolling:** Eliminates horizontal-scrolling category tabs on mobile. Uses a **pinned sticky Category Picker bar** that opens a **2-column Category Sheet** showing every category and item count at once.
4. **Locked Sticky Navigation Everywhere:** Top header stays pinned at all times; Desktop left Category Sidebar locks below the header while only dishes scroll; Mobile Category bar stays pinned beneath the header and Pickup Bag stays pinned at the bottom.
5. **Granular Visual Customization:** Every surface, text, border, button, badge, font, radius, and icon on the customer storefront is driven by CSS Custom Properties (`--sf-*`) stored in the `settings` table, backed by 1-click theme presets, Logo Color Extraction, and safe Reset-to-Default.

---

## 2. Page-by-Page Functional Requirements

### 2.1 Global Sticky Header (`views/partials/header.ejs`)
| Req ID | Element | Functional Requirement |
|---|---|---|
| `HDR-01` | **Always-Pinned Positioning** | Header uses `position: sticky; top: 0; z-index: 40;` with subtle bottom border and elevation shadow. **Critical CSS Rule:** No ancestor wrapper (`body`, `main`, `.app-shell`) may use `overflow: hidden` or `overflow-x: hidden`; use `overflow-x: clip` so sticky positioning never breaks. |
| `HDR-02` | **Brand Identity (Left)** | Displays uploaded Logo image (max height `36px`, auto width) OR customizable Restaurant Name in Display Serif with optional Accent Dot (`sf_show_brand_dot`). Clicking navigates to `/`. |
| `HDR-03` | **Conditional Branch Switcher** | **Hidden completely** when only 1 active branch exists. When 2+ active branches exist, renders a compact branch dropdown next to the brand (preserving existing `★` favorite branch cookie `foodapp_fav_branch`). |
| `HDR-04` | **Primary Navigation Links** | Desktop displays clean links (`Home`, `Menu`, plus admin-toggleable links such as `Coupons`, `Track Order`, `Account`). Active page shows a `2px` underline in `--sf-color-primary`. On Mobile (`< 768px`), secondary links collapse into a minimal slide-out menu drawer while `Brand`, `Menu`, and `Bag` remain directly accessible. |
| `HDR-05` | **Live Store Status & Prep Pill** | Desktop displays a compact status pill (`● Open • Ready in 20–25 min`) dynamically driven by `services/storeAvailability.js` and active branch Busy Mode. When closed or paused, displays `"Closed — Pre-order for [next open time]"` or `"Kitchen Paused"`. |
| `HDR-06` | **Pickup Bag Button (Right)** | Always visible on Desktop & Mobile. Shows `Bag` + live item count badge (`--sf-color-primary`). Clicking opens the Slide-Over Pickup Bag Drawer (`BAG-01`) without leaving the current page. |

---

### 2.2 Home Page (`/` — `views/home.ejs`)
The Home Page serves as the welcoming brand storefront and fast launcher into `/menu`. Every section below the Hero is **individually toggleable** (Show/Hide) in `/admin/settings`.

| Req ID | Section / Element | Functional Requirement |
|---|---|---|
| `HOM-01` | **Split Hero Card** | Rounded container (`var(--sf-radius-lg)`) with 2 columns on Desktop (`52%` copy / `48%` photo) stacking vertically on Mobile. Contains: (a) Eyebrow pill (auto-shows active branch/pickup status or custom `hero_eyebrow`), (b) Display Headline (`hero_title`), (c) 1–2 sentence subtitle (`hero_subtitle`), (d) Primary CTA (`Order Pickup Now →` linking to `/menu`), (e) Optional Secondary Outline CTA (`Hours & Location` smooth-scrolling to `#location`), (f) Right-side uploaded Hero Photo (`object-fit: cover`). |
| `HOM-02` | **Browse by Category Grid** | Toggleable (`sf_home_show_categories`, default `true`). Renders all active categories in a **3-column grid on Desktop / 2-column grid on Mobile** (zero horizontal scroll). Each card displays optional Category Icon (`ICO-01`), Category Name, live active dish count (e.g., `26 dishes`), and right arrow. Clicking navigates to `/menu?cat=<id>`. |
| `HOM-03` | **Customer Favorites (Featured Dishes)** | Toggleable (`sf_home_show_featured`, default `true`). Renders 4–6 featured/popular dishes (admin-flagged `is_featured = 1`, falling back to top active items) in the exact same **Dish Card** format used on `/menu` (`MNU-06`). Clicking opens the Item Customization Modal directly from Home. |
| `HOM-04` | **3-Pillar Story / Commitment Strip** | Toggleable (`sf_home_show_pillars`, default `true`). Clean 3-column card (stacks to 1-column on Mobile). Each pillar has: (a) Optional Icon or numbered kicker (`01 • Authentic Craft`), (b) Heading, (c) Short 2-line description. Fully editable in `/admin/settings`. |
| `HOM-05` | **Visit & Pickup (Location & Hours Card)** | Toggleable (`sf_home_show_location`, default `true`). Auto-populates Address, Phone (clickable `tel:` link), structured Weekly Operating Hours, and optional "Get Directions" / Google Map link directly from `res.locals.activeBranch` (no duplicate data entry). |
| `HOM-06` | **Minimal Footer** | Clean single-row footer with Restaurant Name, copyright, optional CMS links (Privacy / Terms / Refund Policy), and quiet Language selector (when multi-language is enabled). |

---

### 2.3 Menu Page (`/menu` — `views/menu.ejs`)
The Menu Page skips the large hero banner so customers land **immediately** on ordering controls and dishes.

| Req ID | Section / Element | Functional Requirement |
|---|---|---|
| `MNU-01` | **Compact Search & Filter Bar** | Directly beneath the Header. Includes: (a) Instant live search input (`Search 94 dishes...`) that filters across **all** active categories by item name or description with `< 50ms` client-side latency; (b) Quick filter chips: `All`, `Veg Only`, `Popular` (plus optional `Vegan` / `Gluten-Free` if items use those tags). |
| `MNU-02` | **Desktop Sticky Left Category Rail (`>= 1024px`)** | Fixed `250px` left column alongside the dish grid. Uses `position: sticky; top: calc(var(--sf-header-h) + 16px); max-height: calc(100vh - var(--sf-header-h) - 32px); overflow-y: auto;`. Once the rail reaches the top beneath the pinned header, it **locks in place** while only the dish list scrolls. Lists every active category with optional icon (`ICO-01`) and live item count pill. Active category uses `--sf-cat-active-bg` and `--sf-cat-active-text`. |
| `MNU-03` | **Mobile Pinned Category Bar (`< 1024px`)** | **Zero horizontal scrolling.** A full-width sticky bar locked directly beneath the mobile header (`position: sticky; top: var(--sf-header-h); z-index: 35;`) that **never scrolls away** even 30 items down. Shows `[Active Category Name] ([count])` on the left and `Categories ▾` on the right. |
| `MNU-04` | **Mobile 2-Column Category Sheet** | Tapping the Mobile Pinned Category Bar opens a clean modal/bottom-sheet displaying **all active categories in a 2-column grid** (Category Name, optional Icon, item count). Tapping any category selects it, closes the sheet, and smoothly scrolls the dish list to the top. |
| `MNU-05` | **High-Volume Dish Grid** | Desktop (`>= 768px`): **2-column grid** (`gap: 14px`); Mobile (`< 768px`): **1-column list** (`gap: 10px`). Optimized to comfortably browse 20–30+ items per category without visual fatigue. Supports URL deep-linking (`/menu?cat=<id>`). |
| `MNU-06` | **Dish Card (Graceful Mixed Photo & No-Photo)** | Card uses `--sf-bg-card`, `1px solid var(--sf-border-card)`, hover border `--sf-border-card-hover`. Contains: (a) Bold Dish Name, (b) Description clamped cleanly to **2 lines** (`-webkit-line-clamp: 2`), (c) Price (`--sf-text-price`) + optional subtle badges (`Veg`, `Popular`, `Sold Out`). **Photo Rule:** If `item.image` exists AND `sf_show_dish_photos !== 'off'`, displays a right-aligned `88×88px` rounded thumbnail with a floating circular `+` button. If `item.image` is empty (or photos are turned off), displays a crisp right-aligned `+ Add` button — **never renders empty image boxes or generic emoji placeholders**. |
| `MNU-07` | **Sold-Out / 86'd State** | Items marked out of stock (`is_available = 0`) render at `55%` opacity with a muted `Sold Out` tag and disabled `+` button. |
| `MNU-08` | **Sticky Mobile Bottom Pickup Bag Bar** | On Mobile (`< 1024px`), whenever cart quantity `> 0`, a full-width bar stays pinned at `bottom: 0` (`View Pickup Bag (3) • $24.97`) in `--sf-btn-primary-bg` / `--sf-btn-primary-text`. |

---

### 2.4 Item Customization Modal & Slide-Over Pickup Bag
| Req ID | Feature | Functional Requirement |
|---|---|---|
| `MOD-01` | **Item Detail & Customization Modal** | Triggered by clicking any dish card (or `+` when item has variations/extras). Displays full dish photo (only if uploaded), full unclamped description, base price, **all assigned Variation Groups** (honoring each group's configured `Radio Buttons` or `Dropdown` display style and required validation), **Extras** (checkboxes with `+price`), **Special Instructions** textarea, Quantity `- / +`, and dynamic live-priced `Add to Pickup Bag — $XX.XX` CTA. |
| `MOD-02` | **Fast 1-Tap Add (Simple Items)** | If a dish has **zero** variations and **zero** extras, clicking its `+` button adds 1 unit directly to the bag with a subtle non-blocking toast (`Added Garlic Naan`). Clicking the card body still opens the modal for notes/quantity. |
| `BAG-01` | **Slide-Over Pickup Bag Drawer** | Slides in from the right (`max-width: 400px` desktop, full-width mobile). Shows active branch name + estimated ready time, line items with chosen variations/extras summary, inline `- / +` quantity controls, compact Smart Upsell suggestions (optional), Subtotal, and `Proceed to Checkout` CTA (routes to existing `/checkout` with Stripe/Cash Cap, Scheduled Pickup, and SMS OTP). |

---

## 3. Complete Color & Visual Customization Requirements

Every visual element on the customer storefront **must** bind to CSS Custom Properties (`:root` variables injected into `views/partials/head.ejs` on non-admin pages). Changing any setting in `/admin/settings` immediately updates the live storefront without rebuilding Docker or Tailwind CSS.

### 3.1 Granular Color Token Matrix (Every Element on Page)

| Category | Setting Key | CSS Variable | Default (Saffron & Slate) | What It Controls |
|---|---|---|---|---|
| **Page & Surfaces** | `sf_bg_page` | `--sf-bg-page` | `#FAF7F2` | Main page background color (Home & Menu) |
| | `sf_bg_card` | `--sf-bg-card` | `#FFFFFF` | Dish cards, Category cards, Sidebar rail, Story strip, Search strip |
| | `sf_border_card` | `--sf-border-card` | `#EAE4DA` | Default `1px` border on cards, sidebar, inputs, and dividers |
| | `sf_border_card_hover` | `--sf-border-card-hover` | `#EA580C` | Card border highlight on hover / focus |
| **Header & Nav** | `sf_bg_header` | `--sf-bg-header` | `#FFFFFF` | Sticky top header background |
| | `sf_text_header` | `--sf-text-header` | `#18181B` | Brand name and header link text color |
| | `sf_border_header` | `--sf-border-header` | `#EAE4DA` | Bottom border line under sticky header |
| **Hero & Location** | `sf_bg_hero` | `--sf-bg-hero` | `#1C1917` | Home Hero card & Location/Hours dark card background |
| | `sf_text_hero` | `--sf-text-hero` | `#FFFFFF` | Hero headline & Location card heading text |
| | `sf_text_hero_muted` | `--sf-text-hero-muted` | `#D6D3D1` | Hero subtitle & Location card body text |
| | `sf_hero_badge_bg` | `--sf-hero-badge-bg` | `#3B2314` | Hero eyebrow pill background |
| | `sf_hero_badge_text` | `--sf-hero-badge-text` | `#FDBA74` | Hero eyebrow pill text |
| **Buttons & Brand** | `sf_color_primary` | `--sf-color-primary` | `#EA580C` | Primary accent (active nav underline, arrows, Bag count pill, hover accents) |
| | `sf_btn_primary_bg` | `--sf-btn-primary-bg` | `#EA580C` | Primary CTA buttons (`Order Pickup`, `Checkout`, Mobile Bag bar, `+ Add` hover) |
| | `sf_btn_primary_text` | `--sf-btn-primary-text` | `#FFFFFF` | Text inside primary buttons |
| | `sf_btn_primary_hover` | `--sf-btn-primary-hover` | `#C2410C` | Primary button hover background |
| | `sf_btn_bag_bg` | `--sf-btn-bag-bg` | `#18181B` | Header `Bag` button background |
| | `sf_btn_bag_text` | `--sf-btn-bag-text` | `#FFFFFF` | Header `Bag` button text |
| **Typography** | `sf_text_heading` | `--sf-text-heading` | `#18181B` | Section headings, dish titles, category titles |
| | `sf_text_body` | `--sf-text-body` | `#57534E` | Dish descriptions, story paragraphs |
| | `sf_text_muted` | `--sf-text-muted` | `#78716C` | Item counts, placeholders, helper captions |
| | `sf_text_price` | `--sf-text-price` | `#18181B` | Dish prices on cards and modals |
| **Categories** | `sf_cat_active_bg` | `--sf-cat-active-bg` | `#FFF7ED` | Active category background in Desktop Rail & Mobile Sheet |
| | `sf_cat_active_text` | `--sf-cat-active-text` | `#C2410C` | Active category text & count color |
| **Badges** | `sf_badge_veg_bg` | `--sf-badge-veg-bg` | `#DCFCE7` | `Veg` tag background |
| | `sf_badge_veg_text` | `--sf-badge-veg-text` | `#15803D` | `Veg` tag text |
| | `sf_badge_pop_bg` | `--sf-badge-pop-bg` | `#FFEDD5` | `Popular` tag background |
| | `sf_badge_pop_text` | `--sf-badge-pop-text` | `#C2410C` | `Popular` tag text |
| **Footer** | `sf_bg_footer` | `--sf-bg-footer` | `#18181B` | Footer background color |
| | `sf_text_footer` | `--sf-text-footer` | `#D6D3D1` | Footer text & links |

### 3.2 Quick Presets, Logo Color Generator & Safety Guardrails
| Req ID | Requirement |
|---|---|
| `CLR-01` | **1-Click Color Presets:** Admin Settings provides 5 curated 1-click starter palettes that auto-fill all 26 color tokens above while still allowing individual overrides: **(1) Saffron & Slate** *(Indian default)*, **(2) Napoli Crimson** *(Pizza — `#FFFDF9` page, `#C8232C` primary)*, **(3) Forest Bistro** *(Upscale — `#F6F1E7` page, `#1B3B2B` primary, `#B48A3E` accent)*, **(4) Midnight Gold** *(Dark — `#14110F` page, `#1D1815` cards, `#E2B96F` accent)*, **(5) Pure Minimal** *(Clean White `#FFFFFF`, `#111827` primary)*. |
| `CLR-02` | **Extract Palette from Logo:** Keeps and upgrades existing logo color extractor — clicking *"Generate Palette from Logo"* samples the dominant brand color and auto-calculates safe, harmonious `--sf-color-primary`, `--sf-btn-primary-bg`, `--sf-btn-primary-hover`, and `--sf-cat-active-bg/text` tokens. |
| `CLR-03` | **Typography & Corner Radius Controls:** Admin can select **Font Pairing** (`Fraunces + Plus Jakarta Sans`, `DM Serif Display + Inter`, `Space Grotesk + DM Sans`, `Cormorant Garamond + Inter`) and **Corner Style** (`Crisp 6px`, `Modern 14px` [default], `Soft 22px`). |
| `CLR-04` | **WCAG Contrast Warning & Reset:** Each paired Background/Text color picker in `/admin/settings` calculates live luminance contrast; if `< 4.5:1`, displays a gentle non-blocking warning (`Low contrast — text may be hard to read`). Includes a prominent **"Reset Colors to Default"** button. |
| `CLR-05` | **Live Mini-Preview Card:** Inside `/admin/settings` → **Colors & Theme**, display a live preview snippet (Mini Header + Sample Dish Card + Primary Button + Active Category Row) that updates in real time as the admin drags any color picker before clicking Save. |

---

## 4. Icons & Imagery Customization Requirements

| Req ID | Area | Functional Requirement |
|---|---|---|
| `ICO-01` | **Category Icons** | Setting `sf_show_category_icons` (`Off` [default] or `On`). When enabled, each category renders its assigned icon from our self-hosted **40 transparent SVG Food Icons** (`/public/icons/food/*.svg` across Indian, Italian/Pizza, Chinese, American, Drinks) OR a custom uploaded PNG/SVG icon. Icons are picked visually via the existing **Food Icon Picker modal** in `/admin/menu` (no manual text entry). |
| `ICO-02` | **Dish Photos** | Setting `sf_show_dish_photos`: **`Auto (Show only when uploaded)`** [default], or **`Off (Text-only menu)`**. Uploaded photos are cropped cleanly (`object-fit: cover`, `1:1` square on cards, `16:9` header in modal). Dishes without photos never show placeholder icons. |
| `ICO-03` | **Home Pillar / Commitment Icons** | Each of the 3 Home Story/Commitment pillars supports an optional icon selected from a **Visual Icon Picker Grid** (curated set of 30+ clean Lucide/SVG hospitality icons: flame, spice/leaf, clock, utensils, award, heart, truck, star, etc.) or numbered labels (`01`, `02`, `03`). |
| `ICO-04` | **Hero Photo & Brand Logo** | Admin uploads Hero Photo (`recommended 1400×900px`) and Brand Logo (`PNG/SVG/WebP with transparent background`) directly in `/admin/settings`, with instant thumbnail preview and a `Remove` button. |

---

## 5. Admin Settings UI Organization (`/admin/settings`)

To keep `/admin/settings` clean and easy to navigate, organize storefront customization into clear tabs:
1. **Colors & Theme:** 1-click Presets, Logo Color Extractor, Live Preview Card, grouped Color Pickers (*Page & Cards*, *Header & Hero*, *Buttons & Accents*, *Text & Badges*), Font Pairing, Corner Radius, Reset button.
2. **Home Page:** Hero Title/Subtitle/Eyebrow/Photo, toggles for *Category Grid*, *Customer Favorites*, *3-Pillar Story* (with visual icon picker), and *Location & Hours*.
3. **Menu Display:** `sf_show_dish_photos` (`Auto` / `Off`), `sf_show_category_icons` (`On` / `Off`), default Veg/Popular filter visibility, items-per-row density (`Comfortable` / `Compact`).
4. **Header & Navigation:** Brand Logo upload, toggle optional nav links (`Coupons`, `Track Order`), show/hide Live Prep-Time Pill.

---

## 6. Non-Functional Requirements & Acceptance Criteria

| ID | Criterion | Measurable Standard |
|---|---|---|
| `NFR-01` | **Sticky Scroll Integrity** | Verified on Chrome, Safari (iOS & macOS), and Firefox: Header stays at `top: 0` at all times; Desktop Category Rail locks beneath Header while 26+ items scroll; Mobile Category Bar stays locked beneath Header and Bag Bar stays locked at `bottom: 0`. |
| `NFR-02` | **Responsive Breakpoints** | Zero horizontal overflow (`document.documentElement.scrollWidth <= window.innerWidth`) at `360px`, `390px`, `768px`, `1024px`, and `1440px`. |
| `NFR-03` | **High-Volume Menu Speed** | Menu with 120+ items across 12 categories renders in `< 300ms`; live search and category switching update in `< 30ms` client-side with zero page reload. |
| `NFR-04` | **Admin Isolation** | Changing any `sf_*` storefront color token has **zero effect** on `/admin/*` pages, which continue using their dedicated high-contrast Light/Dark toggle. |
| `NFR-05` | **Backward Compatibility** | 100% compatible with existing Multi-Branch switching & favorites, Multi-Group Variations (Radio/Dropdown), Extras, Stripe + Cash Cap, SMS OTP verification, Scheduled Pickup, Busy Mode, Kitchen Tablet alerts, and Thermal Printing. |

---

## 7. Engineering Implementation Plan (Handoff Checklist)

1. **Migration (`migrations/20261222000007_saffron_storefront_tokens.js`):**
   - Idempotent `INSERT IGNORE` of all default `sf_*` color, typography, radius, and visibility keys into `settings`.
2. **Dynamic CSS Token Injection (`views/partials/head.ejs` + `src/tailwind.input.css`):**
   - Load selected Google Font pairing on customer pages only.
   - Inject `:root { --sf-bg-page: ...; }` from `settings` with safe hex validation.
   - Add scoped `.sf-*` layout rules with `overflow-x: clip` and sticky offsets.
3. **Storefront Views (`views/partials/header.ejs`, `views/home.ejs`, `views/menu.ejs`, `views/partials/footer.ejs`):**
   - Implement the new Saffron & Slate Home Page, High-Volume Menu Page, Mobile Category Sheet, Item Customization Modal, and Slide-Over Pickup Bag Drawer.
4. **Client Controller (`public/js/menu.js`):**
   - Wire instant client-side search, `All / Veg / Popular` chips, Desktop Rail + Mobile Category Sheet switching, deep-link `?cat=` handling, mixed photo/no-photo card rendering, and live Bag Drawer updates.
5. **Admin Customizer (`views/admin/settings.ejs` + `routes/admin.js`):**
   - Add the **Colors & Theme** tab (5 Presets, Logo Extractor, Live Mini-Preview, all 26 color pickers, contrast checker, Reset button) + **Home Page** & **Menu Display** controls.
6. **QA Verification & Deployment:**
   - Syntax-check all JS/EJS, verify Desktop + Mobile sticky behavior with 94-item Delhi Palace menu JSON, commit, and push to `origin/main` for Linux Docker build → Unraid Compose deployment.
