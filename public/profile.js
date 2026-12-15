/* Profile + approved lines */
(function () {
  var TOPICS = ["customer_service", "vehicle_condition", "cleanliness", "booking", "pickup_delay", "deposit", "insurance", "fuel_policy", "damage_dispute", "accident", "safety", "legal_threat", "discrimination"];
  var editingId = null;

  async function loadProfile() {
    var r = await window.ReplyRent.api("GET", "/api/profile");
    if (r.status === 401) { window.location.href = "/login"; return; }
    if (r.status === 200 && r.data.profile) {
      var p = r.data.profile;
      document.getElementById("company_name").value = p.company_name || "";
      document.getElementById("signoff").value = p.signoff || "";
      document.getElementById("phone").value = p.phone || "";
      document.getElementById("email").value = p.email || "";
      document.getElementById("default_language").value = p.default_language || "en";
      document.getElementById("default_tone").value = p.default_tone || "friendly";
    }
  }

  function lineItem(line) {
    var li = document.createElement("li");
    var topic = document.createElement("div");
    topic.setAttribute("class", "line-topic");
    topic.textContent = line.topic;
    var text = document.createElement("div");
    text.setAttribute("class", "line-text");
    text.textContent = line.text;
    var actions = document.createElement("div");
    actions.setAttribute("class", "row-actions");
    var edit = document.createElement("button");
    edit.setAttribute("type", "button");
    edit.setAttribute("class", "btn btn-secondary btn-sm");
    edit.textContent = "Edit";
    edit.addEventListener("click", function () {
      editingId = line.id;
      document.getElementById("line-topic").value = line.topic;
      document.getElementById("line-text").value = line.text;
      document.getElementById("line-text").focus();
      window.ReplyRent.setText("line-error", "");
      var addBtn = document.querySelector('#line-form button[type="submit"]');
      if (addBtn) addBtn.textContent = "Save changes";
    });
    var del = document.createElement("button");
    del.setAttribute("type", "button");
    del.setAttribute("class", "btn btn-danger btn-sm");
    del.textContent = "Delete";
    del.setAttribute("aria-label", "Delete line: " + line.text.slice(0, 40));
    del.addEventListener("click", async function () {
      var r = await window.ReplyRent.api("DELETE", "/api/approved-lines/" + line.id);
      if (r.status === 200) {
        window.ReplyRent.toast("Line deleted.", "success");
        loadLines();
      } else {
        window.ReplyRent.toast((r.data && r.data.error) || "Delete failed.", "error");
      }
    });
    actions.appendChild(edit);
    actions.appendChild(del);
    li.appendChild(topic);
    li.appendChild(text);
    li.appendChild(actions);
    return li;
  }

  async function loadLines() {
    var sel = document.getElementById("line-topic");
    if (sel.options.length === 0) {
      TOPICS.forEach(function (t) {
        var o = document.createElement("option");
        o.value = t;
        o.textContent = t;
        sel.appendChild(o);
      });
    }
    var r = await window.ReplyRent.api("GET", "/api/approved-lines");
    var list = document.getElementById("lines-list");
    window.ReplyRent.clearChildren(list);
    if (r.status !== 200) return;
    var lines = r.data.lines || [];
    window.ReplyRent.setText("lines-count", lines.length + " of 10 used");
    if (lines.length === 0) {
      var li = document.createElement("li");
      li.textContent = "No saved lines yet. Add your first one above.";
      list.appendChild(li);
      return;
    }
    lines.forEach(function (line) {
      list.appendChild(lineItem(line));
    });
  }

  function init() {
    loadProfile();
    loadLines();
    document.getElementById("profile-form").addEventListener("submit", async function (ev) {
      ev.preventDefault();
      window.ReplyRent.setText("profile-msg", "");
      var body = {
        company_name: document.getElementById("company_name").value,
        signoff: document.getElementById("signoff").value,
        phone: document.getElementById("phone").value,
        email: document.getElementById("email").value,
        default_language: document.getElementById("default_language").value,
        default_tone: document.getElementById("default_tone").value,
      };
      var r = await window.ReplyRent.api("PUT", "/api/profile", body);
      if (r.status === 200) {
        var msg = document.getElementById("profile-msg");
        msg.textContent = "Saved.";
        msg.setAttribute("class", "inline-ok");
        window.ReplyRent.toast("Profile saved.", "success");
      } else {
        var msg2 = document.getElementById("profile-msg");
        msg2.textContent = (r.data && r.data.error) || "Save failed.";
        msg2.setAttribute("class", "form-error");
      }
    });
    document.getElementById("line-form").addEventListener("submit", async function (ev) {
      ev.preventDefault();
      window.ReplyRent.setText("line-error", "");
      var topic = document.getElementById("line-topic").value;
      var text = document.getElementById("line-text").value;
      var r;
      if (editingId) {
        r = await window.ReplyRent.api("PUT", "/api/approved-lines/" + editingId, { topic: topic, text: text });
      } else {
        r = await window.ReplyRent.api("POST", "/api/approved-lines", { topic: topic, text: text });
      }
      if (r.status === 201 || r.status === 200) {
        document.getElementById("line-text").value = "";
        editingId = null;
        var addBtn = document.querySelector('#line-form button[type="submit"]');
        if (addBtn) addBtn.textContent = "Add line";
        window.ReplyRent.toast("Line saved.", "success");
        loadLines();
      } else {
        window.ReplyRent.setText("line-error", (r.data && r.data.error) || "Could not save line.");
      }
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
