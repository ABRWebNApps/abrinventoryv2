import { UserRole } from '../types';

// ── One central permission map ────────────────────────────────────────
// Every UI gate AND every write path reads from here. Nothing in the app
// should compare a role string inline any more: add the capability here and
// both sides pick it up.
//
// Role VALUES are unchanged on purpose. `users.role` is plain TEXT and the SQL
// in 0004/0007 already matches on these strings (notify_low_stock targets
// 'STOCK_MANAGER', send_message checks 'ADMIN'), so a rename would silently
// orphan every existing account and break the RPCs. The six business roles are
// therefore mapped onto the values that already exist, with labels:
//
//   Director            -> ADMIN
//   Sales Manager       -> SALES_MANAGER   (new)
//   Inventory Manager   -> STOCK_MANAGER
//   Sales Supervisor    -> SALES_SUPERVISOR
//   Sales Representative-> SALES_REP
//   Inventory Staff     -> INVENTORY_REP

export const ROLE_LABELS: Record<UserRole, string> = {
  ADMIN: 'Director',
  SALES_MANAGER: 'Sales Manager',
  STOCK_MANAGER: 'Inventory Manager',
  SALES_SUPERVISOR: 'Sales Supervisor',
  SALES_REP: 'Sales Representative',
  INVENTORY_REP: 'Inventory Staff',
};

// Order used by the staff-creation dropdown.
export const ROLE_ORDER: UserRole[] = [
  'ADMIN',
  'SALES_MANAGER',
  'STOCK_MANAGER',
  'SALES_SUPERVISOR',
  'SALES_REP',
  'INVENTORY_REP',
];

export type Capability =
  | 'products.add'
  | 'products.edit'
  | 'products.delete'
  | 'products.cost'
  | 'sales.initiate'
  | 'sales.summary'
  | 'reports.sales'
  | 'reports.daily'
  | 'reports.inventory'
  | 'staff.manage'
  | 'settings.manage'
  | 'messages.send'
  | 'messages.broadcast'
  | 'suppliers.create'
  | 'customers.create'
  | 'customers.delete';

const ALL: Capability[] = [
  'products.add', 'products.edit', 'products.delete', 'products.cost',
  'sales.initiate', 'sales.summary',
  'reports.sales', 'reports.daily', 'reports.inventory',
  'staff.manage', 'settings.manage',
  'messages.send', 'messages.broadcast',
  'suppliers.create', 'customers.create', 'customers.delete',
];

export const ROLE_CAPABILITIES: Record<UserRole, Capability[]> = {
  ADMIN: ALL,
  // Initiate sales, view the sales summary, generate the sales report.
  // NOT: add/edit/delete products, staff.
  SALES_MANAGER: ['sales.initiate', 'sales.summary', 'reports.sales', 'reports.daily', 'messages.send', 'customers.create'],
  // Add products, inventory summary/report, edit details AND pricing.
  // Inventory Manager: creates suppliers, NEVER customers. Also NOT: delete
  // products, staff.
  STOCK_MANAGER: ['products.add', 'products.edit', 'products.cost', 'reports.inventory', 'messages.send', 'suppliers.create'],
  // Initiate sales, view the sales summary, every report kind (including the
  // inventory overview) — but NO inventory management: no products.add/edit/
  // delete, no cost, and no staff creation. The Inventory page itself is not
  // in SALES_SUPERVISOR's ROLE_ACCESS.
  SALES_SUPERVISOR: ['sales.initiate', 'sales.summary', 'reports.sales', 'reports.daily', 'reports.inventory', 'messages.send', 'customers.create', 'customers.delete'],
  // Initiate sales only (it may OPEN the till, but cannot complete a sale).
  SALES_REP: ['sales.initiate', 'messages.send', 'customers.create', 'customers.delete'],
  // Add new inventory only. No pricing/detail edits, no delete, no reports.
  INVENTORY_REP: ['products.add', 'messages.send', 'customers.create'],
};

export const roleLabel = (role?: string | null): string =>
  (role && (ROLE_LABELS as any)[role]) || role || '—';

export const isDirector = (role?: string | null): boolean => role === 'ADMIN';

/** The single check used by UI, and re-used inside the api write paths. */
export const can = (role: UserRole | string | null | undefined, cap: Capability): boolean => {
  if (!role) return false;
  if (role === 'ADMIN') return true;
  const caps = (ROLE_CAPABILITIES as any)[role] as Capability[] | undefined;
  return !!caps && caps.includes(cap);
};

// Legacy/new-name aliases so an account (or a row) written under a different
// spelling still resolves to a real role instead of falling through to "no
// permissions".
const ROLE_ALIASES: Record<string, UserRole> = {
  // ADMIN itself must be mapped: without this entry normalizeRole('ADMIN')
  // fell through to the SALES_REP default and every requireCap() rejected
  // the Director.
  ADMIN: 'ADMIN',
  DIRECTOR: 'ADMIN',
  ADMINISTRATOR: 'ADMIN',
  SALES_MANAGER: 'SALES_MANAGER',
  INVENTORY_MANAGER: 'STOCK_MANAGER',
  STOCK_MANAGER: 'STOCK_MANAGER',
  INVENTORY_STAFF: 'INVENTORY_REP',
  INVENTORY_REP: 'INVENTORY_REP',
  SALES_SUPERVISOR: 'SALES_SUPERVISOR',
  SALES_REP: 'SALES_REP',
  SALES_REPRESENTATIVE: 'SALES_REP',
};

export const normalizeRole = (role?: string | null): UserRole =>
  ROLE_ALIASES[String(role || '').trim().toUpperCase()] || 'SALES_REP';
