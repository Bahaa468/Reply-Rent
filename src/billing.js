// Stub billing functions. Payments are NOT implemented.
// Future work: integrate Stripe / Viva Wallet here. Single instance + persistent disk required.

function getPlanById(planId) {
  const cfg = require("./config");
  return cfg.PLANS.find((p) => p.id === planId) || null;
}

function createCheckoutSessionStub(_userId, _planId) {
  const err = new Error("Payments are not implemented in this version (stub).");
  err.code = "BILLING_STUB";
  throw err;
}

function handleWebhookStub(_event) {
  const err = new Error("Payments webhook is not implemented in this version (stub).");
  err.code = "BILLING_STUB";
  throw err;
}

function formatPrice(plan) {
  if (!plan) return "";
  if (plan.priceEUR === 0) return "Free";
  return `\u20AC${plan.priceEUR}/mo`;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { getPlanById, createCheckoutSessionStub, handleWebhookStub, formatPrice };
}
