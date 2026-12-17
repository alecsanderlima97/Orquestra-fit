export type RevenueCharge = { amount: number; dueDate: string; status: string; voidedAt?: unknown };
export type RevenueSale = { amount: number; date: string };

export type RevenueSummary = {
  total: number;
  chargesTotal: number;
  chargesReceived: number;
  salesReceived: number;
  received: number;
  overdue: number;
  open: number;
};

function cents(value: number) {
  return Number.isFinite(value) ? Math.round(value * 100) : 0;
}

export function saleDateInSaoPaulo(value: string) {
  if (typeof value !== "string") return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function calculateRevenueSummary(
  charges: RevenueCharge[],
  sales: RevenueSale[],
  from: string,
  to: string,
  today: string,
): RevenueSummary {
  const periodCharges = charges.filter((charge) => !charge.voidedAt && charge.dueDate >= from && charge.dueDate <= to);
  const periodSales = sales.filter((sale) => {
    const date = saleDateInSaoPaulo(sale.date);
    return date >= from && date <= to;
  });
  const chargesTotal = periodCharges.reduce((sum, charge) => sum + cents(charge.amount), 0);
  const chargesReceived = periodCharges.reduce((sum, charge) => sum + (charge.status === "paid" ? cents(charge.amount) : 0), 0);
  const salesReceived = periodSales.reduce((sum, sale) => sum + cents(sale.amount), 0);
  const overdue = periodCharges.reduce((sum, charge) => sum + (charge.status !== "paid" && charge.dueDate < today ? cents(charge.amount) : 0), 0);
  const open = periodCharges.reduce((sum, charge) => sum + (charge.status !== "paid" && charge.dueDate >= today ? cents(charge.amount) : 0), 0);

  return {
    total: (chargesTotal + salesReceived) / 100,
    chargesTotal: chargesTotal / 100,
    chargesReceived: chargesReceived / 100,
    salesReceived: salesReceived / 100,
    received: (chargesReceived + salesReceived) / 100,
    overdue: overdue / 100,
    open: open / 100,
  };
}
