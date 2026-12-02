import { Request, Response } from "express";
import Payment from "../models/payment.model";
import { PRODUCT_TYPES } from "../utils/payments";

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const STATUSES = ["initiated", "paid", "failed", "cancelled"];

function paging(req: Request) {
  const page = Math.max(1, parseInt(String(req.query.page ?? "1"), 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit ?? "20"), 10) || 20));
  return { page, limit, skip: (page - 1) * limit };
}

/** ?from=YYYY-MM-DD&to=YYYY-MM-DD (inclusive). Defaults to the last 30 days. */
function range(req: Request) {
  const to = req.query.to ? new Date(String(req.query.to)) : new Date();
  if (req.query.to) to.setHours(23, 59, 59, 999);
  const from = req.query.from ? new Date(String(req.query.from)) : new Date(to.getTime() - 29 * 86400000);
  from.setHours(0, 0, 0, 0);
  return { from: isNaN(+from) ? new Date(0) : from, to: isNaN(+to) ? new Date() : to };
}

/**
 * GET /api/admin/payments/summary?from=&to=
 * Revenue and sales in the range: totals, best sellers, split by assessment type, daily trend.
 */
export const getPaymentSummary = async (req: Request, res: Response) => {
  try {
    const { from, to } = range(req);
    const paidInRange = { status: "paid", paidAt: { $gte: from, $lte: to } };

    const [totals, byProduct, byType, daily, attempts, topBuyers] = await Promise.all([
      Payment.aggregate([
        { $match: paidInRange },
        { $group: { _id: null, revenue: { $sum: "$amount" }, net: { $sum: { $ifNull: ["$storeAmount", "$amount"] } }, sales: { $sum: 1 }, buyers: { $addToSet: "$customer.email" }, unused: { $sum: { $cond: [{ $ifNull: ["$usedAt", false] }, 0, 1] } } } },
      ]),
      Payment.aggregate([
        { $match: paidInRange },
        { $group: { _id: { type: "$productType", slug: "$productSlug" }, name: { $last: "$productName" }, sales: { $sum: 1 }, revenue: { $sum: "$amount" } } },
        { $sort: { sales: -1, revenue: -1 } },
        { $limit: 20 },
      ]),
      Payment.aggregate([
        { $match: paidInRange },
        { $group: { _id: "$productType", sales: { $sum: 1 }, revenue: { $sum: "$amount" } } },
      ]),
      Payment.aggregate([
        { $match: paidInRange },
        { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$paidAt", timezone: "Asia/Dhaka" } }, sales: { $sum: 1 }, revenue: { $sum: "$amount" } } },
        { $sort: { _id: 1 } },
      ]),
      Payment.aggregate([
        { $match: { createdAt: { $gte: from, $lte: to } } },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),
      Payment.aggregate([
        { $match: paidInRange },
        { $group: { _id: "$customer.email", name: { $last: "$customer.name" }, phone: { $last: "$customer.phone" }, purchases: { $sum: 1 }, spent: { $sum: "$amount" }, lastAt: { $max: "$paidAt" } } },
        { $sort: { purchases: -1, spent: -1 } },
        { $limit: 10 },
      ]),
    ]);

    const t = totals[0] || { revenue: 0, net: 0, sales: 0, buyers: [], unused: 0 };
    const statusCounts: Record<string, number> = Object.fromEntries(STATUSES.map((s) => [s, 0]));
    attempts.forEach((a: any) => (statusCounts[a._id] = a.count));
    const started = STATUSES.reduce((n, s) => n + statusCounts[s], 0);

    // Fill every day of the range so the chart has no gaps
    const dayMap = new Map(daily.map((d: any) => [d._id, d]));
    const days: { date: string; sales: number; revenue: number }[] = [];
    const fmt = (d: Date) => new Date(d.getTime() + 6 * 3600000).toISOString().slice(0, 10); // Asia/Dhaka
    for (let d = new Date(from); d <= to && days.length < 400; d = new Date(d.getTime() + 86400000)) {
      const key = fmt(d);
      if (days.length && days[days.length - 1].date === key) continue;
      const row: any = dayMap.get(key);
      days.push({ date: key, sales: row?.sales || 0, revenue: row?.revenue || 0 });
    }

    return res.json({
      success: true,
      range: { from, to },
      totals: {
        revenue: t.revenue,
        net: t.net,
        sales: t.sales,
        buyers: t.buyers.filter(Boolean).length,
        average: t.sales ? Math.round((t.revenue / t.sales) * 100) / 100 : 0,
        paidNotUsed: t.unused,
        checkoutsStarted: started,
        conversion: started ? Math.round((statusCounts.paid / started) * 1000) / 10 : 0,
        statusCounts,
      },
      byProduct: byProduct.map((p: any) => ({ type: p._id.type, slug: p._id.slug, name: p.name || p._id.slug, sales: p.sales, revenue: p.revenue })),
      byType: PRODUCT_TYPES.map((type) => {
        const r: any = byType.find((x: any) => x._id === type);
        return { type, sales: r?.sales || 0, revenue: r?.revenue || 0 };
      }),
      daily: days,
      topBuyers: topBuyers.map((b: any) => ({ email: b._id, name: b.name, phone: b.phone, purchases: b.purchases, spent: b.spent, lastAt: b.lastAt })),
    });
  } catch (err) {
    console.error("Admin payment summary error:", err);
    return res.status(500).json({ success: false, message: "Failed to load sales summary" });
  }
};

/** GET /api/admin/payments?status=&type=&slug=&search=&from=&to=&page=&limit= — every payment, newest first. */
export const listPayments = async (req: Request, res: Response) => {
  try {
    const { status, type, slug, search } = req.query;
    const { page, limit, skip } = paging(req);
    const q: Record<string, any> = {};
    if (typeof status === "string" && STATUSES.includes(status)) q.status = status;
    if (typeof type === "string" && (PRODUCT_TYPES as string[]).includes(type)) q.productType = type;
    if (typeof slug === "string" && slug && slug !== "all") q.productSlug = slug;
    if (req.query.from || req.query.to) {
      const { from, to } = range(req);
      q.createdAt = { $gte: from, $lte: to };
    }
    if (typeof search === "string" && search.trim()) {
      const rx = new RegExp(escapeRegex(search.trim()), "i");
      q.$or = [{ "customer.name": rx }, { "customer.email": rx }, { "customer.phone": rx }, { tranId: rx }, { bankTranId: rx }, { productName: rx }];
    }

    const [rows, total, products] = await Promise.all([
      Payment.find(q).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Payment.countDocuments(q),
      Payment.aggregate([{ $group: { _id: { type: "$productType", slug: "$productSlug" }, name: { $last: "$productName" } } }, { $sort: { name: 1 } }]),
    ]);

    return res.json({
      success: true,
      payments: rows,
      products: products.map((p: any) => ({ type: p._id.type, slug: p._id.slug, name: p.name || p._id.slug })),
      pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
    });
  } catch (err) {
    console.error("Admin payments list error:", err);
    return res.status(500).json({ success: false, message: "Failed to load payments" });
  }
};
