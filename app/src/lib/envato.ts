/**
 * @deprecated Prefer `@/lib/purchase-verify`. Kept so older imports keep working.
 */
export {
  verifyPurchaseCode as verifyEnvatoPurchaseCode,
  purchaseVerifyConfigured as envatoConfigured,
  devPurchaseCodesAllowed as mockAllowed,
  type PurchaseVerifyResult as EnvatoVerifyResult,
  type PurchaseVerifyOk as EnvatoVerifyOk,
  type PurchaseVerifyFail as EnvatoVerifyFail,
} from "./purchase-verify";
