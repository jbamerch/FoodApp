# Legacy Database Schema Reference (55 Tables)

Source: `legacy-db/schema.sql` (MySQL / InnoDB, 30 explicit foreign keys).

## Core Ordering & Payments
| Table | Cols | Purpose & Rebuild Notes |
|---|---|---|
| `orders` | 31 | Central order header (`order_serial_no`, `token`, `user_id`, `branch_id`, `subtotal`, `discount`, `delivery_charge`, `total_tax`, `total`, status/type/source/payment flags). |
| `order_items` | 23 | Line items with snapshotted `price`, `discount`, `tax_*`, quantity, and modifiers. |
| `order_addresses` | 10 | Snapshotted delivery address per order (lat/long, apartment). |
| `order_coupons` | 11 | Coupon applied to an order + discount amount. |
| `transactions` | 9 | Payment ledger (`sign`, `order_id`, `transaction_no`, `amount`, `payment_method`, `type`). |
| `payment_gateways` | 11 | Enabled payment providers & metadata. |
| `gateway_options` | 13 | Polymorphic key/value credentials for payment & SMS gateways (**encrypt secrets at rest** in rebuild). |
| `capture_payment_notifications` | 3 | Temporary callback/capture tokens for async gateways. |
| `pesapals` | 23 | **DROP in rebuild** (Pesapal-specific; `amount` is stored as `TEXT`). |

## Menu & Catalog
| Table | Cols | Purpose & Rebuild Notes |
|---|---|---|
| `item_categories` | 12 | Menu categories with `slug`, `sort`, `status`. |
| `items` | 19 | Menu items (`item_category_id`, `tax_id`, `price`, `item_type`, `status`, `caution`). |
| `item_attributes` | 9 | Variation attribute groups (e.g., Size, Spice Level). |
| `item_variations` | 14 | Per-item priced variants linked to `item_attributes`. |
| `item_extras` | 12 | Paid add-on modifiers per item. |
| `item_addons` | 11 | Cross-referenced menu items sold as add-ons (`addon_item_id`, optional variation). |
| `taxes` | 12 | Tax rules (`rate`, `type` fixed/percent, `status`). |

## Branches, Tables, Kiosk & Scheduling
| Table | Cols | Purpose & Rebuild Notes |
|---|---|---|
| `branches` | 18 | Store locations with coordinates, contact info, delivery zone. |
| `dining_tables` | 13 | QR dine-in tables (`slug`, `size`, `qr_code`, `branch_id`). |
| `kiosk_machines` | 15 | Self-order kiosk accounts bound to a branch. |
| `time_slots` | 10 | Weekly opening/closing windows for scheduled orders. |
| `default_access` | 6 | Per-user default branch/context selection. |

## Users, Auth & RBAC
| Table | Cols | Purpose & Rebuild Notes |
|---|---|---|
| `users` | 22 | All accounts (staff + customers), `balance` (`DECIMAL(19,6)`), `branch_id`, device/web tokens. |
| `addresses` | 13 | Saved user delivery addresses. |
| `roles` | 5 | 8 Spatie roles. |
| `permissions` | 8 | Spatie permission entries with UI `url` & `parent`. |
| `role_has_permissions` | 2 | Role ↔ permission pivot. |
| `model_has_roles` | 3 | User ↔ role pivot. |
| `model_has_permissions` | 3 | Direct user ↔ permission pivot. |
| `personal_access_tokens` | 10 | Sanctum API tokens. |
| `password_resets` | 3 | Reset tokens. |
| `otps` | 4 | Phone OTP verification codes. |

## Promotions, Marketing & Messaging
| Table | Cols | Purpose & Rebuild Notes |
|---|---|---|
| `offers` | 13 | Promotional campaigns with date windows & amount. |
| `offer_items` | 9 | Items included in an offer. |
| `coupons` | 17 | Promo codes with min order, max discount, usage limits. |
| `sliders` | 10 | Homepage banner sliders. |
| `subscribers` | 4 | Newsletter emails. |
| `messages` | 5 | Customer ↔ branch conversation headers. |
| `message_histories` | 7 | Individual chat messages with `is_read`. |
| `push_notifications` | 8 | Broadcast push notification log. |
| `notifications` | 7 | In-app notifications. |
| `notification_alerts` | 11 | Mail/SMS/Push message templates & toggles. |
| `sms_gateways` | 11 | SMS provider configs. |

## CMS, Settings & System
| Table | Cols | Purpose & Rebuild Notes |
|---|---|---|
| `settings` | 8 | Group/key/payload JSON store (`company`, `site`, `mail`, `otp`, `cookies`, etc.). |
| `currencies` | 12 | Currency symbol, code, exchange rate. |
| `languages` | 11 | Available locales & RTL/LTR `display_mode`. |
| `pages` | 13 | CMS pages (Terms, Privacy, About). |
| `menu_sections` | 8 | Footer/header link sections. |
| `menu_templates` | 8 | Page template definitions. |
| `menus` | 11 | Admin sidebar menu structure. |
| `analytics` | 9 | Tracking script containers (GA, Pixel). |
| `analytic_sections` | 11 | Individual script snippets. |
| `media` | 18 | Spatie Media Library polymorphic attachments (replace with object storage URLs in rebuild). |
| `addons` | 17 | **DROP in rebuild** (CodeCanyon license/addon manager). |
| `migrations` | 3 | Framework internal. |
| `failed_jobs` | 7 | Framework queue failures. |

---

## Rebuild Schema Notes
- Preserve `DECIMAL` (or integer cents!) for all monetary columns — never use floats.
- Keep **order snapshots** (`order_items`, `order_addresses`) immutable so historical receipts never break when menu prices or customer addresses change.
- Simplify from **55 tables → ~28–32 clean tables** by dropping `addons`, `pesapals`, unused gateway boilerplate, and replacing polymorphic `media`/`gateway_options` with cleaner typed schemas + environment-variable secrets.
