# FoodApp Storefront Redesign — Design Analysis & BA Requirements Specification

**Reference Inspiration:** `https://masalat.com/` (**Masala Theory**)  
**Prepared Roles:** Lead Web Designer & Business Analyst (BA)  
**Target:** Multi-restaurant customizable customer storefront (North Indian, Pizza, Italian, Chinese, American, etc.)

---

## Part 1 — Deconstruction of `masalat.com` & Why Our Current Storefront Feels Cluttered

### 1.1 How `masalat.com` Works Visually & Structurally
`masalat.com` is a restrained, Michelin-style single-page editorial layout built around **high contrast, generous negative space, and strict visual hierarchy**:

1. **Alternating Black & White Rhythm:**
   - **Hero (`100vh`):** Full-bleed overhead moody food photography with a dark vignette. Left-aligned 2-line serif headline (`Cormorant Garamond`), 1-sentence muted sans-serif subtitle (`Inter`), a single razor-sharp rectangular ghost button (`Explore Menu`, `1px solid #fff`), and a quiet italicized allergen notice anchored at bottom-center.
   - **Our Story (`#about`):** Pure white (`#FFFFFF`) 2-column split — left heading with a short warm-gold accent bar (`w-16 h-1 bg-[#D4AF37]`) + 2 concise paragraphs, right framed photograph.
   - **Our Menu (`#menu`):** Pure jet-black (`#000000`) section. Centered serif title (`Our` in white, `Menu` in gold `#E5B84B`), 2-line muted subtitle, a centered **wrapping row of crisp rectangular bordered category tabs** (`1px solid rgba(255,255,255,0.22)` with small monochrome white icons; active tab flips to **solid white background with black text**), and a **2-column fine-dining dish list** with thin `1px` bottom hairlines and zero bulky cards.
   - **Contact (`#contact`):** Crisp white 2-column split — left Address, Phone, Hours; right embedded Google Map.
2. **Floating Transparent-to-White Header:**
   - Over the dark hero, the header is transparent with crisp white typography (`Masala Theory` wordmark left; `Home  Menu  Contact` right).
   - Once scrolled past the hero, the header transitions cleanly to solid white (`#FFFFFF`) with jet-black text and a subtle shadow.
3. **Typography & Restraint:**
   - Display headings: **`Cormorant Garamond`** (editorial serif).
   - UI & body text: **`Inter`** (clean sans-serif).
   - **Zero** rounded pill clutter, spinning rings, emoji placeholder boxes, stacked dietary badges, or competing promotional banners.

### 1.2 Why Our Current Storefront Feels Cluttered (Gap Diagnosis)
| Area | Current Storefront | `masalat.com` Editorial Standard |
|---|---|---|
| **Hero** | Multiple competing elements (badges, floating rotating dish card, decorative rings, multiple buttons). | One full-bleed photo, one 2-line serif headline, one subtitle, one rectangular ghost CTA. |
| **Menu Cards** | Boxed cards with rounded borders, emoji/icon circles, colored Veg/Non-Veg pills, and bulky `+ Add` buttons. | Borderless 2-column editorial rows separated by `1px` hairlines; inline price + minimal `+` square button. |
| **Category Bar** | Horizontal pills with colored icon backgrounds that visually compete with dishes. | Crisp rectangular `1px` bordered tabs with small monochrome icons; inverted solid active state. |
| **Page Rhythm** | Stacked dark/colored sections with similar visual weight (no breathing room). | Deliberate high-contrast alternation (`Dark Hero → White Story → Black Menu → White Contact`). |

---

## Part 2 — Designer Comparison: 4 Proposed Storefront Layouts

All 4 layouts are interactive in the visual gallery artifact (`masala_editorial_layouts.html`) with live **North Indian vs. Artisan Pizza** and **Desktop vs. Mobile** toggles.

