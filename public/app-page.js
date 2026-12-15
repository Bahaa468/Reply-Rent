/* Main reply workspace */
(function () {
  var attempt = 0;
  var lastReview = "";
  var copyTimer = null;

  function showQuota(me) {
    var label = document.getElementById("usage-text");
    var bar = document.getElementById("usage-progress");
    if (!label) return;
    if (!me) {
      label.textContent = "Not signed in";
      return;
    }
    label.textContent = me.planName + ": " + me.used + " of " + me.limit + " used";
    if (bar) {
      bar.setAttribute("max", String(me.limit));
      bar.setAttribute("value", String(me.used));
    }
  }

  function showLimit(payload) {
    var card = document.getElementById("limit-card");
    if (!card) return;
    card.hidden = false;
    window.ReplyRent.setText("limit-text", payload.error || "");
    var box = document.getElementById("limit-plans");
    if (box) {
      window.ReplyRent.clearChildren(box);
      (payload.plans || []).forEach(function (p) {
        box.appendChild(window.ReplyRent.planCard(p, p.priceEUR > 0));
      });
    }
    window.ReplyRent.setText("limit-contact", payload.contactEmail ? "Questions? Contact " + payload.contactEmail : "");
    card.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function hideLimit() {
    var card = document.getElementById("limit-card");
    if (card) card.hidden = true;
  }

  function selectedStars() {
    var checked = document.querySelector('input[name="stars"]:checked');
    if (!checked || !checked.value) return undefined;
    return parseInt(checked.value, 10);
  }

  async function refreshMe() {
    var r = await window.ReplyRent.api("GET", "/api/me");
    if (r.status === 200) {
      showQuota(r.data);
      try {
        var p = await window.ReplyRent.api("GET", "/api/profile");
        if (p.status === 200 && p.data && p.data.profile && p.data.profile.default_tone) {
          document.getElementById("tone").value = p.data.profile.default_tone;
        }
      } catch (_e) { /* keep defaults */ }
    } else if (r.status === 401) {
      window.location.href = "/login";
    }
  }

  function setLoading(on) {
    var btn = document.getElementById("write-btn");
    var loading = document.getElementById("reply-loading");
    var empty = document.getElementById("empty-state");
    var result = document.getElementById("reply-result");
    if (on) {
      if (btn) {
        btn.disabled = true;
        window.ReplyRent.clearChildren(btn);
        var spin = document.createElement("span");
        spin.setAttribute("class", "spinner");
        spin.setAttribute("aria-hidden", "true");
        btn.appendChild(spin);
        btn.appendChild(document.createTextNode("Writing…"));
      }
      if (empty) empty.hidden = true;
      if (result) result.hidden = true;
      if (loading) loading.hidden = false;
    } else {
      if (btn) {
        btn.disabled = false;
        window.ReplyRent.clearChildren(btn);
        btn.appendChild(document.createTextNode("Write Reply"));
      }
      if (loading) loading.hidden = true;
    }
  }

  async function generate(isRegen) {
    window.ReplyRent.setText("generate-error", "");
    window.ReplyRent.setText("review-error", "");
    hideLimit();
    var reviewEl = document.getElementById("review");
    var review = reviewEl ? reviewEl.value : "";
    if (!review || !review.trim()) {
      window.ReplyRent.setText("review-error", "Please paste a review first.");
      reviewEl.focus();
      return;
    }
    if (review.length > 1500) {
      window.ReplyRent.setText("review-error", "Review is too long (max 1500 characters).");
      return;
    }
    if (!isRegen) attempt = 0;
    var language = document.getElementById("language").value || "auto";
    var tone = document.getElementById("tone").value || "friendly";
    var stars = selectedStars();
    setLoading(true);
    try {
      var body = { review: review, language: language, tone: tone, attempt: attempt };
      if (stars) body.stars = stars;
      var r = await window.ReplyRent.api("POST", "/api/generate", body);
      if (r.status === 200) {
        lastReview = review;
        var empty = document.getElementById("empty-state");
        var result = document.getElementById("reply-result");
        if (empty) empty.hidden = true;
        if (result) {
          result.hidden = false;
          result.classList.remove("reply-appear");
          void result.offsetWidth;
          result.classList.add("reply-appear");
        }
        document.getElementById("reply").value = r.data.reply || "";
        var warn = document.getElementById("owner-warn");
        if (r.data.needsOwnerCheck) {
          warn.hidden = false;
          window.ReplyRent.setText("owner-warn-text", "Please read this reply carefully before posting." + (r.data.ownerCheckReason ? " " + r.data.ownerCheckReason : ""));
        } else {
          warn.hidden = true;
          window.ReplyRent.setText("owner-warn-text", "");
        }
        var notice = document.getElementById("lang-notice");
        if (r.data.languageConfidence !== undefined && r.data.languageConfidence < 0.5) {
          notice.hidden = false;
          window.ReplyRent.setText("lang-notice-text", "We were not sure about the review language, so we used your default (" + r.data.language + "). Check it reads correctly.");
        } else {
          notice.hidden = true;
          window.ReplyRent.setText("lang-notice-text", "");
        }
        if (r.data.quota) {
          showQuota({ planName: r.data.quota.plan, used: r.data.quota.used, limit: r.data.quota.limit });
          refreshMe();
        }
        if (window.innerWidth < 980) {
          document.getElementById("reply-card").scrollIntoView({ behavior: "smooth", block: "start" });
        }
      } else if (r.status === 402) {
        showLimit(r.data || {});
      } else {
        window.ReplyRent.setText("generate-error", (r.data && r.data.error) || "Could not generate a reply.");
      }
    } finally {
      setLoading(false);
    }
  }

  function flashCopied(ok) {
    var label = document.getElementById("copy-label");
    var copyIcon = document.getElementById("copy-icon");
    var checkIcon = document.getElementById("copied-icon");
    if (!label) return;
    if (copyTimer) clearTimeout(copyTimer);
    if (ok) {
      label.textContent = "Copied";
      if (copyIcon) copyIcon.hidden = true;
      if (checkIcon) checkIcon.hidden = false;
      copyTimer = setTimeout(function () {
        label.textContent = "Copy";
        if (copyIcon) copyIcon.hidden = false;
        if (checkIcon) checkIcon.hidden = true;
      }, 2000);
    }
  }

  function init() {
    window.ReplyRent.wireLogout("logout-btn");
    refreshMe();
    var reviewEl = document.getElementById("review");
    if (reviewEl) {
      var updateCount = function () {
        window.ReplyRent.setText("char-count", String(reviewEl.value.length));
      };
      reviewEl.addEventListener("input", updateCount);
      updateCount();
    }
    document.getElementById("write-btn").addEventListener("click", function () { attempt = 0; generate(false); });
    document.getElementById("regen-btn").addEventListener("click", function () {
      var review = document.getElementById("review").value;
      if (!review || !review.trim()) {
        window.ReplyRent.setText("review-error", "Please paste a review first.");
        return;
      }
      attempt += 1;
      generate(true);
    });
    document.getElementById("clear-btn").addEventListener("click", function () {
      document.getElementById("review").value = "";
      document.getElementById("reply").value = "";
      window.ReplyRent.setText("char-count", "0");
      attempt = 0;
      lastReview = "";
      document.getElementById("reply-result").hidden = true;
      document.getElementById("empty-state").hidden = false;
      var warn = document.getElementById("owner-warn");
      warn.hidden = true;
      window.ReplyRent.setText("owner-warn-text", "");
      var notice = document.getElementById("lang-notice");
      notice.hidden = true;
      window.ReplyRent.setText("lang-notice-text", "");
      window.ReplyRent.setText("generate-error", "");
      window.ReplyRent.setText("review-error", "");
      hideLimit();
      document.getElementById("review").focus();
    });
    document.getElementById("copy-btn").addEventListener("click", async function () {
      var replyEl = document.getElementById("reply");
      var text = replyEl ? replyEl.value : "";
      if (!text) {
        window.ReplyRent.toast("Nothing to copy yet.", "error");
        return;
      }
      try {
        await navigator.clipboard.writeText(text);
        flashCopied(true);
        window.ReplyRent.toast("Copied. Paste it into Google when ready.", "success");
      } catch (_e) {
        if (replyEl) { replyEl.focus(); replyEl.select(); }
        try {
          var ok = document.execCommand("copy");
          flashCopied(!!ok);
          window.ReplyRent.toast(ok ? "Copied. Paste it into Google when ready." : "Copy failed — select the text manually.", ok ? "success" : "error");
        } catch (_e2) {
          window.ReplyRent.toast("Copy failed — select the text manually.", "error");
        }
      }
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
