/**
 * Marketplace-agnostic purchase-code verification.
 *
 * Active provider: MARKETPLACE_PROVIDER=auto|dev|envato|edd|freemius
 * - auto: Envato only if ENVATO_* set (legacy, silent); else DEV codes when allowed; else not configured
 * - Future: set EDD_* / FREEMIUS_* and MARKETPLACE_PROVIDER accordingly — same plugin API
 *
 * Dev codes (ops only, never shown in buyer UI): DEV-… ; legacy MOCK-/TEST- still accepted silently.
 */
import { env } from "./env";
import { isProduction } from "./security";

export type PurchaseVerifyOk = {
  ok: true;
  provider: string;
  buyer: string;
  itemId: string;
  itemName: string;
  soldAt: string;
  licenseLabel: string;
  issuedViaDev: boolean;
};

export type PurchaseVerifyFail = {
  ok: false;
  error: string;
};

export type PurchaseVerifyResult = PurchaseVerifyOk | PurchaseVerifyFail;

function truthyFlag(name: string) {
  return env(name, "") === "1";
}

/**
 * Dev/DEV-/TEST- purchase codes — explicit flag only (never implied by NODE_ENV).
 * Production additionally requires FORCE_MOCK_IN_PROD (ops escape hatch; avoid).
 */
export function devPurchaseCodesAllowed() {
  const flagged =
    truthyFlag("ALLOW_DEV_PURCHASE_CODES") || truthyFlag("ALLOW_MOCK_ENVATO");
  if (!flagged) {
    return false;
  }
  if (isProduction()) {
    return truthyFlag("FORCE_MOCK_IN_PROD");
  }
  return true;
}

export function envatoProviderConfigured() {
  return Boolean(env("ENVATO_PERSONAL_TOKEN") && env("ENVATO_ITEM_ID"));
}

export function eddProviderConfigured() {
  return Boolean(env("EDD_STORE_URL") && env("EDD_ITEM_ID"));
}

export function freemiusProviderConfigured() {
  return Boolean(env("FREEMIUS_PRODUCT_ID") && env("FREEMIUS_API_TOKEN"));
}

export function marketplaceProviderName() {
  const raw = env("MARKETPLACE_PROVIDER", "auto").trim().toLowerCase() || "auto";
  return raw;
}

export function purchaseVerifyConfigured() {
  const p = marketplaceProviderName();
  if (p === "dev") return devPurchaseCodesAllowed();
  if (p === "envato") return envatoProviderConfigured() || devPurchaseCodesAllowed();
  if (p === "edd") return eddProviderConfigured() || devPurchaseCodesAllowed();
  if (p === "freemius") return freemiusProviderConfigured() || devPurchaseCodesAllowed();
  // auto
  return (
    envatoProviderConfigured() ||
    eddProviderConfigured() ||
    freemiusProviderConfigured() ||
    devPurchaseCodesAllowed()
  );
}

function isDevPurchaseCode(code: string) {
  return /^(DEV|MOCK|TEST)[-_]/i.test(code);
}

async function verifyDevCode(purchaseCode: string): Promise<PurchaseVerifyResult> {
  if (!devPurchaseCodesAllowed()) {
    return { ok: false, error: "Purchase code verification is not available." };
  }
  if (!isDevPurchaseCode(purchaseCode)) {
    return {
      ok: false,
      error: "Could not verify this purchase code. Check the code and try again.",
    };
  }
  return {
    ok: true,
    provider: "dev",
    buyer: "",
    itemId: "0",
    itemName: "Prime Fleet",
    soldAt: new Date().toISOString(),
    licenseLabel: "Marketplace purchase",
    issuedViaDev: true,
  };
}

