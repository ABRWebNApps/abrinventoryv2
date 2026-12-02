import { User, UserRole } from '../types';

// Role report templates — DATA ONLY. Adding a template or a field never needs a
// UI change; the form, the validation and the submitted report card are all
// rendered from these definitions. The DB enforces that a report's `report_type`
// equals the submitter's role, so template keys ARE the role values.
//
// Admin has no template on purpose: admin requests and receives reports.

export type FieldType = 'text' | 'number' | 'date' | 'textarea' | 'select' | 'rows';

export interface TemplateField {
  key: string;
  label: string;
  type: FieldType;
  required?: boolean;
  placeholder?: string;
  options?: string[];
  /** 'today' | 'user.name' — filled when the form opens, still editable unless readOnly. */
  auto?: 'today' | 'user.name';
  readOnly?: boolean;
  /** type 'rows' only: one column per entry, all rendered as text/number inputs. */
  columns?: { key: string; label: string; type: 'text' | 'number' }[];
}

export interface ReportTemplate {
  role: UserRole;
  title: string;
  intro: string;
  fields: TemplateField[];
}

const notes: TemplateField = { key: 'notes', label: 'Notes', type: 'textarea', placeholder: 'Anything else worth reporting' };

export const REPORT_TEMPLATES: Partial<Record<UserRole, ReportTemplate>> = {
  SALES_REP: {
    role: 'SALES_REP',
    title: 'Sales Report',
    intro: 'Daily sales activity for the shop floor.',
    fields: [
      { key: 'report_date', label: 'Report date', type: 'date', required: true, auto: 'today' },
      { key: 'rep_name', label: 'Sales rep', type: 'text', auto: 'user.name', readOnly: true },
      {
        key: 'items_sold', label: 'Items / products sold', type: 'rows', required: true,
        columns: [
          { key: 'product', label: 'Product', type: 'text' },
          { key: 'quantity', label: 'Qty', type: 'number' },
          { key: 'unit_price', label: 'Unit price', type: 'number' },
          { key: 'total', label: 'Total', type: 'number' },
        ],
      },
      { key: 'total_sales', label: 'Total sales amount', type: 'number', required: true },
      {
        key: 'payment_breakdown', label: 'Payment breakdown', type: 'rows',
        columns: [
          { key: 'method', label: 'Method (cash / transfer / POS / credit)', type: 'text' },
          { key: 'amount', label: 'Amount', type: 'number' },
        ],
      },
      { key: 'customers_served', label: 'Customers served', type: 'number' },
      { key: 'outstanding', label: 'Outstanding payments / debts', type: 'textarea' },
      { key: 'issues', label: 'Issues / complaints', type: 'textarea' },
      notes,
    ],
  },
  INVENTORY_REP: {
    role: 'INVENTORY_REP',
    title: 'Stock / Inventory Report',
    intro: 'Stock movements, counts and reorder needs.',
    fields: [
      { key: 'report_date', label: 'Report date', type: 'date', required: true, auto: 'today' },
      { key: 'reported_by', label: 'Reported by', type: 'text', auto: 'user.name', readOnly: true },
      {
        key: 'stock_received', label: 'Stock received', type: 'rows',
        columns: [
          { key: 'item', label: 'Item', type: 'text' },
          { key: 'quantity', label: 'Qty', type: 'number' },
          { key: 'supplier', label: 'Supplier', type: 'text' },
        ],
      },
      {
        key: 'stock_issued', label: 'Stock issued / dispatched', type: 'rows',
        columns: [
          { key: 'item', label: 'Item', type: 'text' },
          { key: 'quantity', label: 'Qty', type: 'number' },
          { key: 'to_whom', label: 'To', type: 'text' },
        ],
      },
      { key: 'low_stock', label: 'Current low-stock items', type: 'textarea' },
      { key: 'damaged', label: 'Damaged / expired / missing items', type: 'textarea' },
      { key: 'discrepancies', label: 'Stock count discrepancies', type: 'textarea' },
      { key: 'reorder', label: 'Items needing reorder', type: 'textarea' },
      notes,
    ],
  },
  SALES_SUPERVISOR: {
    role: 'SALES_SUPERVISOR',
    title: 'Supervisor Report',
    intro: 'Shift coverage, staff and floor issues.',
    fields: [
      { key: 'report_date', label: 'Report date', type: 'date', required: true, auto: 'today' },
      { key: 'supervisor_name', label: 'Supervisor', type: 'text', auto: 'user.name', readOnly: true },
      { key: 'shift', label: 'Shift / period', type: 'text', required: true, placeholder: 'e.g. Morning 8am–2pm' },
      { key: 'staff_present', label: 'Staff present', type: 'textarea' },
      { key: 'staff_absent', label: 'Staff absent', type: 'textarea' },
      { key: 'tasks_done', label: 'Tasks completed', type: 'textarea' },
      { key: 'tasks_pending', label: 'Tasks pending', type: 'textarea' },
      { key: 'incidents', label: 'Incidents / issues', type: 'textarea' },
      { key: 'observations', label: 'Performance observations', type: 'textarea' },
      { key: 'facility', label: 'Equipment / facility concerns', type: 'textarea' },
      { key: 'recommendations', label: 'Recommendations', type: 'textarea' },
      notes,
    ],
  },
  STOCK_MANAGER: {
    role: 'STOCK_MANAGER',
    title: 'Stockroom Report',
    intro: 'Stockroom movement, condition and pending requests.',
    fields: [
      { key: 'report_date', label: 'Report date', type: 'date', required: true, auto: 'today' },
      { key: 'manager_name', label: 'Reported by', type: 'text', auto: 'user.name', readOnly: true },
      {
        key: 'received', label: 'Items received into stockroom', type: 'rows',
        columns: [
          { key: 'item', label: 'Item', type: 'text' },
          { key: 'quantity', label: 'Qty', type: 'number' },
          { key: 'from_whom', label: 'From', type: 'text' },
        ],
      },
      {
        key: 'released', label: 'Items released out', type: 'rows',
        columns: [
          { key: 'item', label: 'Item', type: 'text' },
          { key: 'quantity', label: 'Qty', type: 'number' },
          { key: 'to_whom', label: 'To / where', type: 'text' },
        ],
      },
      { key: 'stock_position', label: 'Current stock position of key items', type: 'textarea' },
      { key: 'condition', label: 'Storage condition issues', type: 'textarea' },
      { key: 'damaged', label: 'Damaged / missing items', type: 'textarea' },
      { key: 'requests', label: 'Requests pending', type: 'textarea' },
      notes,
    ],
  },
};

