/* Landing: pricing + contact rendered from config, never hardcoded. */
(function () {
  async function init() {
    try {
      var cfg = await window.ReplyRent.loadConfig();
      window.ReplyRent.setText("price-note", cfg.priceNote || "");
      var box = document.getElementById("plans");
      if (box) {
        window.ReplyRent.clearChildren(box);
        (cfg.plans || []).forEach(function (p) {
          box.appendChild(window.ReplyRent.planCard(p, p.priceEUR > 0));
        });
      }
    } catch (_e) {
      window.ReplyRent.setText("price-note", "Pricing is currently unavailable.");
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