| Layout | Visual Aesthetic | Best Restaurant Fit | Ordering UX Trade-Off |
|---|---|---|---|
| **A. Noir Editorial** *(Recommended Default)* | Direct evolution of `masalat.com`: transparent-to-white header, full-bleed hero, white Story, jet-black 2-column hairline menu, white Contact/Map. | Fine/Modern Indian, Steakhouse, Upscale Bistro, Thai, Middle Eastern. | Maximum elegance & brand prestige; adds subtle inline price + `+` button and slide-over Pickup Bag without breaking the fine-dining feel. |
| **B. Ivory Michelin** | Warm daylight sister of Design A: full-bleed hero, warm ivory (`#FAF8F5`) 2-column menu, jet-black active tabs, terracotta/gold accent. | Artisan Pizza, Italian Trattoria, Bakery, Cafe, Mediterranean. | Bright, warm, ultra-readable in daylight while preserving the exact same zero-clutter editorial grid. |
| **C. Obsidian Split-Ordering** | Compact `54vh` cinematic hero + sticky left category rail + right 2-column hairline menu. | High-volume takeout Indian, Pizza, Chinese, Ghost Kitchens. | Fastest repeat ordering (customers see categories + dishes immediately without scrolling past a Story block). |
| **D. Gallery Minimal** | Pure black editorial with sleek `72px` square photo thumbnails **only** when a dish has an uploaded real photo; gracefully collapses to pure text when no photo exists. | Restaurants with great photography for their top 10–15 signature dishes (and no photos for sides/drinks). | Appetite appeal without ugly placeholder icons or emoji boxes. |

---

## Part 3 — Business Analyst (BA) Requirements Specification

### 3.1 Functional Requirements

#### `FR-1` Minimalist Header & Navigation
- **FR-1.1 Scroll Behavior:** Over the full-bleed hero (Designs A, B, D), the header starts transparent with white text and transitions to solid white (`#FFFFFF`) with dark text once `window.scrollY > 60`. In Design C (compact hero), the header stays solid dark obsidian.
- **FR-1.2 Navigation Links:** Default to 3–4 clean links (`Home`, `Menu`, `Contact`, plus optional `Account` when signed in). Admin can toggle visibility of optional links (`Coupons`, `Track Order`) from `/admin/settings` — **off by default** in editorial layouts to prevent nav bloat.
- **FR-1.3 Pickup Bag Trigger:** Compact rectangular bordered `Bag [count]` button in the top right. Clicking opens the slide-over Pickup Bag drawer (`FR-5`) from any scroll position without leaving the page.
- **FR-1.4 Conditional Multi-Branch Switcher:** Hidden completely when the restaurant has only 1 active branch. Appears as a quiet dropdown next to the brand wordmark only when 2+ active branches exist (preserving existing `★` favorite cookie behavior).
- **FR-1.5 Mobile Header:** Collapses nav links into a clean minimal hamburger drawer while keeping the brand wordmark and `Bag [count]` trigger always visible.

#### `FR-2` Full-Bleed Cinematic Hero
- **FR-2.1 Background Image & Vignette:** Admin uploads a high-res hero image in `/admin/settings`. System applies a configurable dark gradient vignette (`0.35`–`0.85` opacity) so white serif text always passes WCAG AA contrast regardless of photo brightness.
- **FR-2.2 Hero Content:** Supports:
  - Optional small uppercase kicker (e.g., `Modern Indian Kitchen`)
  - 2-line display serif headline (`hero_title_line1`, `hero_title_line2`)
  - 1-sentence muted subtitle (`hero_subtitle`)
  - Single rectangular ghost CTA (`Explore Menu` — smooth-scrolls to `#menu` on single-page home or navigates to `/menu`)
  - Optional quiet italicized allergen disclaimer anchored at bottom-center (`hero_allergen_note`)
- **FR-2.3 Store Status Integration:** If the store is currently paused or closed (from our Phase 1 `storeAvailability` engine), display a single understated hairline notice above the kicker (e.g., *"Currently Closed — Pre-ordering open for 11:30 AM pickup"*) without loud red banners.

#### `FR-3` Optional "Our Story" Section
- **FR-3.1 Toggleable:** Admin can enable or disable the Story section (`editorial_story_enabled`, default `true` on Designs A/B/D, `false` on Design C).
- **FR-3.2 Content:** Section heading (`Our Story`), automatic gold/accent short divider bar, 1–2 paragraphs of text, and 1 framed photo upload with optional italic caption.