export const templateFor = (role: string): ReportTemplate | null =>
  REPORT_TEMPLATES[role as UserRole] || null;

/** Empty value set with the auto fields already filled in. */
export const initialValues = (template: ReportTemplate, user: User): Record<string, any> => {
  const today = new Date().toISOString().slice(0, 10);
  const out: Record<string, any> = {};
  for (const f of template.fields) {
    if (f.type === 'rows') out[f.key] = [{}];
    else if (f.auto === 'today') out[f.key] = today;
    else if (f.auto === 'user.name') out[f.key] = user.name;
    else out[f.key] = '';
  }
  return out;
};

export const validateReport = (template: ReportTemplate, values: Record<string, any>): string[] => {
  const errors: string[] = [];
  for (const f of template.fields) {
    const v = values[f.key];
    if (f.required) {
      const empty = f.type === 'rows'
        ? !Array.isArray(v) || v.every((r: any) => !Object.values(r || {}).some(x => String(x ?? '').trim()))
        : String(v ?? '').trim() === '';
      if (empty) errors.push(`${f.label} is required.`);
    }
    if (f.type === 'number' && String(v ?? '').trim() !== '' && isNaN(Number(v))) {
      errors.push(`${f.label} must be a number.`);
    }
    if (f.type === 'rows' && Array.isArray(v)) {
      for (const [i, row] of v.entries()) {
        for (const col of f.columns || []) {
          if (col.type === 'number' && String(row[col.key] ?? '').trim() !== '' && isNaN(Number(row[col.key]))) {
            errors.push(`${f.label} row ${i + 1}: ${col.label} must be a number.`);
          }
        }
      }
    }
  }
  const total = values.total_sales;
  if (template.role === 'SALES_REP' && String(total ?? '').trim() !== '' && Number(total) < 0) {
    errors.push('Total sales amount cannot be negative.');
  }
  return errors;
};

/** Readable body for the reply row (the report card itself is rendered from
 *  report_data, but `messages.body` must stay non-empty and preview-friendly). */
export const reportSummary = (template: ReportTemplate, values: Record<string, any>): string => {
  const head = `${template.title} — submitted report`;
  const parts: string[] = [head];
  for (const f of template.fields) {
    const v = values[f.key];
    if (f.type === 'rows') {
      const rows = (Array.isArray(v) ? v : []).filter((r: any) => Object.values(r || {}).some(x => String(x ?? '').trim()));
      if (rows.length) parts.push(`${f.label}: ${rows.length} row(s)`);
    } else if (String(v ?? '').trim() !== '') {
      parts.push(`${f.label}: ${String(v).slice(0, 200)}`);
    }
  }
  return parts.join('\n').slice(0, 2000);
};
