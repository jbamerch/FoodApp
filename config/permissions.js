const ROLES = {
  ADMIN: 'admin',
  BRANCH_MANAGER: 'branch_manager',
  POS_OPERATOR: 'pos_operator',
  CHEF: 'chef',
  WAITER: 'waiter',
  STAFF: 'staff',
  CUSTOMER: 'customer',
};

/**
 * Structured permission catalog used by both backend middleware and the
 * Roles & Permissions Manager UI (/admin/staff#roles).
 */
const PERMISSION_CATALOG = [
  {
    group: 'Pages — Orders & Kitchen',
    type: 'page',
    items: [
      { name: 'dashboard.view', label: 'Dashboard', desc: 'View main Operations Overview page (/admin)' },
      { name: 'tablet.use', label: 'Order Receiver (Tablet)', desc: 'Access incoming order receiver & alarm screen (/admin/tablet)' },
      { name: 'orders.view', label: 'Orders Queue (View)', desc: 'View live orders list (/admin/orders)' },
      { name: 'orders.manage', label: 'Orders Queue (Accept/Update)', desc: 'Accept, prepare, mark ready & update order statuses' },
      { name: 'pos.use', label: 'POS Terminal', desc: 'Create walk-in / phone orders in POS (/admin/pos)' },
      { name: 'kds.use', label: 'Kitchen Display (KDS)', desc: 'Access Kitchen Display Screen (/admin/kds)' },
      { name: 'oss.view', label: 'Order Status Screen (OSS)', desc: 'Access lobby customer status TV screen (/admin/oss)' },
    ],
  },
  {
    group: 'Pages — Menu, Branches & Marketing',
    type: 'page',
    items: [
      { name: 'menu.manage', label: 'Menu & Variations', desc: 'Manage categories, dishes, JSON imports & variations (/admin/menu, /admin/variations)' },
      { name: 'branches.manage', label: 'Branches & Hours', desc: 'Manage locations, hours & offline watchdog (/admin/branches)' },
      { name: 'tables.manage', label: 'Tables & QR Codes', desc: 'Manage dine-in tables & QR codes (/admin/tables)' },
      { name: 'coupons.manage', label: 'Coupons', desc: 'Create & manage promo coupons (/admin/coupons)' },
      { name: 'offers.manage', label: 'Offers, Sliders & Extras', desc: 'Manage specials, banners & upsells (/admin/extras)' },
    ],
  },
  {
    group: 'Pages — Operations, Staff & Settings',
    type: 'page',
    items: [
      { name: 'staff.manage', label: 'Staff & Users', desc: 'Add/edit staff accounts, wallet credit & cash blocks (/admin/staff)' },
      { name: 'roles.manage', label: 'Roles & Permissions', desc: 'Create, edit & delete custom roles and permissions' },
      { name: 'reports.view', label: 'Sales Reports', desc: 'View revenue, top sellers & Z-reports (/admin/reports)' },
      { name: 'printers.manage', label: 'Kitchen Printers', desc: 'Configure thermal printers & auto-print rules (/admin/printers)' },
      { name: 'settings.manage', label: 'Settings & Customizer (Full)', desc: 'Full access to /admin/settings (all tabs)' },
      { name: 'pages.manage', label: 'CMS Pages', desc: 'Create & edit custom CMS pages' },
      { name: 'customers.view', label: 'Customers View', desc: 'View customer profiles and order history' },
      { name: 'languages.manage', label: 'Languages', desc: 'Manage storefront language translations' },
    ],
  },
  {
    group: 'Component-Level Controls (Inside Pages)',
    type: 'component',
    items: [
      { name: 'dashboard.revenue', label: 'Dashboard: Total Revenue KPI', desc: 'Show or hide the Total Revenue dollar card on Dashboard' },
      { name: 'tablet.busy_mode', label: 'Order Receiver: Busy Mode (+10/+20/+30m)', desc: 'Allow staff to add extra prep minutes during rush' },
      { name: 'tablet.pause_store', label: 'Order Receiver: Pause / Resume Ordering', desc: 'Allow staff to pause or resume online pickup orders' },
      { name: 'tablet.quick86', label: 'Order Receiver: Quick 86 / Sold Out', desc: 'Allow staff to mark menu items sold out today' },
      { name: 'tablet.reject', label: 'Order Receiver: Reject Orders', desc: 'Allow staff to reject incoming orders' },
      { name: 'orders.payment', label: 'Orders: Mark Paid & Flag No-Shows', desc: 'Toggle cash payment status or block no-show phones' },
      { name: 'reports.export', label: 'Reports: Export CSV', desc: 'Allow downloading sales CSV files' },
      { name: 'settings.branding', label: 'Settings Tab: Branding, Colors & Home', desc: 'Edit storefront colors, logo, hero & homepage sections' },
      { name: 'settings.payments', label: 'Settings Tab: Payments, Stripe Split & Taxes', desc: 'Edit Stripe Connect split rules, payment methods & taxes' },
      { name: 'settings.alerts', label: 'Settings Tab: Alarms, SMS/Voice & SMTP Email', desc: 'Edit alarm rules, Silence buttons, Twilio & SMTP email' },
    ],
  },
];

