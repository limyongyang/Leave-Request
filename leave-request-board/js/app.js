// Firebase and the local config are loaded with dynamic import() further
// down (inside initFirebase), not as static imports here. A static import
// that fails (CDN unreachable, ad-blocker, offline) would abort this whole
// module before a single line runs — which would break the entire page,
// including parts that don't need Firebase (the form UI, name lists, the
// admin passcode gate). Dynamic import lets those keep working and lets us
// show a clear "not connected" banner instead of a blank page.

(function () {
  "use strict";

  var NAMES = ["RG","FA","NK","YL","YXJ","AWC","YML","GSC","VTAK","SCB","LYY","DO","TSW","TYH","PEP"];
  var TYPE_BADGE = {
    "Annual Leave": "badge-al",
    "Medical Leave": "badge-mc",
    "Conference": "badge-cme",
    "Other": "badge-other"
  };
  var MONTH_NAMES = ["January","February","March","April","May","June","July","August","September","October","November","December"];

  var state = { requests: [] };
  var writable = true;
  var isAdmin = false;
  var db = null;
  var reqCollection = null;

  // Passcode gate for the admin ("All requests") view. This is a soft
  // deterrent, not real security — the page and its data are downloaded to
  // every viewer regardless, so anyone reading the source could still see
  // everything. It just keeps the default view uncluttered and keeps casual
  // browsing to your own name. See firestore.rules for the actual
  // server-side write validation.
  var ADMIN_HASH = "082ae0e5409aa467129de67b1f3cb72470c6a03bdaec39d64062989095239332";

  async function sha256Hex(str) {
    var enc = new TextEncoder().encode(str);
    var buf = await crypto.subtle.digest("SHA-256", enc);
    return Array.from(new Uint8Array(buf)).map(function (b) { return b.toString(16).padStart(2, "0"); }).join("");
  }

  function parseISO(d) {
    var p = d.split("-").map(Number);
    return new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  }

  function fmtDate(d) {
    var dt = parseISO(d);
    var day = dt.getUTCDate();
    var mon = MONTH_NAMES[dt.getUTCMonth()].slice(0, 3);
    return day + " " + mon;
  }

  function inclusiveDays(start, end) {
    var s = parseISO(start), e = parseISO(end);
    var diff = Math.round((e - s) / 86400000) + 1;
    return diff > 0 ? diff : 0;
  }

  var MIN_ISO = "2027-01-01";
  var MAX_ISO = "2027-06-30";

  // "dd/mm/yyyy" -> { valid, iso }. Rejects malformed and out-of-calendar
  // dates (e.g. 31/02/2027) rather than silently rolling them over.
  function parseDMY(str) {
    if (!str) return { valid: false };
    var m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(str.trim());
    if (!m) return { valid: false };
    var day = Number(m[1]), mon = Number(m[2]), year = Number(m[3]);
    if (mon < 1 || mon > 12 || day < 1 || day > 31) return { valid: false };
    var dt = new Date(Date.UTC(year, mon - 1, day));
    if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== mon - 1 || dt.getUTCDate() !== day) {
      return { valid: false };
    }
    var iso = year + "-" + String(mon).padStart(2, "0") + "-" + String(day).padStart(2, "0");
    return { valid: true, iso: iso };
  }

  // auto-inserts slashes as the person types digits
  function wireDateMask(el) {
    el.addEventListener("input", function () {
      var digits = el.value.replace(/\D/g, "").slice(0, 8);
      var out = digits;
      if (digits.length > 4) out = digits.slice(0, 2) + "/" + digits.slice(2, 4) + "/" + digits.slice(4);
      else if (digits.length > 2) out = digits.slice(0, 2) + "/" + digits.slice(2);
      el.value = out;
    });
  }

  // ---------- rendering the live view from state ----------
  function populateNameSelects() {
    var selects = [
      document.getElementById("f-name"),
      document.getElementById("view-name"),
      document.getElementById("filter-name")
    ];
    NAMES.forEach(function (n) {
      selects.forEach(function (sel) {
        var o = document.createElement("option");
        o.value = n; o.textContent = n;
        sel.appendChild(o);
      });
    });
  }

  function renderSummary() {
    var totals = {};
    state.requests.forEach(function (r) {
      totals[r.name] = (totals[r.name] || 0) + r.days;
    });
    var names = Object.keys(totals).sort();
    var card = document.getElementById("summary-card");
    var wrap = document.getElementById("summary-chips");
    wrap.innerHTML = "";
    if (names.length === 0) { card.style.display = "none"; return; }
    card.style.display = "flex";
    names.forEach(function (n) {
      var chip = document.createElement("span");
      chip.className = "chip";
      chip.innerHTML = n + " <b>" + totals[n] + "d</b>";
      wrap.appendChild(chip);
    });
  }

  // Renders `items` (already the exact set to show) into `body`, grouped by
  // month. Shared by the personal "My requests" list and the admin list.
  function renderRequestList(body, items, emptyText) {
    body.innerHTML = "";

    var sorted = items.slice().sort(function (a, b) {
      return a.start < b.start ? -1 : a.start > b.start ? 1 : 0;
    });

    if (sorted.length === 0) {
      var empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = emptyText;
      body.appendChild(empty);
      return;
    }

    var groups = {};
    var order = [];
    sorted.forEach(function (r) {
      var dt = parseISO(r.start);
      var key = dt.getUTCFullYear() + "-" + String(dt.getUTCMonth() + 1).padStart(2, "0");
      if (!groups[key]) { groups[key] = []; order.push(key); }
      groups[key].push(r);
    });

    order.forEach(function (key) {
      var parts = key.split("-");
      var label = MONTH_NAMES[Number(parts[1]) - 1] + " " + parts[0];
      var group = document.createElement("div");
      group.className = "month-group";
      var h3 = document.createElement("h3");
      h3.textContent = label;
      group.appendChild(h3);

      groups[key].forEach(function (r) {
        var row = document.createElement("div");
        row.className = "req-row";

        var name = document.createElement("span");
        name.className = "r-name";
        name.textContent = r.name;
        row.appendChild(name);

        var type = document.createElement("span");
        type.className = "badge " + (TYPE_BADGE[r.type] || "badge-other");
        type.textContent = r.type;
        row.appendChild(type);

        var dates = document.createElement("span");
        dates.className = "r-dates";
        var range = r.start === r.end ? fmtDate(r.start) : fmtDate(r.start) + " – " + fmtDate(r.end);
        dates.innerHTML = "<span>" + range + "</span><span class=\"days\">" + r.days + (r.days === 1 ? " day" : " days") + "</span>";
        row.appendChild(dates);

        var note = document.createElement("span");
        note.className = "r-note";
        note.textContent = r.note || "";
        row.appendChild(note);

        var del = document.createElement("button");
        del.className = "r-del";
        del.type = "button";
        del.textContent = "Cancel";
        del.setAttribute("aria-label", "Cancel leave request for " + r.name);
        del.addEventListener("click", function () { deleteRequest(r.id); });
        row.appendChild(del);

        group.appendChild(row);
      });

      body.appendChild(group);
    });
  }

  function renderMine() {
    var name = document.getElementById("view-name").value;
    var body = document.getElementById("mine-body");
    if (!name) {
      body.innerHTML = "";
      var empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = "Select your name above to see the leave you’ve submitted.";
      body.appendChild(empty);
      return;
    }
    var items = state.requests.filter(function (r) { return r.name === name; });
    renderRequestList(body, items, "You haven’t submitted any leave requests yet.");
  }

  function renderAdminList() {
    var filter = document.getElementById("filter-name").value;
    var body = document.getElementById("list-body");
    var items = state.requests.filter(function (r) { return !filter || r.name === filter; });
    renderRequestList(body, items, filter
      ? "No leave requests for " + filter + " yet."
      : "No leave requests submitted yet.");
  }

  function renderAll() {
    renderMine();
    if (isAdmin) {
      renderSummary();
      renderAdminList();
    }
  }

  function showMsg(text, kind) {
    var el = document.getElementById("form-msg");
    el.textContent = text;
    el.className = "form-msg show " + (kind || "info");
  }

  function clearMsg() {
    var el = document.getElementById("form-msg");
    el.className = "form-msg";
    el.textContent = "";
  }

  function setConnStatus(state, text) {
    var el = document.getElementById("conn-status");
    var textEl = document.getElementById("conn-status-text");
    el.className = "conn-status" + (state ? " " + state : "");
    textEl.textContent = text;
  }

  // ---------- Firebase wiring ----------
  function looksUnconfigured(cfg) {
    return !cfg || !cfg.apiKey || /^YOUR_/.test(cfg.apiKey) || !cfg.projectId || /^YOUR_/.test(cfg.projectId);
  }

  function showConfigBanner() {
    var banner = document.getElementById("config-banner");
    banner.style.display = "block";
    banner.innerHTML =
      "<strong>Setup needed:</strong> this board isn’t connected to a database yet, so submissions won’t be saved or shared. " +
      "Paste your Firebase project’s config into <code>js/firebase-config.js</code> — see <code>README.md</code> for the steps.";
    setConnStatus("err", "Not connected — see setup banner");
    writable = false;
  }

  var fb = {}; // populated with the Firestore functions once the SDK loads

  async function initFirebase() {
    var configMod;
    try {
      configMod = await import("./firebase-config.js");
    } catch (e) {
      console.error("Couldn’t load js/firebase-config.js:", e);
      showConfigBanner();
      renderAll();
      return;
    }
    var firebaseConfig = configMod.firebaseConfig;

    if (looksUnconfigured(firebaseConfig)) {
      showConfigBanner();
      renderAll();
      return;
    }

    var appMod, storeMod;
    try {
      setConnStatus("", "Loading Firebase…");
      appMod = await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js");
      storeMod = await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js");
    } catch (e) {
      console.error("Couldn’t load the Firebase SDK from the CDN:", e);
      setConnStatus("err", "Couldn’t reach Firebase — check your connection");
      showMsg("Couldn’t load the Firebase SDK (network blocked or offline?). The board can’t save or share requests right now.", "error");
      renderAll();
      return;
    }
    fb.initializeApp = appMod.initializeApp;
    fb.getFirestore = storeMod.getFirestore;
    fb.collection = storeMod.collection;
    fb.addDoc = storeMod.addDoc;
    fb.deleteDoc = storeMod.deleteDoc;
    fb.doc = storeMod.doc;
    fb.onSnapshot = storeMod.onSnapshot;
    fb.query = storeMod.query;
    fb.orderBy = storeMod.orderBy;

    try {
      var app = fb.initializeApp(firebaseConfig);
      db = fb.getFirestore(app);
      reqCollection = fb.collection(db, "leaveRequests");
    } catch (e) {
      console.error("Firebase init failed — check your config values:", e);
      showConfigBanner();
      renderAll();
      return;
    }

    var q = fb.query(reqCollection, fb.orderBy("start"));
    fb.onSnapshot(
      q,
      function (snapshot) {
        state.requests = snapshot.docs.map(function (d) {
          var data = d.data();
          data.id = d.id;
          return data;
        });
        writable = true;
        setConnStatus("ok", "Connected — live");
        renderAll();
      },
      function (err) {
        writable = false;
        setConnStatus("err", "Connection error — see console");
        showMsg("Couldn’t connect to the shared board (" + (err && err.code ? err.code : "unknown error") +
          "). Check your Firebase config and Firestore rules.", "error");
        console.error("Firestore listen failed:", err);
      }
    );
  }

  async function submitRequest(req) {
    if (!writable || !reqCollection) {
      showMsg("This board isn’t connected right now — see the setup banner above.", "error");
      return false;
    }
    try {
      await fb.addDoc(reqCollection, req);
      return true;
    } catch (err) {
      console.error("Failed to submit request:", err);
      showMsg("Couldn’t submit that request (" + (err && err.code ? err.code : "unknown error") + "). Please try again.", "error");
      return false;
    }
  }

  async function deleteRequest(id) {
    if (!writable || !reqCollection) return;
    var req = state.requests.find(function (r) { return r.id === id; });
    if (!req) return;
    if (!window.confirm("Cancel the " + req.type.toLowerCase() + " request for " + req.name + " (" +
        fmtDate(req.start) + (req.start === req.end ? "" : " – " + fmtDate(req.end)) + ")?")) return;
    try {
      await fb.deleteDoc(fb.doc(db, "leaveRequests", id));
    } catch (err) {
      console.error("Failed to cancel request:", err);
      showMsg("Couldn’t cancel that request (" + (err && err.code ? err.code : "unknown error") + ").", "error");
    }
  }

  // ---------- form wiring ----------
  function updateDaysPreview() {
    var startStr = document.getElementById("f-start").value;
    var endStr = document.getElementById("f-end").value;
    var el = document.getElementById("days-preview");
    if (!startStr || !endStr) { el.textContent = ""; return; }
    var start = parseDMY(startStr), end = parseDMY(endStr);
    if (!start.valid || !end.valid) { el.textContent = ""; return; }
    if (end.iso < start.iso) { el.textContent = "End date is before start date."; return; }
    var d = inclusiveDays(start.iso, end.iso);
    el.innerHTML = "<strong>" + d + "</strong> " + (d === 1 ? "day" : "days") + " requested";
  }

  function setViewName(name) {
    document.getElementById("view-name").value = name;
    try { sessionStorage.setItem("leaveBoardViewName", name); } catch (e) {}
  }

  function initForm() {
    wireDateMask(document.getElementById("f-start"));
    wireDateMask(document.getElementById("f-end"));
    document.getElementById("f-start").addEventListener("input", updateDaysPreview);
    document.getElementById("f-end").addEventListener("input", updateDaysPreview);

    document.getElementById("view-name").addEventListener("change", function () {
      setViewName(this.value);
      renderMine();
    });

    var savedViewName = "";
    try { savedViewName = sessionStorage.getItem("leaveBoardViewName") || ""; } catch (e) {}
    if (savedViewName) document.getElementById("view-name").value = savedViewName;

    document.getElementById("leave-form").addEventListener("submit", async function (e) {
      e.preventDefault();
      clearMsg();
      if (!writable) { showMsg("This board isn’t connected right now — see the setup banner above.", "error"); return; }

      var name = document.getElementById("f-name").value;
      var type = document.getElementById("f-type").value;
      var startStr = document.getElementById("f-start").value;
      var endStr = document.getElementById("f-end").value;
      var note = document.getElementById("f-note").value.trim().slice(0, 200);

      if (!name || !type || !startStr || !endStr) { showMsg("Please fill in every field.", "error"); return; }

      var start = parseDMY(startStr), end = parseDMY(endStr);
      if (!start.valid || !end.valid) { showMsg("Enter dates as dd/mm/yyyy.", "error"); return; }
      if (start.iso < MIN_ISO || start.iso > MAX_ISO || end.iso < MIN_ISO || end.iso > MAX_ISO) {
        showMsg("Dates need to fall between 01/01/2027 and 30/06/2027.", "error");
        return;
      }
      if (end.iso < start.iso) { showMsg("End date can’t be before the start date.", "error"); return; }

      var days = inclusiveDays(start.iso, end.iso);
      var req = {
        name: name,
        type: type,
        start: start.iso,
        end: end.iso,
        days: days,
        note: note,
        submittedAt: new Date().toISOString()
      };

      var btn = document.getElementById("submit-btn");
      btn.disabled = true;
      btn.textContent = "Submitting…";

      // so "My requests" shows this submission as soon as it comes back
      setViewName(name);

      var ok = await submitRequest(req);

      btn.disabled = false;
      btn.textContent = "Submit request";
      if (ok) {
        document.getElementById("leave-form").reset();
        updateDaysPreview();
        showMsg("Request submitted.", "info");
      }
    });
  }

  function initAdmin() {
    var openBtn = document.getElementById("admin-open-btn");
    var loginCard = document.getElementById("admin-login-card");
    var passcodeInput = document.getElementById("admin-passcode");
    var adminMsg = document.getElementById("admin-msg");

    function showAdminMsg(text) {
      adminMsg.textContent = text;
      adminMsg.className = "form-msg show error";
    }

    function showAdminViews() {
      isAdmin = true;
      document.getElementById("admin-toggle").style.display = "none";
      loginCard.style.display = "none";
      document.getElementById("admin-card").style.display = "block";
      renderSummary();
      renderAdminList();
    }

    function hideAdminViews() {
      isAdmin = false;
      try { sessionStorage.removeItem("leaveBoardAdmin"); } catch (e) {}
      document.getElementById("admin-card").style.display = "none";
      document.getElementById("summary-card").style.display = "none";
      loginCard.style.display = "none";
      passcodeInput.value = "";
      document.getElementById("admin-toggle").style.display = "flex";
    }

    async function tryUnlock() {
      var val = passcodeInput.value;
      if (!val) return;
      var hash = await sha256Hex(val);
      if (hash === ADMIN_HASH) {
        try { sessionStorage.setItem("leaveBoardAdmin", "1"); } catch (e) {}
        adminMsg.className = "form-msg";
        passcodeInput.value = "";
        showAdminViews();
      } else {
        showAdminMsg("That passcode isn’t right.");
      }
    }

    openBtn.addEventListener("click", function () {
      loginCard.style.display = "block";
      passcodeInput.focus();
    });
    document.getElementById("admin-submit-btn").addEventListener("click", tryUnlock);
    passcodeInput.addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); tryUnlock(); }
    });
    document.getElementById("admin-logout-btn").addEventListener("click", hideAdminViews);
    document.getElementById("filter-name").addEventListener("change", renderAdminList);

    var wasAdmin = false;
    try { wasAdmin = sessionStorage.getItem("leaveBoardAdmin") === "1"; } catch (e) {}
    if (wasAdmin) showAdminViews();
  }

  function exportRows() {
    var rows = [["Name", "Type", "Start", "End", "Days", "Note", "Submitted"]];
    state.requests.slice().sort(function (a, b) {
      return a.start < b.start ? -1 : a.start > b.start ? 1 : 0;
    }).forEach(function (r) {
      rows.push([r.name, r.type, r.start, r.end, r.days, r.note || "", r.submittedAt]);
    });
    return rows;
  }

  function tsvField(v) {
    return String(v == null ? "" : v).replace(/\t/g, " ").replace(/\n/g, " ");
  }

  function csvField(v) {
    v = String(v == null ? "" : v);
    if (/[",\n]/.test(v)) return '"' + v.replace(/"/g, '""') + '"';
    return v;
  }

  function setExportMsg(text, kind) {
    var msgEl = document.getElementById("export-msg") || document.getElementById("admin-msg");
    if (!msgEl) return;
    msgEl.textContent = text;
    msgEl.className = "form-msg show " + (kind || "info");
  }

  function initExport() {
    document.getElementById("export-btn").addEventListener("click", async function () {
      var rows = exportRows();
      var tsv = rows.map(function (row) { return row.map(tsvField).join("\t"); }).join("\n");
      try {
        await navigator.clipboard.writeText(tsv);
        setExportMsg("Copied " + (rows.length - 1) + " request" + (rows.length - 1 === 1 ? "" : "s") +
          " — paste into Excel/Sheets, or paste it to Claude in chat.", "info");
      } catch (e) {
        setExportMsg("Couldn’t copy automatically — select the list above and copy manually.", "error");
      }
    });

    // Download is only reachable from inside the admin card, which is
    // itself behind the passcode gate — same soft-security model as the
    // rest of the admin view (see README's security note).
    document.getElementById("download-csv-btn").addEventListener("click", function () {
      var rows = exportRows();
      var csv = rows.map(function (row) { return row.map(csvField).join(","); }).join("\n");
      var blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = "leave-requests-jan-jun-2027.csv";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setExportMsg("Downloaded " + (rows.length - 1) + " request" + (rows.length - 1 === 1 ? "" : "s") + " as CSV.", "info");
    });
  }

  populateNameSelects();
  initForm();
  initAdmin();
  initExport();
  initFirebase();
})();
