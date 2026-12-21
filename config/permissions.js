const ROLES = {
  ADMIN: 'admin',
  BRANCH_MANAGER: 'branch_manager',
  POS_OPERATOR: 'pos_operator',
  CHEF: 'chef',
  WAITER: 'waiter',
  STAFF: 'staff',
  CUSTOMER: 'customer',
};

const PERMISSIONS = [
  'dashboard.view',
  'branches.manage',
  'languages.manage',
  'menu.manage',
  'orders.view',
  'orders.manage',
  'pos.use',
  'kds.use',
  'oss.view',
  'tables.manage',
  'coupons.manage',
  'offers.manage',
  'customers.view',
  'staff.manage',
  'reports.view',
  'settings.manage',
  'pages.manage',
];

const ROLE_DEFAULT_PERMISSIONS = {
  [ROLES.ADMIN]: [...PERMISSIONS],
  [ROLES.BRANCH_MANAGER]: [
    'dashboard.view',
    'menu.manage',
    'orders.view',
    'orders.manage',
    'pos.use',
    'kds.use',
    'oss.view',
    'tables.manage',
    'coupons.manage',
    'offers.manage',
    'customers.view',
    'staff.manage',
    'reports.view',
  ],
  [ROLES.POS_OPERATOR]: ['dashboard.view', 'orders.view', 'orders.manage', 'pos.use', 'oss.view'],
  [ROLES.CHEF]: ['kds.use', 'orders.view'],
  [ROLES.WAITER]: ['orders.view', 'orders.manage', 'tables.manage', 'pos.use'],
  [ROLES.STAFF]: ['orders.view', 'oss.view'],
  [ROLES.CUSTOMER]: [],
};

module.exports = { ROLES, PERMISSIONS, ROLE_DEFAULT_PERMISSIONS };