#### `FR-4` Editorial Menu & Online Ordering UX
- **FR-4.1 Category Tabs:**
  - Designs A/B/D: Centered wrapping row of rectangular `1px` bordered tabs with small monochrome SVG icons (from our existing `/public/icons/food/` library rendered via CSS mask/stroke in `currentColor` — no colored circle backgrounds). Active tab inverts (`#FFFFFF` bg / `#000000` text on Noir; `#111111` bg / `#FFFFFF` text on Ivory).
  - Design C: Sticky left vertical category rail on desktop; smooth horizontal scroll strip on mobile.
  - Mobile (`< 768px`): Single-row horizontal scroll strip with subtle scroll snap so categories never take up 2 screens of height.
- **FR-4.2 2-Column Hairline Dish Rows:**
  - Desktop (`>= 768px`): 2 columns with generous `48px` column gap; mobile: 1 column.
  - Each row shows: Serif Dish Name, optional subtle green `V` circle dot (only if vegan/veg-option enabled), right-aligned price in accent gold/ink, subtle `26px` square `+` button, 1–2 line muted description underneath, and a `1px` bottom hairline divider.
  - **Strict No-Junk Rule:** Never render emoji placeholders, generic fork/knife boxes, or `NON-VEG` red pills. In Design D (Gallery Minimal), render a clean `72×72px` rounded-sm thumbnail **only** if `item.image` is a real uploaded photo; otherwise align flush left as pure text.
- **FR-4.3 Click-to-Customize Modal:**
  - Clicking anywhere on a dish row (or its `+` button) opens a minimalist dark/light customization modal wired directly to our existing multi-group variation system (Radio Buttons or Dropdown per group) + Extras checkboxes + Special Instructions + Quantity.
  - If an item has **zero** required variations and **zero** extras, clicking `+` adds directly to the bag with a subtle toast; clicking the row still opens details/notes.
- **FR-4.4 Quiet Dietary Legend:** Centered italic note below the dish grid (`All dishes can be adjusted for dietary restrictions and preferences.` + `* [V] indicates dishes that can be prepared as vegan upon request`), customizable in settings.
- **FR-4.5 Live Search (Optional Quiet Trigger):** An understated magnifying-glass icon next to the category bar that expands a minimal bottom-bordered search input when clicked (hidden when idle to preserve zero-clutter aesthetics).

#### `FR-5` Minimalist Slide-Over Pickup Bag Drawer
- **FR-5.1 Drawer UX:** Slides in smoothly from the right without navigating away from the menu.
- **FR-5.2 Contents:** Lists selected dishes, chosen variations/extras summary, inline `- / +` quantity controls, live subtotal, estimated prep time (from `activeBranch` + Busy Mode), optional Smart Upsells (compact 1-line suggestions), and a full-width primary CTA (`Proceed to Checkout` → existing `/checkout` route).

#### `FR-6` Contact, Hours & Map Section
- **FR-6.1 Auto-Synced with Main / Active Branch:** Automatically pulls `address`, `phone`, and structured `hours` from `res.locals.activeBranch` (zero duplicate data entry).
- **FR-6.2 Embedded Map:** Renders an interactive Google Maps iframe when `branch.map_embed_url` (or `settings.map_embed_url`) is configured; falls back gracefully to a clean styled address card with a "Get Directions" link when omitted.

#### `FR-7` Admin Customization Settings Matrix (`/admin/settings`)
Every restaurant owner can re-skin the storefront in under 5 minutes using existing + a few additive settings keys:

