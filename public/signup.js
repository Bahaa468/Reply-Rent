/* Signup page */
(function () {
  var FRIENDLY_CSRF = "Security check failed. Please refresh the page and try again. If it keeps failing, open this page in a new browser tab (not inside an embedded preview) and try again.";

  function friendlyError(data, fallback) {
    if (data && data.error === "Invalid CSRF token.") return FRIENDLY_CSRF;
    return (data && data.error) || fallback;
  }

  async function showTech() {
    try {
      var box = document.getElementById("tech-details");
      var txt = document.getElementById("tech-text");
      if (box && txt && window.ReplyRent.csrfDiagText) {
        var line = window.ReplyRent.csrfDiagText();
        if (window.ReplyRent.csrfEchoText) {
          line += " | " + (await window.ReplyRent.csrfEchoText());
        }
        txt.textContent = line;
        box.hidden = false;
      }
    } catch (_e) { /* never break signup for diagnostics */ }
  }

  function init() {
    var form = document.getElementById("signup-form");
    if (!form) return;
    form.addEventListener("submit", async function (ev) {
      ev.preventDefault();
      window.ReplyRent.setText("form-error", "");
      var btn = form.querySelector('button[type="submit"]');
      if (btn) btn.disabled = true;
      try {
        var email = document.getElementById("email").value.trim();
        var password = document.getElementById("password").value;
        var r = await window.ReplyRent.api("POST", "/api/signup", { email: email, password: password });
        if (r.status === 201) {
          // Verify the login cookie stuck (some browsers/frames block cookies).
          var me = await window.ReplyRent.api("GET", "/api/me");
          if (me.status === 200) {
            window.ReplyRent.toast("Account created. Welcome!", "success");
            window.location.href = "/app";
          } else {
            window.ReplyRent.setText("form-error", "Your account was created, but your browser blocked the login cookie. Please open this site in a new browser tab and log in with your email and password.");
            if (btn) btn.disabled = false;
          }
        } else {
          window.ReplyRent.setText("form-error", friendlyError(r.data, "Sign up failed."));
          showTech();
        }
      } finally {
        if (btn && document.getElementById("form-error").textContent === "") {
          /* navigating away; keep disabled */
        } else if (btn) {
          btn.disabled = false;
        }
      }
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
