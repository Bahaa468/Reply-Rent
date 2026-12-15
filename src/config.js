// Single source of truth for ReplyRent configuration.
// Pricing pages and quota logic must read from here. Never hardcode prices elsewhere.
const config = {
  APP_NAME: "ReplyRent",
  PLANS: [
    { id: "TRIAL", name: "Trial", priceEUR: 0, repliesPerMonth: 10 },
    { id: "STARTER", name: "Starter", priceEUR: 19, repliesPerMonth: 150 },
  ],
  TRIAL_LIFETIME_REPLIES: 10,
  FREE_REGENERATIONS_PER_REVIEW: 3,
  MAX_REVIEW_CHARS: 1500,
  PRICE_NOTE: "Prices are placeholders and exclude VAT. No payment is collected in this version.",
  CONTACT_EMAIL: "support@replyrent.gr",
};

if (typeof module !== "undefined" && module.exports) {
  module.exports = config;
}
