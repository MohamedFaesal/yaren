/*
 * How invoice lines are laid out: per visit, then per category. Shared by the visit window
 * and the PDF so both always group, merge, and total the same way.
 */

export type InvoiceCategory = "professional" | "procedures" | "investigations" | "medications";

export const invoiceCategories: { id: InvoiceCategory; label: string }[] = [
  { id: "professional", label: "Professional Fees" },
  { id: "procedures", label: "Services & Procedures" },
  { id: "investigations", label: "Investigations" },
  { id: "medications", label: "Medications" },
];

/** Categories shown as a single summed line on the printed invoice. */
const collapsedCategories: Partial<Record<InvoiceCategory, string>> = {
  investigations: "Investigations",
  medications: "Medications",
};

export type InvoiceLayoutLine = {
  id: string;
  visit_id: string | null;
  category: InvoiceCategory;
  code: string;
  description: string;
  quantity: number;
  unit_price: number;
  amount: number;
  excluded: boolean;
};

export type InvoiceLayoutVisit = { id: string };

export type InvoiceDisplayRow<L extends InvoiceLayoutLine> = {
  key: string;
  code: string;
  description: string;
  /** null for a collapsed category line, which has no meaningful quantity */
  quantity: number | null;
  unit_price: number;
  amount: number;
  excluded: boolean;
  lines: L[];
};

export type InvoiceCategoryBlock<L extends InvoiceLayoutLine> = {
  category: InvoiceCategory;
  label: string;
  rows: InvoiceDisplayRow<L>[];
  subtotal: number;
};

export type InvoiceVisitBlock<V, L extends InvoiceLayoutLine> = {
  visit: V;
  index: number;
  categories: InvoiceCategoryBlock<L>[];
  total: number;
};

const round = (value: number) => Math.round(value * 100) / 100;

/**
 * Groups lines under their visit (lines without a visit go to the first one) and category.
 * Identical charged lines merge into one row with the quantities added up. With `collapse`,
 * removed lines are dropped and Investigations / Medications become one line each.
 */
export function invoiceLayout<V extends InvoiceLayoutVisit, L extends InvoiceLayoutLine>(
  visits: V[],
  lines: L[],
  options: { collapse?: boolean } = {},
): InvoiceVisitBlock<V, L>[] {
  const known = new Set(visits.map((visit) => visit.id));
  const fallback = visits[0]?.id ?? null;
  return visits.map((visit, index) => {
    const own = lines.filter((line) => (line.visit_id && known.has(line.visit_id) ? line.visit_id : fallback) === visit.id);
    const categories = invoiceCategories
      .map(({ id, label }) => {
        const inCategory = own.filter((line) => line.category === id && (!options.collapse || !line.excluded));
        const subtotal = round(inCategory.filter((line) => !line.excluded).reduce((sum, line) => sum + line.amount, 0));
        const collapsedLabel = options.collapse ? collapsedCategories[id] : undefined;
        const rows: InvoiceDisplayRow<L>[] = collapsedLabel
          ? [{ key: `${visit.id}:${id}`, code: "", description: collapsedLabel, quantity: null, unit_price: subtotal, amount: subtotal, excluded: false, lines: inCategory }]
          : mergeRows(inCategory);
        return { category: id, label, rows: inCategory.length ? rows : [], subtotal };
      })
      .filter((block) => block.rows.length > 0);
    const total = round(categories.reduce((sum, block) => sum + block.subtotal, 0));
    return { visit, index: index + 1, categories, total };
  });
}

function mergeRows<L extends InvoiceLayoutLine>(lines: L[]): InvoiceDisplayRow<L>[] {
  const rows: InvoiceDisplayRow<L>[] = [];
  const byKey = new Map<string, InvoiceDisplayRow<L>>();
  for (const line of lines) {
    if (line.excluded) {
      rows.push(single(line));
      continue;
    }
    const key = `${line.code}|${line.description.trim().toLowerCase()}|${line.unit_price}`;
    const existing = byKey.get(key);
    if (existing) {
      existing.lines.push(line);
      existing.quantity = round((existing.quantity ?? 0) + line.quantity);
      existing.amount = round(existing.amount + line.amount);
      continue;
    }
    const row = single(line);
    byKey.set(key, row);
    rows.push(row);
  }
  return rows;
}

function single<L extends InvoiceLayoutLine>(line: L): InvoiceDisplayRow<L> {
  return { key: line.id, code: line.code, description: line.description, quantity: line.quantity, unit_price: line.unit_price, amount: line.amount, excluded: line.excluded, lines: [line] };
}