const PERMISSIONS = PERMISSION_CATALOG.flatMap((g) => g.items.map((i) => i.name));

const ROLE_DEFAULT_PERMISSIONS = {
  [ROLES.ADMIN]: [...PERMISSIONS],
  [ROLES.BRANCH_MANAGER]: [
    'dashboard.view',
    'dashboard.revenue',
    'tablet.use',
    'tablet.busy_mode',
    'tablet.pause_store',
    'tablet.quick86',
    'tablet.reject',
    'menu.manage',
    'orders.view',
    'orders.manage',
    'orders.payment',
    'pos.use',
    'kds.use',
    'oss.view',
    'tables.manage',
    'coupons.manage',
    'offers.manage',
    'customers.view',
    'staff.manage',
    'reports.view',
    'reports.export',
    'printers.manage',
  ],
  [ROLES.POS_OPERATOR]: ['dashboard.view', 'tablet.use', 'tablet.busy_mode', 'tablet.quick86', 'orders.view', 'orders.manage', 'orders.payment', 'pos.use', 'oss.view'],
  [ROLES.CHEF]: ['tablet.use', 'tablet.quick86', 'kds.use', 'orders.view'],
  [ROLES.WAITER]: ['orders.view', 'orders.manage', 'tables.manage', 'pos.use'],
  [ROLES.STAFF]: ['orders.view', 'oss.view'],
  [ROLES.CUSTOMER]: [],
};

const FEATURE_MODULES = [
  { key: 'module_pos_enabled', label: 'POS Terminal', desc: 'Walk-in / phone order terminal (/admin/pos)', permissions: ['pos.use'] },
  { key: 'module_kds_enabled', label: 'Kitchen Display (KDS)', desc: 'Kitchen bump & prep display screen (/admin/kds)', permissions: ['kds.use'] },
  { key: 'module_oss_enabled', label: 'Order Status Screen (OSS)', desc: 'Customer status & slip display screen (/admin/oss)', permissions: ['oss.view'] },
  { key: 'module_tables_enabled', label: 'Tables & QR Ordering', desc: 'Dine-in tables & QR ordering (/admin/tables)', permissions: ['tables.manage'] },
  { key: 'module_extras_enabled', label: 'Offers, Sliders & Extras', desc: 'Promotional offers, sliders & extras (/admin/extras)', permissions: ['offers.manage'] },
  { key: 'module_printers_enabled', label: 'Kitchen Printers', desc: 'Thermal printers & CloudPRNT setup (/admin/printers)', permissions: ['printers.manage'] },
];

function getDisabledModulePermissions(site) {
  const disabled = new Set();
  if (!site) return disabled;
  for (const mod of FEATURE_MODULES) {
    if (site[mod.key] === '0') {
      for (const p of mod.permissions) disabled.add(p);
    }
  }
  return disabled;
}

module.exports = {
  ROLES,
  PERMISSIONS,
  PERMISSION_CATALOG,
  ROLE_DEFAULT_PERMISSIONS,
  FEATURE_MODULES,
  getDisabledModulePermissions,
};