| Setting Key | Type | Default | Purpose |
|---|---|---|---|
| `storefront_layout` | Select | `noir` | Chooses active layout (`noir`, `ivory`, `split`, `gallery`, plus legacy layouts if desired) |
| `accent_color` | Color Picker | `#D4AF37` | Accent for gold rule, `"Menu"` highlight word, prices, primary checkout CTA |
| `font_pairing` | Select | `cormorant_inter` | `Cormorant + Inter` (Fine Dining), `Playfair + Plus Jakarta` (Modern Bistro), `DM Serif + Inter` (Artisan Pizza) |
| `hero_image` | Upload | *(existing)* | Full-bleed hero photograph |
| `hero_vignette_opacity` | Range `0.3–0.85` | `0.62` | Ensures text legibility on any uploaded photo |
| `hero_kicker` | Text | `""` | Optional uppercase label above headline |
| `hero_title_line1` / `line2` | Text | Restaurant tagline | 2-line display serif hero headline |
| `hero_subtitle` | Textarea | 1-sentence intro | Muted subtitle under headline |
| `hero_allergen_note` | Textarea | Standard allergen text | Quiet bottom-center italic disclaimer (blank = hidden) |
| `editorial_story_enabled` | Toggle | `true` | Show/hide the white "Our Story" section |
| `editorial_story_title` / `body` / `image` / `caption` | Text + Upload | Default copy | Story section content |
| `menu_subtitle` | Text | Short intro | Centered 2-line subtitle under "Our Menu" |
| `menu_dietary_note` | Text | Dietary legend | Quiet italic note under menu grid |
| `show_dish_photos_in_editorial` | Toggle | `false` (`true` on Gallery) | Renders `72px` thumbnails only for items with real photos |

### 3.2 Non-Functional Requirements
- **`NFR-1` Mobile-First Responsiveness:** Flawless layout at `360px`, `390px`, `768px`, `1024px`, and `1440px`. Zero horizontal page overflow.
- **`NFR-2` Accessibility & Contrast:** Minimum WCAG AA (`4.5:1`) contrast on all dish names, prices, descriptions, and active tabs across both Noir and Ivory palettes. Full keyboard navigation for category tabs, modal, and bag drawer.
- **`NFR-3` Performance:** Google Fonts loaded with `display=swap`; hero image preloaded; category switching happens purely client-side (zero page reload, `< 16ms` switch time) using preloaded menu JSON.
- **`NFR-4` Backend Isolation:** Admin Portal (`/admin/*`) remains completely decoupled on its clean Light/Dark theme — storefront layout changes never affect backend readability.
- **`NFR-5` Backward Compatibility:** All existing backend features (multi-branch switching, multi-group variations, extras, Stripe/Cash cap, SMS OTP verification, scheduled pickup, busy mode, kitchen tablet alerts, thermal printing) continue working untouched.

---

## Part 4 — Technical Implementation Plan (Ready Upon Your Approval)

Once you pick your preferred layout(s) from the interactive gallery:

1. **Database Migration (`migrations/20261222000007_editorial_storefront.js`):**
   - Additive seed of the new `editorial_*` and `hero_vignette_opacity` / `font_pairing` keys into `settings` (using `INSERT IGNORE` so existing values are never overwritten).
2. **Typography & Editorial CSS (`src/tailwind.input.css` + `views/partials/head.ejs`):**
   - Load `Cormorant Garamond` + `Inter` (and optional font pairings) on customer storefront pages only.
   - Add clean scoped `.editorial-*` design tokens supporting all chosen layouts (`noir`, `ivory`, `split`, `gallery`).
3. **Storefront Views (`views/home.ejs`, `views/menu.ejs`, `views/partials/header.ejs`, `views/partials/footer.ejs`):**
   - Implement the transparent-to-white scroll header, full-bleed hero, optional Story section, instant client-side category tabs + 2-column hairline menu, Contact/Hours/Map section, and slide-over Pickup Bag drawer.
   - Keep `/menu` synced with the exact same editorial menu engine so direct `/menu` links look identical and cohesive.
4. **Client Ordering Engine (`public/js/menu.js` + `public/js/editorial.js`):**
   - Wire instant category filtering, dish click → multi-group variation/extra modal, slide-over bag drawer, and header scroll observer.
5. **Admin Customizer (`views/admin/settings.ejs` & `routes/admin.js`):**
   - Add the clean **Storefront Editorial** controls inside the existing tabbed Settings UI (layout picker, accent color, font pairing, hero vignette slider, Story toggle/content, dietary legend).
6. **Verification & Auto-Push:**
   - Validate all EJS templates and JS files with Node syntax checks, verify mobile + desktop responsiveness, commit, and push to `origin/main` so you can deploy directly with your Linux build → Unraid Compose flow.