async function verifyEnvatoLive(purchaseCode: string): Promise<PurchaseVerifyResult> {
  const token = env("ENVATO_PERSONAL_TOKEN");
  const itemId = env("ENVATO_ITEM_ID");
  if (!token || !itemId) {
    return { ok: false, error: "Purchase code verification is not configured." };
  }

  const url = `https://api.envato.com/v3/market/author/sale?code=${encodeURIComponent(purchaseCode)}`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    },
    cache: "no-store",
  });
  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    description?: string;
    item?: { id?: number | string; name?: string };
    buyer?: string;
    sold_at?: string;
    license?: string;
  };

  if (!res.ok) {
    const msg =
      data.error ||
      data.description ||
      (res.status === 404 ? "Invalid purchase code." : "Could not verify purchase code.");
    return { ok: false, error: String(msg) };
  }

  const saleItemId = String(data.item?.id ?? "");
  if (saleItemId && saleItemId !== String(itemId)) {
    return { ok: false, error: "This purchase code is for a different product." };
  }

  const buyer = String(data.buyer || "");
  return {
    ok: true,
    provider: "envato",
    buyer,
    itemId: saleItemId || String(itemId),
    itemName: String(data.item?.name || "Prime Fleet"),
    soldAt: String(data.sold_at || ""),
    licenseLabel: buyer ? `Purchase · ${buyer}` : "Marketplace purchase",
    issuedViaDev: false,
  };
}

/** Placeholder until EDD_STORE_URL + EDD_ITEM_ID are wired. */
async function verifyEdd(purchaseCode: string): Promise<PurchaseVerifyResult> {
  void purchaseCode;
  if (!eddProviderConfigured()) {
    return { ok: false, error: "Purchase code verification is not configured." };
  }
  // Soft stub — implement activate_license against EDD Soft Licensing API when store is ready.
  return {
    ok: false,
    error: "EDD purchase verification is not enabled yet. Use a license key, or contact support.",
  };
}

/** Placeholder until Freemius product + token are wired. */
async function verifyFreemius(purchaseCode: string): Promise<PurchaseVerifyResult> {
  void purchaseCode;
  if (!freemiusProviderConfigured()) {
    return { ok: false, error: "Purchase code verification is not configured." };
  }
  return {
    ok: false,
    error: "Freemius purchase verification is not enabled yet. Use a license key, or contact support.",
  };
}

/**
 * Resolve provider and verify a purchase / license code from any marketplace.
 */
export async function verifyPurchaseCode(code: string): Promise<PurchaseVerifyResult> {
  const purchaseCode = String(code || "").trim();
  if (!purchaseCode) {
    return { ok: false, error: "Enter your purchase code." };
  }

  // Dev codes always try the local issuer first when allowed (any provider mode).
  if (isDevPurchaseCode(purchaseCode) && devPurchaseCodesAllowed()) {
    return verifyDevCode(purchaseCode);
  }

  const provider = marketplaceProviderName();

  if (provider === "dev") {
    return verifyDevCode(purchaseCode);
  }
  if (provider === "edd") {
    return verifyEdd(purchaseCode);
  }
  if (provider === "freemius") {
    return verifyFreemius(purchaseCode);
  }
  if (provider === "envato") {
    if (envatoProviderConfigured()) return verifyEnvatoLive(purchaseCode);
    return verifyDevCode(purchaseCode);
  }

  // auto
  if (eddProviderConfigured()) return verifyEdd(purchaseCode);
  if (freemiusProviderConfigured()) return verifyFreemius(purchaseCode);
  if (envatoProviderConfigured()) return verifyEnvatoLive(purchaseCode);
  if (devPurchaseCodesAllowed()) {
    return {
      ok: false,
      error: "Could not verify this purchase code. Check the code and try again.",
    };
  }
  return { ok: false, error: "Purchase code verification is not configured. Contact support." };
}

/** @deprecated Use purchaseVerifyConfigured / verifyPurchaseCode */
export function envatoConfigured() {
  return envatoProviderConfigured();
}

/** @deprecated Use devPurchaseCodesAllowed */
export function mockAllowed() {
  return devPurchaseCodesAllowed();
}

/** @deprecated Use verifyPurchaseCode */
export async function verifyEnvatoPurchaseCode(code: string): Promise<PurchaseVerifyResult> {
  return verifyPurchaseCode(code);
}
