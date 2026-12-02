import axios from "axios";


const SANDBOX = "https://sandbox.sslcommerz.com";
const LIVE = "https://securepay.sslcommerz.com";

export function sslConfig() {
  const storeId = process.env.SSLCZ_STORE_ID || "";
  const storePassword = process.env.SSLCZ_STORE_PASSWORD || "";
  const isLive = String(process.env.SSLCZ_IS_LIVE || "false").toLowerCase() === "true";
  return { storeId, storePassword, isLive, base: isLive ? LIVE : SANDBOX };
}

export interface InitParams {
  tranId: string;
  amount: number;
  productName: string;
  productCategory: string;
  customer: { name: string; email: string; phone: string };
  successUrl: string;
  failUrl: string;
  cancelUrl: string;
  ipnUrl: string;
  valueA?: string;
  valueB?: string;
  valueC?: string;
}

export interface InitResult {
  ok: boolean;
  gatewayUrl?: string;
  sessionKey?: string;
  reason?: string;
}

/** POST /gwprocess/v4/api.php — creates a session and returns the hosted payment page URL. */
export async function initSession(p: InitParams): Promise<InitResult> {
  const { storeId, storePassword, base } = sslConfig();
  if (!storeId || !storePassword) return { ok: false, reason: "Payment gateway is not configured" };

  const form = new URLSearchParams({
    store_id: storeId,
    store_passwd: storePassword,
    total_amount: p.amount.toFixed(2),
    currency: "BDT",
    tran_id: p.tranId,
    success_url: p.successUrl,
    fail_url: p.failUrl,
    cancel_url: p.cancelUrl,
    ipn_url: p.ipnUrl,

    // Customer (cus_add1/city/postcode/country are mandatory fields in the API)
    cus_name: p.customer.name.slice(0, 50),
    cus_email: p.customer.email.slice(0, 50),
    cus_phone: p.customer.phone.slice(0, 20),
    cus_add1: "Bangladesh",
    cus_city: "Dhaka",
    cus_postcode: "1000",
    cus_country: "Bangladesh",

    // Digital service: nothing is shipped
    shipping_method: "NO",
    num_of_item: "1",
    product_name: p.productName.slice(0, 255),
    product_category: p.productCategory.slice(0, 50),
    product_profile: "non-physical-goods",

    value_a: p.valueA || "",
    value_b: p.valueB || "",
    value_c: p.valueC || "",
  });

  try {
    const { data } = await axios.post(`${base}/gwprocess/v4/api.php`, form.toString(), {
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      timeout: 30000,
    });
    if (data?.status === "SUCCESS" && data?.GatewayPageURL) {
      return { ok: true, gatewayUrl: data.GatewayPageURL, sessionKey: data.sessionkey };
    }
    return { ok: false, reason: data?.failedreason || "Could not start the payment" };
  } catch (err: any) {
    console.error("SSLCOMMERZ init error:", err?.message);
    return { ok: false, reason: "Payment gateway is not reachable" };
  }
}

export interface ValidationResult {
  status?: string; // VALID | VALIDATED | INVALID_TRANSACTION | ...
  tran_id?: string;
  val_id?: string;
  amount?: string;
  store_amount?: string;
  currency?: string;
  bank_tran_id?: string;
  card_type?: string;
  card_brand?: string;
  card_issuer?: string;
  risk_level?: string;
  risk_title?: string;
  value_a?: string;
  APIConnect?: string;
  [k: string]: any;
}

/** GET /validator/api/validationserverAPI.php — the only source of truth for a payment. */
export async function validatePayment(valId: string): Promise<ValidationResult | null> {
  const { storeId, storePassword, base } = sslConfig();
  try {
    const { data } = await axios.get(`${base}/validator/api/validationserverAPI.php`, {
      params: { val_id: valId, store_id: storeId, store_passwd: storePassword, format: "json", v: 1 },
      timeout: 30000,
    });
    return data || null;
  } catch (err: any) {
    console.error("SSLCOMMERZ validation error:", err?.message);
    return null;
  }
}

/** GET merchantTransIDvalidationAPI.php by tran_id — used to recover payments whose callback was missed. */
export async function queryByTranId(tranId: string): Promise<any[] | null> {
  const { storeId, storePassword, base } = sslConfig();
  try {
    const { data } = await axios.get(`${base}/validator/api/merchantTransIDvalidationAPI.php`, {
      params: { tran_id: tranId, store_id: storeId, store_passwd: storePassword, format: "json" },
      timeout: 30000,
    });
    return Array.isArray(data?.element) ? data.element : [];
  } catch (err: any) {
    console.error("SSLCOMMERZ query error:", err?.message);
    return null;
  }
}
