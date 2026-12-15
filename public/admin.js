/* Admin dashboard */
(function () {
  async function loadStats() {
    var r = await window.ReplyRent.api("GET", "/api/admin/stats");
    if (r.status === 403 || r.status === 401) {
      window.ReplyRent.setText("admin-error", "Admin access required. Sign in as an admin.");
      return false;
    }
    if (r.status !== 200) {
      window.ReplyRent.setText("admin-error", "Could not load stats.");
      return false;
    }
    var s = r.data;
    window.ReplyRent.setText("stat-total", String(s.totalUsers));
    window.ReplyRent.setText("stat-active", String(s.activeUsers));
    window.ReplyRent.setText("stat-replies", String(s.totalReplies));
    var parts = [];
    for (var k in s.planDistribution) parts.push(k + ": " + s.planDistribution[k]);
    window.ReplyRent.setText("stat-plans", parts.join(" · ") || "none");
    return true;
  }

  function actionButton(label, cls, onClick) {
    var b = document.createElement("button");
    b.setAttribute("type", "button");
    b.setAttribute("class", cls);
    b.textContent = label;
    b.addEventListener("click", onClick);
    return b;
  }

  async function loadUsers() {
    var q = document.getElementById("search").value || "";
    var r = await window.ReplyRent.api("GET", "/api/admin/users?search=" + encodeURIComponent(q));
    if (r.status !== 200) return;
    var body = document.getElementById("users-body");
    window.ReplyRent.clearChildren(body);
    var users = r.data.users || [];
    if (users.length === 0) {
      var tr = document.createElement("tr");
      var td = document.createElement("td");
      td.setAttribute("colspan", "5");
      td.textContent = "No users found.";
      tr.appendChild(td);
      body.appendChild(tr);
      return;
    }
    users.forEach(function (u) {
      var tr = document.createElement("tr");
      var tdE = document.createElement("td"); tdE.textContent = u.email;
      var tdP = document.createElement("td"); tdP.textContent = u.plan;
      var tdU = document.createElement("td"); tdU.textContent = u.quota.used + "/" + u.quota.limit;
      var tdA = document.createElement("td"); tdA.textContent = u.is_active ? "yes" : "no";
      var tdB = document.createElement("td");
      var actions = document.createElement("div");
      actions.setAttribute("class", "row-actions");
      actions.appendChild(actionButton(u.is_active ? "Disable" : "Enable", "btn btn-secondary btn-sm", async function () {
        await window.ReplyRent.api("PATCH", "/api/admin/users/" + u.id, { is_active: !u.is_active });
        loadUsers();
      }));
      actions.appendChild(actionButton("Starter+30d", "btn btn-secondary btn-sm", async function () {
        var until = new Date(Date.now() + 30 * 86400000).toISOString();
        await window.ReplyRent.api("PATCH", "/api/admin/users/" + u.id, { plan: "STARTER", paid_until: until });
        window.ReplyRent.toast("Plan updated for " + u.email, "success");
        loadUsers();
      }));
      actions.appendChild(actionButton("Reset pw", "btn btn-secondary btn-sm", async function () {
        var pw = window.prompt("New password (min 8 chars) for " + u.email);
        if (!pw) return;
        var rr = await window.ReplyRent.api("POST", "/api/admin/users/" + u.id + "/reset-password", { newPassword: pw });
        window.ReplyRent.toast(rr.status === 200 ? "Password reset." : ((rr.data && rr.data.error) || "Reset failed."), rr.status === 200 ? "success" : "error");
      }));
      var dateInput = document.createElement("input");
      dateInput.setAttribute("type", "date");
      dateInput.setAttribute("class", "input");
      dateInput.setAttribute("aria-label", "Paid until date for " + u.email);
      if (u.quota.paidUntil) dateInput.value = u.quota.paidUntil.slice(0, 10);
      dateInput.addEventListener("change", async function () {
        var v = dateInput.value ? new Date(dateInput.value + "T00:00:00Z").toISOString() : null;
        var rr = await window.ReplyRent.api("PATCH", "/api/admin/users/" + u.id, { paid_until: v });
        window.ReplyRent.toast(rr.status === 200 ? "Date updated." : "Update failed.", rr.status === 200 ? "success" : "error");
      });
      var planSel = document.createElement("select");
      planSel.setAttribute("class", "select");
      planSel.setAttribute("aria-label", "Plan for " + u.email);
      ["TRIAL", "STARTER"].forEach(function (p) {
        var o = document.createElement("option");
        o.value = p;
        o.textContent = p;
        if (u.plan === p) o.selected = true;
        planSel.appendChild(o);
      });
      planSel.addEventListener("change", async function () {
        await window.ReplyRent.api("PATCH", "/api/admin/users/" + u.id, { plan: planSel.value });
        loadUsers();
      });
      actions.appendChild(planSel);
      actions.appendChild(dateInput);
      tdB.appendChild(actions);
      tr.appendChild(tdE); tr.appendChild(tdP); tr.appendChild(tdU); tr.appendChild(tdA); tr.appendChild(tdB);
      body.appendChild(tr);
    });
  }

  function init() {
    loadStats().then(function (ok) { if (ok) loadUsers(); });
    document.getElementById("search").addEventListener("input", loadUsers);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
