"use strict";
const systemDark = matchMedia("(prefers-color-scheme: dark)");
function applyTheme() {
  const choice = localStorage.cqTheme || "auto";
  document.documentElement.dataset.theme = (
    choice === "auto" ? systemDark.matches : choice === "dark"
  )
    ? "dark"
    : "light";
}
applyTheme();
systemDark.addEventListener?.("change", applyTheme);
const $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)];
const dlg = $("#dialog"),
  menu = $("#popover"),
  main = $("#main");
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (x) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        x
      ],
  );
const icon = (n, s = 18) =>
  '<svg width="' +
  s +
  '" height="' +
  s +
  '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  icons[n] +
  "</svg>";
function btn(act, label, ico = "", cls = "", title = "", size = 17) {
  return (
    '<button type="button" class="' +
    cls +
    '" data-act="' +
    act +
    '" ' +
    (title
      ? 'title="' + esc(title) + '" aria-label="' + esc(title) + '"'
      : "") +
    ">" +
    (ico ? icon(ico, size) : "") +
    label +
    "</button>"
  );
}
const cash = (n) =>
  (n / 100).toLocaleString("de-DE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }) + " €";
const short = (d) => d.slice(0, 10).split("-").reverse().join("/");
const dateLong = (d) =>
  new Date(d + "T12:00:00").toLocaleDateString("es-ES", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
const diff = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);
const sum = (list, field = "balance") => list.reduce((v, r) => v + r[field], 0);
const norm = (s) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
const pretty = (s) =>
  s === s.toUpperCase()
    ? s.toLowerCase().replace(/(^|[\s.'-])\p{L}/gu, (v) => v.toUpperCase())
    : s;
const plural = (n, one, many = one + "s") => n + " " + (n === 1 ? one : many);
const periods = {
  1: "Cada día",
  3: "Cada 3 días",
  7: "Cada semana",
  14: "Cada 2 semanas",
  30: "Cada 30 días",
};
const labels = [
  "Hasta 60 días",
  "61 a 180 días",
  "181 a 365 días",
  "Más de 365 días",
];
const bucket = (n) => (n <= 60 ? 0 : n <= 180 ? 1 : n <= 365 ? 2 : 3);
const portfolio = () =>
  mode === "previous" ? "Cartera anterior" : "Mi cartera";
const titles = {
  home: "Cartera de cobros",
  clients: "Clientes",
  history: "Historial",
  alerts: "Avisos de cobro",
};
let mode = "real",
  view = "home",
  data,
  customers = [],
  active = [],
  alerts = [],
  pending = [],
  events = [];
let filters,
  order,
  desc,
  page,
  graph = "amount",
  currentFile,
  currentRows,
  timer,
  lastToast,
  busy = false;
function reset() {
  filters = { search: "", rank: "", age: "", status: "", min: "", risk: "" };
  order = view === "history" ? "time" : view === "clients" ? "name" : "score";
  desc = order !== "name";
  page = 1;
}
reset();
function toast(text, act = "", label = "Ver avisos") {
  clearTimeout(timer);
  const t = $("#toast");
  t.innerHTML =
    esc(text) +
    (act ? btn(act, label, "", "toastLink") : "") +
    btn("dismiss", "", "X", "plain", "Cerrar", 16);
  t.hidden = false;
  timer = setTimeout(() => (t.hidden = true), 6500);
}
function fail(e) {
  const box = $("#error");
  if (dlg.open && box) {
    box.textContent = e.message;
    box.hidden = false;
    box.scrollIntoView({ block: "nearest" });
  } else toast(e.message);
}
function prepare(d) {
  data = d;
  const byClient = new Map();
  customers = d.clients.map((c, i) => {
    const item = {
      ...c,
      i,
      name: c.alias || pretty(c.name),
      original: c.name,
      docs: [],
      all: [],
    };
    byClient.set(c.code, item);
    return item;
  });
  const byDoc = new Map();
  pending = [];
  events = [];
  for (const doc of d.docs) {
    const c = byClient.get(doc.code);
    byDoc.set(doc.id, doc);
    doc.age = diff(d.today, doc.due);
    c.all.push(doc);
    if (doc.balance) {
      c.docs.push(doc);
      pending.push(doc);
    }
    events.push({
      c,
      doc,
      kind: doc.source === "PDF" ? "Importación PDF" : "Alta manual",
      amount: doc.amount,
      time: doc.created,
      date: doc.created,
    });
  }
  for (const p of d.payments) {
    const doc = byDoc.get(p.doc),
      c = byClient.get(doc.code);
    events.push({
      c,
      doc,
      p,
      kind: p.reversed ? "Pago anulado" : "Pago recibido",
      time: p.created,
      date: p.paid,
      amount: p.amount,
    });
    if (p.reversed)
      events.push({
        c,
        doc,
        kind: "Anulación",
        time: p.reversed,
        date: p.reversed,
        amount: p.amount,
      });
  }
  for (const c of customers) {
    c.amount = sum(c.docs);
    c.count = c.docs.length;
    c.due = c.docs[0]?.due;
    c.age = c.docs[0]?.age ?? -Infinity;
    c.score =
      c.age < 0
        ? 0
        : 60 * Math.min(c.age / 365, 1) + 40 * Math.min(c.amount / 100000, 1);
    c.rank = c.score >= 60 ? "Alta" : c.score >= 25 ? "Media" : "Baja";
    c.search = norm(
      [
        c.name,
        c.original,
        c.code,
        c.phone,
        c.notes,
        ...(c.contacts || []).map((r) => r.kind + " " + r.text),
        ...c.all.map((r) => r.ref),
      ].join(" "),
    );
  }
  active = customers.filter((c) => c.amount);
  alerts = active.filter((c) => c.notice <= data.today);
}
async function refresh() {
  const d = await request("state");
  prepare(d);
  render();
}
function navigate(v) {
  view = v;
  reset();
  dlg.close();
  render();
  window.scrollTo(0, 0);
}
function render() {
  document.title = "CobrosQuin · " + titles[view];
  $("#top").innerHTML =
    '<button data-act="home" class="brand"><img src="' +
    esc(data.company?.logo || "./logo.svg") +
    '" width="34" alt="" ' +
    (data.company?.logo ? 'class="companyLogo"' : "") +
    ">" +
    (data.company?.name
      ? "<strong>" + esc(data.company.name) + "</strong>"
      : "Cobros<span>Quin</span>") +
    "</button><nav>" +
    [
      ["home", "Cartera", "Wallet"],
      ["clients", "Clientes", "Users"],
      ["history", "Historial", "History"],
    ]
      .map(([a, l, i]) => btn(a, l, i, view === a ? "selected" : "", "", 18))
      .join("") +
    btn(
      "alerts",
      "Avisos" + (alerts.length ? "<i></i>" : ""),
      "Bell",
      "mobile " + (view === "alerts" ? "selected" : ""),
    ) +
    '</nav><div class="profile">' +
    btn(
      "alerts",
      alerts.length ? "<i></i>" : "",
      "Bell",
      "bell " + (view === "alerts" ? "selected" : ""),
      "Avisos de cobro" + (alerts.length ? " (" + alerts.length + ")" : ""),
      21,
    ) +
    '<span class="divider"></span>' +
    btn(
      "profile",
      data.hasPrevious ? portfolio() : "",
      "Settings",
      "userMenu",
      "Ajustes de cartera",
      22,
    ) +
    "</div>";
  let actions =
    view === "alerts"
      ? btn("period", "Configurar avisos", "Settings") +
        (alerts.length
          ? btn("allReviewed", "Marcar como revisados", "CheckCheck", "primary")
          : "")
      : view === "history"
        ? btn("download", "Exportar CSV", "Download")
        : btn("pdf", "Importar PDF", "Upload") +
          btn("new", "Nuevo cobro", "Plus", "primary", "", 20);
  main.dataset.view = view;
  main.innerHTML =
    '<div class="heading"><div><h1>' +
    titles[view] +
    '</h1><div class="today">' +
    icon("CalendarDays", 16) +
    "<span>" +
    dateLong(data.today) +
    '</span></div></div><div class="actions">' +
    actions +
    "</div></div>" +
    (view === "home"
      ? '<section class="summary" id="summary"></section>'
      : "") +
    (view === "alerts"
      ? '<div class="notice">' +
        icon("BellRing", 20) +
        "<div><b>" +
        plural(alerts.length, "cliente por revisar", "clientes por revisar") +
        "</b><br>" +
        plural(
          alerts.filter((c) => c.promise?.remind <= data.today).length,
          "promesa por revisar",
          "promesas por revisar",
        ) +
        ". Avisos de deuda desde el vencimiento. Frecuencia general de la deuda · " +
        periods[data.period].toLowerCase() +
        ".</div></div>"
      : "") +
    '<section class="panel"><div class="toolbar"><h2>' +
    (view === "home"
      ? "Deuda por cliente"
      : view === "clients"
        ? "Todos los clientes"
        : view === "alerts"
          ? "Seguimiento"
          : "Movimientos") +
    ' <span id="counter"></span></h2><div class="tools">' +
    '<label class="search">' +
    icon("Search", 18) +
    '<input id="search" aria-label="Buscar" type="search" value="' +
    esc(filters.search) +
    '" placeholder="' +
    (view === "history" ? "Buscar movimiento…" : "Buscar cliente…") +
    '"></label>' +
    (view !== "history"
      ? btn("filters", "Filtros", "SlidersHorizontal", "filter")
      : "") +
    btn(
      "sort",
      '<span id="sortText"></span>' + icon("ChevronDown", 15),
      "ArrowUpDown",
      "sort",
    ) +
    (view !== "history"
      ? btn("download", "", "Download", "square", "Exportar CSV", 18)
      : "") +
    "</div></div>" +
    (view !== "history" ? '<div id="riskBar"></div>' : "") +
    '<div id="chips"></div><div id="list"></div></section>';
  if (view === "home") summary();
  $("#search").oninput = (e) => {
    filters.search = e.target.value;
    page = 1;
    list();
  };
  list();
}
function summary() {
  const total = sum(pending),
    groups = labels.map((_, i) => pending.filter((d) => bucket(d.age) === i));
  const vals = groups.map((g) => (graph === "amount" ? sum(g) : g.length));
  const waves = Array.from(
    { length: 28 },
    (_, i) =>
      '<path d="M-10 ' +
      (139 + i * 3) +
      " C100 " +
      (75 + i * 5) +
      " 130 " +
      (221 - i * 2) +
      " 245 " +
      (118 + i * 2) +
      " S345 " +
      (30 + i * 5) +
      " 510 " +
      (-32 + i * 4) +
      '"/>',
  ).join("");
  $("#summary").innerHTML =
    '<article class="total"><svg class="waves" viewBox="0 0 470 180" preserveAspectRatio="none" fill="none" stroke="currentColor">' +
    waves +
    '</svg><div class="metric">' +
    icon("Wallet", 20) +
    "Total pendiente</div><strong>" +
    cash(total) +
    '</strong><div class="totalInfo">' +
    icon("Users", 17) +
    plural(active.length, "cliente") +
    "<em></em>" +
    icon("FileText", 16) +
    plural(pending.length, "documento") +
    "</div></article>" +
    '<article class="ages ' +
    (sessionStorage.cqGraph === "open" ? "expanded" : "") +
    '"><div class="ageTitle"><h2>Antigüedad de la deuda</h2>' +
    btn(
      "expand",
      "Antigüedad de la deuda" + icon("ChevronDown", 18),
      "",
      "mobile plain",
    ) +
    btn(
      "graph",
      (graph === "amount" ? "Por importe" : "Por documentos") +
        icon("ChevronDown", 14),
      "",
      "plain",
    ) +
    "</div>" +
    '<div class="bar">' +
    vals
      .map((v, i) =>
        v ? '<span class="g' + i + '" style="flex:' + v + '"></span>' : "",
      )
      .join("") +
    '</div><div class="legend">' +
    labels
      .map(
        (l, i) =>
          '<div><div><i class="g' +
          i +
          '"></i>' +
          l +
          "</div><b>" +
          (graph === "amount" ? cash(vals[i]) : vals[i]) +
          "</b></div>",
      )
      .join("") +
    "</div></article>";
}
const sortLabels = {
  name: "Cliente",
  count: "Documentos",
  age: "Antigüedad",
  amount: "Importe",
  score: "Prioridad",
  time: "Fecha",
  notice: "Próximo aviso",
};
function filtered() {
  const q = norm(filters.search.trim());
  const rows =
    view === "history" ? events : view === "clients" ? customers : active;
  return rows
    .filter((r) => {
      if (view === "history")
        return (
          r.c.search +
          " " +
          norm(r.kind + " " + (r.p?.note || ""))
        ).includes(q);
      return (
        r.search.includes(q) &&
        (!filters.risk || r.risk === filters.risk) &&
        (!filters.rank || (r.rank === filters.rank && r.count)) &&
        (!filters.age || (r.count && String(bucket(r.age)) === filters.age)) &&
        (!filters.min || r.amount >= Number(filters.min) * 100) &&
        (!filters.status ||
          (filters.status === "Con promesa"
            ? !!r.promise
            : filters.status === "Promesa vencida"
              ? r.promise?.due < data.today
              : filters.status === "Vencida"
                ? r.age > 0
                : filters.status === "Al día"
                  ? !r.count
                  : filters.status === "Por revisar"
                    ? alerts.includes(r)
                    : r.age <= 0 && r.count))
      );
    })
    .sort((a, b) => {
      if (view === "alerts" && alerts.includes(a) !== alerts.includes(b))
        return alerts.includes(a) ? -1 : 1;
      if (view === "alerts" && order === "score" && desc) {
        const byPromise =
          Number(b.promise?.remind <= data.today) -
          Number(a.promise?.remind <= data.today);
        if (byPromise) return byPromise;
      }
      let x = order === "name" && view === "history" ? a.c.name : a[order],
        y = order === "name" && view === "history" ? b.c.name : b[order];
      return (
        (desc ? -1 : 1) *
          (typeof x === "string" ? x.localeCompare(y, "es") : x - y) ||
        b.age - a.age ||
        b.amount - a.amount
      );
    });
}
const riskLevels = ["Alto", "Medio", "Bajo"];
function riskDot(risk) {
  return '<i class="riskDot ' + risk + '" aria-hidden="true"></i>';
}
function clientCell(c) {
  const initials = c.name
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0])
    .join("")
    .toUpperCase();
  return (
    '<div class="person"><span class="avatar a' +
    (c.i % 6) +
    '">' +
    esc(initials) +
    '<span role="img" aria-label="Riesgo ' +
    c.risk.toLowerCase() +
    '" title="' +
    esc(c.riskReason) +
    '">' +
    riskDot(c.risk) +
    "</span></span><div><b>" +
    esc(c.name) +
    "</b><small>" +
    (c.alias ? esc(pretty(c.original)) + " · " : "") +
    "N.º " +
    esc(c.code) +
    "</small>" +
    (c.promise && view !== "history"
      ? '<small class="promiseLine' +
        (c.promise.due < data.today ? " late" : "") +
        '">' +
        (c.promise.due < data.today
          ? "Promesa vencida"
          : c.promise.due === data.today
            ? "Promesa hoy"
            : "Promesa") +
        " · " +
        short(c.promise.due) +
        " · " +
        cash(c.promise.remaining) +
        "</small>"
      : "") +
    "</div></div>"
  );
}
const badge = (c) =>
  c.count
    ? '<span class="badge priority ' +
      c.rank +
      '" title="Prioridad de cobro"><i></i>' +
      c.rank +
      "</span>"
    : '<span class="badge Baja">Al día</span>';
const ageText = (c) =>
  !c.due
    ? "—"
    : c.age < 0
      ? "En " + plural(-c.age, "día")
      : c.age === 0
        ? "Hoy"
        : plural(c.age, "día");
function list() {
  const hist = view === "history",
    all = view === "clients",
    av = view === "alerts",
    rows = filtered();
  const cols = hist
    ? [
        ["Cliente", "name"],
        ["Movimiento"],
        ["Documento"],
        ["Fecha", "time"],
        ["Importe", "amount"],
        [""],
      ]
    : [
        ["Cliente", "name"],
        [all ? "Teléfono" : "Documentos", all ? null : "count"],
        [av ? "Próximo aviso" : "Vencimiento", av ? "notice" : "age"],
        ["Antigüedad", "age"],
        ["Pendiente", "amount"],
        ["Prioridad", "score"],
        [""],
      ];
  $("#counter").textContent = rows.length;
  if (!hist) {
    const source = all ? customers : active;
    $("#riskBar").innerHTML = source.length
      ? btn("help", "Riesgo", "Info", "plain", "Cómo se calcula el riesgo") +
        riskLevels
          .map(
            (level) =>
              '<button type="button" aria-pressed="' +
              (level === filters.risk) +
              '" data-act="risk:' +
              level +
              '">' +
              riskDot(level) +
              level +
              " <b>" +
              source.filter((c) => c.risk === level).length +
              "</b></button>",
          )
          .join("")
      : "";
  }
  $("#sortText").textContent = sortLabels[order];
  const chips = Object.entries(filters)
    .filter(([k, v]) => v && k !== "search")
    .map(([k, v]) =>
      btn(
        "clear:" + k,
        esc(
          k === "age"
            ? labels[v]
            : k === "risk"
              ? "Riesgo " + v.toLowerCase()
              : k === "min"
                ? "Desde " + v + " €"
                : v,
        ) + icon("X", 13),
        "",
        "chip",
      ),
    );
  $("#chips").innerHTML = chips.join("");
  const head = cols
    .map(
      ([l, k]) =>
        "<th>" +
        (!k
          ? l
          : btn(
              "order:" + k,
              l +
                (order === k && l !== "Vencimiento"
                  ? icon(desc ? "ArrowDown" : "ArrowUp", 14)
                  : ""),
              "",
              "plain",
            )) +
        "</th>",
    )
    .join("");
  const size = 10,
    pages = Math.ceil(rows.length / size);
  page = Math.max(1, Math.min(pages, page));
  const start = (page - 1) * size;
  const body = rows
    .slice(start, start + size)
    .map((r) => {
      const c = hist ? r.c : r;
      return (
        '<tr data-act="detail:' +
        c.i +
        '"' +
        (!hist && c.count ? ' data-collect="' + c.i + '"' : "") +
        "><td>" +
        clientCell(c) +
        "</td>" +
        (hist
          ? "<td>" +
            r.kind +
            (r.p?.note ? "<small>" + esc(r.p.note) + "</small>" : "") +
            "</td><td>" +
            esc(r.doc.ref) +
            "</td><td>" +
            short(r.date) +
            '</td><td class="money">' +
            cash(r.amount) +
            "</td><td>" +
            (r.p && !r.p.reversed
              ? btn("reverse:" + r.p.id, "", "Undo2", "plain", "Anular pago")
              : btn(
                  "detail:" + c.i,
                  "",
                  "ChevronRight",
                  "plain",
                  "Ver cliente",
                )) +
            "</td>"
          : "<td>" +
            (all
              ? esc(c.phone || "—")
              : '<span class="count">' +
                icon("FileText", 16) +
                c.count +
                "</span>") +
            "</td><td>" +
            (av
              ? alerts.includes(c)
                ? '<b class="red">' +
                  (c.promise?.remind <= data.today
                    ? "Revisar promesa"
                    : "Por revisar") +
                  "</b>"
                : short(c.notice)
              : c.due
                ? short(c.due)
                : "—") +
            "</td><td>" +
            ageText(c) +
            '</td><td class="money">' +
            cash(c.amount) +
            "</td><td>" +
            badge(c) +
            (c.count
              ? btn("collect:" + c.i, "Cobrar", "", "mobile collect")
              : "") +
            "</td><td>" +
            btn(
              "row:" + c.i,
              "",
              "Ellipsis",
              "plain dotbtn",
              "Acciones de " + c.name,
              21,
            ) +
            "</td>") +
        "</tr>"
      );
    })
    .join("");
  $("#list").innerHTML = rows.length
    ? '<div class="scroll"><table><thead><tr>' +
      head +
      "</tr></thead><tbody>" +
      body +
      "</tbody></table></div><footer><span>Mostrando " +
      (start + 1) +
      "–" +
      Math.min(start + size, rows.length) +
      " de " +
      rows.length +
      "</span><div>" +
      btn("prev", "", "ChevronLeft", "square", "Anterior") +
      "<span>" +
      page +
      " / " +
      pages +
      "</span>" +
      btn("next", "", "ChevronRight", "square", "Siguiente") +
      "</div></footer>"
    : '<div class="empty">' +
      icon("Files", 32) +
      "<b>" +
      (chips.length || filters.search
        ? "Sin resultados"
        : hist
          ? "Aún no hay movimientos"
          : av
            ? "Sin avisos pendientes"
            : "La cartera está vacía") +
      "</b>" +
      (chips.length || filters.search
        ? btn("reset", "Limpiar filtros")
        : hist || av
          ? ""
          : "Importa un PDF o registra un nuevo cobro.") +
      "</div>";
  if (rows.length) {
    $("[data-act=prev]").disabled = page === 1;
    $("[data-act=next]").disabled = page === pages;
  }
}

function pop(el, items) {
  menu.innerHTML = items
    .map(([a, l, i]) => (a ? btn(a, esc(l), i, "plain") : "<hr>"))
    .join("");
  menu.hidden = false;
  const r = el.getBoundingClientRect();
  menu.style.left =
    Math.max(
      8,
      Math.min(innerWidth - menu.offsetWidth - 8, r.right - menu.offsetWidth),
    ) + "px";
  const maxY = innerHeight - (matchMedia("(max-width:740px)").matches ? 78 : 8);
  menu.style.top =
    Math.max(
      6,
      r.bottom + menu.offsetHeight + 12 > maxY
        ? r.top - menu.offsetHeight - 6
        : r.bottom + 6,
    ) + "px";
}
function modal(title, body, ok = "", onSubmit = null, wide = false) {
  dlg.className = wide ? "wide" : "";
  dlg.innerHTML =
    '<form><div class="modalTitle"><h2>' +
    esc(title) +
    "</h2>" +
    btn("close", "", "X", "plain", "Cerrar", 21) +
    '</div><div class="modalBody">' +
    body +
    '<div role="alert" id="error" hidden></div></div>' +
    (ok
      ? '<div class="modalFoot">' +
        btn("close", "Cancelar") +
        '<button class="primary" type="submit">' +
        esc(ok) +
        "</button></div>"
      : "") +
    "</form>";
  if (!dlg.open) dlg.showModal();
  $(".modalBody").scrollTop = 0;
  dlg.querySelector("form").onsubmit = async (e) => {
    e.preventDefault();
    if (!onSubmit || busy) return;
    busy = true;
    const submit = dlg.querySelector("[type=submit]");
    submit.disabled = true;
    try {
      await onSubmit(Object.fromEntries(new FormData(e.target)));
    } catch (e) {
      fail(e);
    } finally {
      busy = false;
      submit.disabled = false;
    }
  };
}
function field(name, label, value = "", attrs = "") {
  return (
    "<label>" +
    label +
    '<input name="' +
    name +
    '" value="' +
    esc(value) +
    '" ' +
    attrs +
    "></label>"
  );
}
function select(name, label, options, value = "") {
  return (
    "<label>" +
    label +
    '<select name="' +
    name +
    '">' +
    Object.entries(options)
      .map(
        ([k, v]) =>
          '<option value="' +
          esc(k) +
          '" ' +
          (String(value) === k ? "selected" : "") +
          ">" +
          esc(v) +
          "</option>",
      )
      .join("") +
    "</select></label>"
  );
}
function cents(s) {
  let v = s.trim().replace(/\s|€/g, "");
  if (v.includes(",") && /^\d{1,3}(\.\d{3})+,\d{1,2}$/.test(v))
    v = v.replaceAll(".", "");
  if (!/^\d+([.,]\d{1,2})?$/.test(v))
    throw Error("Usa un importe como 1234,56.");
  return Math.round(Number(v.replace(",", ".")) * 100);
}
async function mutate(action, p, message, stay = false) {
  prepare(await request(action, p));
  dlg.close();
  render();
  toast(message);
  if (stay) detail(customers.find((c) => c.code === stay));
}
function newDebt(c) {
  modal(
    "Nuevo cobro",
    "<p>Registra un importe pendiente en <b>" +
      portfolio() +
      "</b>.</p>" +
      select(
        "existing",
        "Cliente",
        Object.fromEntries([
          ["", "+ Crear cliente"],
          ...customers.map((c) => ["c" + c.i, c.name + " · " + c.code]),
        ]),
        c ? "c" + c.i : "",
      ) +
      '<div id="newFields">' +
      field(
        "name",
        "Nombre fiscal",
        "",
        'required maxlength="120" placeholder="Nombre o razón social"',
      ) +
      field(
        "alias",
        "Alias del cliente (opcional)",
        "",
        'maxlength="40" placeholder="Nombre corto"',
      ) +
      '<div class="pair">' +
      field(
        "code",
        "Código de cliente",
        "",
        'maxlength="40" placeholder="Automático"',
      ) +
      field("phone", "Teléfono", "", 'maxlength="60" type="tel"') +
      "</div></div>" +
      '<div class="pair">' +
      field(
        "ref",
        "N.º de documento",
        "",
        'maxlength="50" placeholder="Automático"',
      ) +
      field(
        "amount",
        "Importe (€)",
        "",
        'inputmode="decimal" required placeholder="0,00"',
      ) +
      "</div>" +
      '<div class="pair">' +
      field("issued", "Fecha de emisión", data.today, 'type="date" required') +
      field("due", "Vencimiento", data.today, 'type="date" required') +
      "</div>",
    "Guardar cobro",
    async (p) => {
      if (p.existing) p.code = customers[Number(p.existing.slice(1))].code;
      else if (
        customers.some(
          (c) => c.code.toLowerCase() === p.code.trim().toLowerCase(),
        )
      )
        throw Error(
          "Este código ya existe. Selecciona el cliente de la lista.",
        );
      p.amount = cents(p.amount);
      await mutate("new", p, "Cobro añadido");
      navigate("home");
    },
  );
  const sel = $("[name=existing]");
  sel.onchange = () => {
    $("#newFields").hidden = !!sel.value;
    $$("#newFields input").forEach((el) => (el.disabled = !!sel.value));
  };
  sel.onchange();
}
function edit(c) {
  modal(
    "Editar cliente",
    field("name", "Nombre fiscal", c.original, 'required maxlength="120"') +
      field(
        "alias",
        "Alias del cliente (opcional)",
        c.alias || "",
        'maxlength="40" placeholder="Nombre corto"',
      ) +
      field("phone", "Teléfono", c.phone, 'maxlength="60"') +
      select(
        "period",
        "Frecuencia de avisos",
        { "": "General · " + periods[data.period], ...periods },
        c.period ?? "",
      ) +
      '<label>Notas de seguimiento<textarea name="notes" rows="4" maxlength="2000">' +
      esc(c.notes) +
      "</textarea></label>",
    "Guardar cambios",
    (p) =>
      mutate(
        "edit",
        { ...p, code: c.code, period: Number(p.period) || null },
        "Cliente actualizado",
        c.code,
      ),
  );
}
function addContact(c) {
  modal(
    "Añadir nota",
    "<p>" +
      esc(c.name) +
      " · " +
      esc(c.code) +
      "</p>" +
      select(
        "kind",
        "Tipo de seguimiento",
        Object.fromEntries(contactTypes.map((k) => [k, k])),
      ) +
      '<label>Nota<textarea name="text" rows="5" required maxlength="2000" placeholder="¿Qué habéis acordado?"></textarea></label>',
    "Guardar nota",
    (p) => mutate("contact", { ...p, code: c.code }, "Nota guardada", c.code),
  );
}
function clientNotes(c) {
  const entries = (c.contacts || []).slice().reverse();
  const item = (entry) =>
    '<div class="contact"><b>' +
    esc(entry.kind) +
    " · " +
    new Date(entry.created).toLocaleString("es-ES", {
      dateStyle: "short",
      timeStyle: "short",
    }) +
    '</b><p class="notes">' +
    esc(entry.text) +
    "</p></div>";
  return (
    '<section class="followLog"><div class="details"><h3>Seguimiento</h3>' +
    btn("contact:" + c.i, "Añadir nota", "Plus", "compact") +
    "</div>" +
    (entries.length ? item(entries[0]) : "") +
    (entries.length > 1
      ? "<details><summary>Notas anteriores (" +
        (entries.length - 1) +
        ")</summary>" +
        entries.slice(1).map(item).join("") +
        "</details>"
      : "") +
    "</section>"
  );
}
const reminderLabels = {
  0: "El mismo día",
  1: "1 día antes",
  3: "3 días antes",
  7: "7 días antes",
};
const agreementRef = (c) => ({
  code: c.code,
  index: c.agreements?.length || 0,
  previous: c.promise?.remaining || 0,
});
function promiseForm(c) {
  const current = c.promise;
  modal(
    current ? "Renegociar promesa" : "Promesa de pago",
    "<p>" +
      esc(c.name) +
      " · Pendiente <b>" +
      cash(c.amount) +
      "</b></p>" +
      (current
        ? "<p>Esta promesa sustituirá a la anterior. Ya se han registrado " +
          cash(current.amount - current.remaining) +
          ". Indica solo el importe que queda por prometer.</p>"
        : "") +
      '<div class="pair">' +
      field(
        "amount",
        "Importe prometido (€)",
        (Math.min(current?.remaining ?? c.amount, c.amount) / 100)
          .toFixed(2)
          .replace(".", ","),
        'inputmode="decimal" required',
      ) +
      field(
        "due",
        "Fecha prometida",
        current?.due > data.today ? current.due : data.today,
        'type="date" min="' + data.today + '" required',
      ) +
      "</div>" +
      select(
        "lead",
        "Primer recordatorio",
        reminderLabels,
        current?.lead ?? 1,
      ) +
      "<p>Se recordará cada día en Avisos hasta cubrir el importe o cancelar la promesa. Se cuentan los pagos del cliente registrados desde hoy, incluidos los confirmados por PDF. Consulta la app para recibir los avisos.</p>",
    current ? "Sustituir promesa" : "Guardar promesa",
    async (p) => {
      await mutate(
        "promise",
        {
          ...agreementRef(c),
          amount: cents(p.amount),
          due: p.due,
          lead: Number(p.lead),
        },
        "Promesa guardada",
        c.code,
      );
      if (
        alerts.some((r) => r.code === c.code && r.promise?.remind <= data.today)
      )
        notify(true);
    },
  );
}
function promiseSection(c) {
  const p = c.promise;
  const past = (c.agreements || [])
    .filter((r) => r !== p)
    .slice()
    .reverse();
  if (!c.count && !past.length) return "";
  return (
    '<section class="followLog"><div class="details"><h3>Promesa de pago</h3>' +
    (c.count
      ? btn(
          "promise:" + c.i,
          p ? "Renegociar" : "Añadir",
          p ? "Pencil" : "Plus",
          "compact",
        )
      : "") +
    "</div>" +
    (p
      ? '<div class="pledge"><b class="' +
        (p.due < data.today ? "red" : "") +
        '">' +
        p.status +
        " · " +
        short(p.due) +
        "</b>" +
        "<p>Faltan <b>" +
        cash(p.remaining) +
        "</b> de " +
        cash(p.amount) +
        "</p><small>" +
        (p.remind <= data.today
          ? "Recordatorio hoy"
          : "Próximo recordatorio · " + short(p.remind)) +
        "</small>" +
        '<div class="details">' +
        btn("collect:" + c.i, "Cobrar", "Banknote", "compact") +
        btn("cancelPromise:" + c.i, "Cancelar promesa", "", "compact") +
        "</div></div>"
      : "") +
    (past.length
      ? "<details><summary>Promesas anteriores (" +
        past.length +
        ")</summary>" +
        past
          .map(
            (r) =>
              '<div class="doc"><div>' +
              short(r.due) +
              " · " +
              cash(r.amount) +
              "</div><b>" +
              esc(r.status) +
              "</b></div>",
          )
          .join("") +
        "</details>"
      : "") +
    "</section>"
  );
}
function detail(c) {
  const docs = c.all
    .map(
      (r) =>
        '<div class="doc"><div><b>' +
        esc([r.series, r.ref].filter(Boolean).join(" ")) +
        (r.part !== "1" ? " / " + esc(r.part) : "") +
        "</b><small>Emisión " +
        short(r.issued) +
        " · Vto. " +
        short(r.due) +
        "</small></div><div><b>" +
        cash(r.balance) +
        "</b><small>de " +
        cash(r.amount) +
        "</small></div>" +
        (r.balance
          ? btn("pay:" + r.id, "Cobrar", "", "compact")
          : '<span class="badge Baja">Cobrado</span>') +
        "</div>",
    )
    .join("");
  const payments = events
    .filter((r) => r.c === c && r.p)
    .sort((a, b) => b.time.localeCompare(a.time));
  const reviews = alerts.includes(c);
  modal(
    c.name,
    '<div class="details">' +
      clientCell(c) +
      btn("edit:" + c.i, "Editar", "Pencil", "compact") +
      "</div><p>" +
      esc(c.phone || "Sin teléfono") +
      "</p>" +
      (c.notes ? '<p class="notes">' + esc(c.notes) + "</p>" : "") +
      '<div class="balance"><div>Pendiente <b>' +
      cash(c.amount) +
      "</b></div>" +
      badge(c) +
      "</div>" +
      '<div class="riskReason">' +
      riskDot(c.risk) +
      "<b>Riesgo " +
      c.risk.toLowerCase() +
      "</b> · " +
      c.riskReason +
      "</div>" +
      (c.count
        ? '<div class="details follow"><div>' +
          icon("Bell", 16) +
          " " +
          (reviews
            ? c.promise?.remind <= data.today
              ? "Revisar promesa"
              : "Revisión pendiente"
            : "Próximo aviso · " + short(c.notice)) +
          "<small>" +
          "Deuda · " +
          periods[c.period || data.period] +
          "</small></div>" +
          (reviews
            ? btn("review:" + c.i, "Marcar revisado", "Check", "compact")
            : "") +
          "</div>"
        : "") +
      promiseSection(c) +
      clientNotes(c) +
      '<div class="details"><h3>Documentos</h3>' +
      btn("new:" + c.i, "Nuevo cobro", "Plus", "compact") +
      "</div>" +
      docs +
      (payments.length
        ? "<h3>Pagos</h3>" +
          payments
            .map(
              (r) =>
                '<div class="doc"><div>' +
                short(r.date) +
                " · " +
                esc(r.doc.ref) +
                "<small>" +
                esc(r.p.note) +
                "</small></div><b>" +
                cash(r.amount) +
                "</b>" +
                (r.p.reversed
                  ? "Anulado"
                  : btn("reverse:" + r.p.id, "Anular", "", "compact")) +
                "</div>",
            )
            .join("")
        : ""),
    "",
    null,
    true,
  );
}
function payment(docs) {
  const owner = customers.find((c) => c.code === docs[0].code);
  function options() {
    return Object.fromEntries(
      docs.map((r) => [
        r.id,
        r.ref + " · " + short(r.due) + " · " + cash(r.balance),
      ]),
    );
  }
  modal(
    "Registrar pago",
    "<p><b>" +
      esc(owner.name) +
      "</b> · " +
      esc(owner.code) +
      (owner.promise
        ? "<br>Promesa pendiente · " + cash(owner.promise.remaining)
        : "") +
      "</p>" +
      select("doc", "Documento pendiente", options(), docs[0].id) +
      '<div class="pair">' +
      field(
        "amount",
        "Importe recibido (€)",
        "",
        'inputmode="decimal" required',
      ) +
      field(
        "paid",
        "Fecha del pago",
        data.today,
        'type="date" required max="' + data.today + '"',
      ) +
      "</div>" +
      field(
        "note",
        "Nota (opcional)",
        "",
        'maxlength="500" placeholder="Método de pago o referencia"',
      ) +
      "<p>Para un pago parcial, introduce solo la cantidad recibida.</p>",
    "Registrar pago",
    (p) =>
      mutate(
        "pay",
        { ...p, amount: cents(p.amount) },
        "Pago registrado",
        docs[0].code,
      ),
  );
  const sel = $("[name=doc]");
  sel.onchange = () => {
    $("[name=amount]").value = (
      Math.min(
        docs.find((r) => r.id == sel.value).balance,
        owner.promise?.remaining ?? Infinity,
      ) / 100
    )
      .toFixed(2)
      .replace(".", ",");
  };
  sel.onchange();
}
function choosePDF() {
  modal(
    "Importar PDF",
    "<p>Selecciona un listado <b>CARTERA COBROS</b> con texto. Se revisarán los subtotales y el total antes de guardar en <b>" +
      portfolio() +
      "</b>.</p>" +
      '<label class="drop">' +
      icon("FileUp", 34) +
      '<b>Seleccionar PDF</b><span>o arrástralo aquí · hasta 20 MB</span><input type="file" id="pdf" accept=".pdf,application/pdf"></label>',
  );
  const area = $(".drop");
  $("#pdf").onchange = (e) => preview(e.target.files[0]);
  area.ondragover = (e) => {
    e.preventDefault();
    area.classList.add("over");
  };
  area.ondragleave = () => area.classList.remove("over");
  area.ondrop = (e) => {
    e.preventDefault();
    preview(e.dataTransfer.files[0]);
  };
}
function paymentReview(proposals, clients, previousDate) {
  if (!proposals.length) return "";
  const reduced = proposals.filter((p) => p.target);
  const missing = proposals.filter((p) => !p.target);
  const today = isoDay();
  function card(p) {
    const c = clients.get(p.code);
    const ref =
      [p.series, p.ref].join(" ").trim() +
      (p.part !== "1" ? " / " + p.part : "");
    const reason = p.target
      ? "Saldo reducido"
      : p.absentBefore
        ? "Sigue ausente"
        : "No aparece";
    return `<article class="paymentCard">
      <div class="paymentHead"><b>${esc(c?.name || p.code)}</b><span>${reason}</span></div>
      <small>${esc(p.code)} · ${esc(ref)} · Vto. ${short(p.due)}</small>
      <dl>
        ${p.previous && !p.absentBefore ? "<div><dt>PDF anterior</dt><dd>" + cash(p.previous) + "</dd></div>" : ""}
        <div><dt>Saldo local</dt><dd>${cash(p.balance)}</dd></div>
        <div><dt>Nuevo PDF</dt><dd>${p.target ? cash(p.target) : "Ausente"}</dd></div>
      </dl>
      <label class="check"><input type="checkbox" name="confirm${p.doc}" data-payment="${p.doc}" ${p.target ? "" : "disabled"}>
        Registrar pago de ${cash(p.amount)}</label>
      <div class="pair" hidden>
        ${field("date" + p.doc, "Fecha del pago", today, 'type="date" required disabled max="' + today + '"')}
        ${field("memo" + p.doc, "Nota (opcional)", "", 'disabled maxlength="500" placeholder="Método o referencia"')}
      </div>
    </article>`;
  }
  return (
    '<section class="reconcile"><h3>Posibles pagos (' +
    proposals.length +
    ")</h3><p>" +
    (previousDate
      ? "Última importación · " + short(previousDate) + ". "
      : "Comparación con los documentos PDF guardados. ") +
    "Marca solo los pagos que hayas verificado. Los demás saldos se conservarán.</p>" +
    reduced.map(card).join("") +
    (missing.length
      ? `<div class="missingNotice"><b>Documentos ausentes (${missing.length})</b>
      <p>Un listado filtrado puede ocultar facturas pendientes. Comprueba el cobro antes de marcarlo.</p>
      <label class="check"><input type="checkbox" name="complete">Confirmo que es un listado completo y actualizado</label>
      </div>` + missing.map(card).join("")
      : "") +
    "</section>"
  );
}
function bindPaymentReview(proposals, defaultText, hasNew) {
  if (!proposals.length) return;
  const form = dlg.querySelector("form");
  const submit = form.querySelector("[type=submit]");
  const controls = proposals.map((p) => ({
    p,
    input: form.elements["confirm" + p.doc],
  }));
  function update() {
    let total = 0,
      count = 0;
    for (const { p, input } of controls) {
      if (!p.target) input.disabled = !form.elements.complete.checked;
      if (input.disabled) input.checked = false;
      const fields = input.closest("article").querySelector(".pair");
      fields.hidden = !input.checked;
      for (const field of fields.querySelectorAll("input"))
        field.disabled = !input.checked;
      if (input.checked) {
        count++;
        total += p.amount;
      }
    }
    submit.textContent = count
      ? (hasNew ? "Importar y confirmar " : "Confirmar ") +
        plural(count, "pago") +
        " · " +
        cash(total)
      : defaultText;
  }
  form.querySelector(".reconcile").onchange = update;
  update();
}
async function preview(file) {
  if (!file) return;
  if (file.size > 20 * 1024 * 1024)
    return fail(Error("El archivo supera el límite de 20 MB."));
  const drop = $(".drop");
  drop.innerHTML = "Leyendo documento…";
  try {
    const {
      rows,
      proposals,
      revision,
      mode: selected,
      previousDate,
    } = await request("preview", file);
    if (!dlg.open || !drop.isConnected) return;
    const added = rows.filter((r) => r.status === "Nuevo");
    const clientsByCode = new Map(customers.map((c) => [c.code, c]));
    const aliasClients = [...new Map(rows.map((r) => [r.code, r])).values()]
      .filter(
        (r) =>
          !clientsByCode.has(r.code) ||
          clientsByCode.get(r.code).original.toUpperCase() ===
            r.name.toUpperCase(),
      )
      .map((r) => ({
        code: r.code,
        name: r.name,
        alias: clientsByCode.get(r.code)?.alias || "",
      }));
    const aliasFields = aliasClients.length
      ? '<details class="aliasList"><summary>' +
        icon("Pencil", 16) +
        "Alias por cliente (opcional)" +
        icon("ChevronDown", 16) +
        "</summary>" +
        "<p>Un alias para todos los documentos del cliente. El nombre fiscal se conserva.</p>" +
        aliasClients
          .map((c, i) =>
            field(
              "alias" + i,
              esc(pretty(c.name)) + " · " + esc(c.code),
              c.alias,
              'maxlength="40" placeholder="Nombre corto"',
            ),
          )
          .join("") +
        "</details>"
      : "";
    const submitLabel = added.length
      ? "Importar " + plural(added.length, "documento")
      : proposals.length
        ? "Guardar sin pagos"
        : "Guardar revisión";
    const conflicts = rows.filter(
      (r) => !["Nuevo", "Existente", "Posible pago"].includes(r.status),
    ).length;
    modal(
      "Revisar importación",
      '<p class="notes">' +
        esc(file.name) +
        " · " +
        portfolio() +
        '</p><div class="balance"><div>' +
        plural(rows.length, "documento") +
        " · " +
        plural(new Set(rows.map((r) => r.code)).size, "cliente") +
        "<b>" +
        cash(sum(rows, "amount")) +
        "</b></div></div>" +
        "<p><b>" +
        plural(added.length, "documento nuevo", "documentos nuevos") +
        " · " +
        cash(sum(added, "amount")) +
        "</b>. " +
        (conflicts
          ? plural(conflicts, "documento") +
            " con diferencias de nombre, fecha o saldo sin actualizar. "
          : "") +
        "Los pagos ya registrados se conservan.</p>" +
        paymentReview(proposals, clientsByCode, previousDate) +
        aliasFields +
        '<details class="pdfRows" ' +
        (proposals.length ? "" : "open") +
        "><summary>Documentos del PDF (" +
        rows.length +
        ')</summary><div class="scroll"><table class="preview"><thead><tr><th>Cliente / Doc.</th><th>Vencimiento</th><th>Importe</th><th>Estado</th></tr></thead><tbody>' +
        rows
          .map(
            (r) =>
              "<tr><td>" +
              esc(pretty(r.name)) +
              "<small>" +
              esc(
                r.code +
                  " · " +
                  r.series +
                  " " +
                  r.ref +
                  (r.part !== "1" ? " / " + r.part : ""),
              ) +
              "</small></td><td>" +
              short(r.due) +
              "</td><td>" +
              cash(r.amount) +
              "</td><td>" +
              r.status +
              "</td></tr>",
          )
          .join("") +
        "</tbody></table></div></details>",
      submitLabel,
      async (values) => {
        const changes = aliasClients
          .map((c, i) => ({ ...c, value: cleanAlias(values["alias" + i]) }))
          .filter((c) => c.alias !== c.value);
        const payments = proposals
          .filter((p) => values["confirm" + p.doc] === "on")
          .map((p) => ({
            doc: p.doc,
            amount: p.amount,
            target: p.target,
            paid: values["date" + p.doc],
            note: values["memo" + p.doc],
          }));
        const res = await request("import", file, {
          revision,
          mode: selected,
          aliases: changes,
          complete: values.complete === "on",
          payments,
        });
        dlg.close();
        await refresh();
        navigate("home");
        toast(
          [
            added.length &&
              plural(added.length, "documento nuevo", "documentos nuevos"),
            res.paymentCount &&
              plural(res.paymentCount, "pago registrado", "pagos registrados") +
                " · " +
                cash(sum(payments, "amount")),
            changes.length && "Alias actualizados",
          ]
            .filter(Boolean)
            .join(" · ") || "Revisión guardada sin registrar pagos",
        );
      },
      true,
    );
    bindPaymentReview(proposals, submitLabel, added.length > 0);
  } catch (e) {
    if (dlg.open && drop.isConnected) {
      choosePDF();
      fail(e);
    }
  }
}
function filterModal() {
  const choices = (arr) =>
    Object.fromEntries(["", ...arr].map((v) => [v, v || "Todos"]));
  modal(
    "Filtros",
    select("risk", "Riesgo", choices(riskLevels), filters.risk) +
      select(
        "rank",
        "Prioridad",
        choices(["Alta", "Media", "Baja"]),
        filters.rank,
      ) +
      select(
        "status",
        "Estado",
        choices([
          "Vencida",
          "Sin vencer",
          "Por revisar",
          "Con promesa",
          "Promesa vencida",
          ...(view === "clients" ? ["Al día"] : []),
        ]),
        filters.status,
      ) +
      select(
        "age",
        "Antigüedad del documento más antiguo",
        { "": "Todas", ...labels },
        filters.age,
      ) +
      field(
        "min",
        "Saldo mínimo (€)",
        filters.min,
        'type="number" step="0.01" min="0"',
      ) +
      btn("reset", "Limpiar filtros", "RotateCcw", "plain"),
    "Aplicar filtros",
    (p) => {
      Object.assign(filters, p);
      page = 1;
      dlg.close();
      list();
    },
  );
}
function noticeSetup() {
  modal(
    "Configurar avisos",
    select("period", "Repetir tras cada revisión", periods, data.period) +
      "<p>Se avisa de cada cliente con saldo vencido o que vence hoy. En su ficha puedes cambiar la frecuencia individual.</p>" +
      "<p>Las promesas tienen su propio aviso diario desde la fecha de recordatorio. Se comprueban al iniciar y cada minuto con la app abierta y desbloqueada. Las notificaciones requieren permiso del navegador.</p>" +
      '<label class="check"><input type="checkbox" name="desktop" ' +
      (localStorage["desktop" + mode] === "on" ? "checked" : "") +
      ">Mostrar notificaciones en este dispositivo</label>",
    "Guardar",
    async (p) => {
      if (
        p.desktop &&
        (!("Notification" in window) ||
          (await Notification.requestPermission()) !== "granted")
      )
        throw Error(
          "Activa las notificaciones en el navegador o desmarca la opción.",
        );
      localStorage["desktop" + mode] = p.desktop ? "on" : "off";
      await mutate("period", { period: Number(p.period) }, "Avisos guardados");
      if (p.desktop) notify(true);
    },
  );
}
async function notify(force = false) {
  const key = "noticeDate-" + mode,
    stamp = data.today;
  if (!alerts.length || (!force && localStorage[key] === stamp)) return;
  localStorage[key] = stamp;
  const duePromises = alerts.filter(
    (c) => c.promise?.remind <= data.today,
  ).length;
  const msg =
    portfolio() +
    " · " +
    plural(alerts.length, "cliente por revisar", "clientes por revisar") +
    " · " +
    (duePromises
      ? plural(duePromises, "promesa pendiente", "promesas pendientes")
      : cash(sum(alerts, "amount")));
  if (
    localStorage["desktop" + mode] === "on" &&
    "Notification" in window &&
    Notification.permission === "granted"
  ) {
    const options = {
      body: duePromises
        ? "Revisa las promesas de pago pendientes."
        : "Hay avisos pendientes de revisión.",
      tag: mode,
    };
    try {
      const n = new Notification("CobrosQuin", options);
      n.onclick = () => {
        window.focus();
        if (!dlg.open) navigate("alerts");
      };
      return;
    } catch {
      try {
        const registration = await navigator.serviceWorker?.getRegistration();
        if (registration?.active && sessionKey) {
          await registration.showNotification("CobrosQuin", options);
          return;
        }
      } catch {}
    }
  }
  if (sessionKey && view !== "alerts" && !dlg.open) toast(msg, "alerts");
}
navigator.serviceWorker?.addEventListener("message", (e) => {
  if (e.data === "openAlerts" && sessionKey && !dlg.open && !busy)
    navigate("alerts");
});
function download() {
  const history = view === "history";
  const rows = filtered().map((r) =>
    history
      ? [
          r.c.code,
          r.c.original,
          r.c.alias || "",
          r.kind,
          r.doc.ref,
          short(r.date),
          cash(r.amount),
          r.p?.note || "",
        ]
      : [
          r.code,
          r.original,
          r.alias || "",
          r.phone,
          r.count,
          r.due ? short(r.due) : "",
          ageText(r),
          cash(r.amount),
          r.count ? r.rank : "Al día",
        ],
  );
  rows.unshift(
    history
      ? [
          "Código",
          "Cliente",
          "Alias",
          "Movimiento",
          "Documento",
          "Fecha",
          "Importe",
          "Nota",
        ]
      : [
          "Código",
          "Cliente",
          "Alias",
          "Teléfono",
          "Documentos",
          "Vencimiento",
          "Antigüedad",
          "Pendiente",
          "Prioridad",
        ],
  );
  const csv = rows
    .map((row) =>
      row
        .map(
          (v) =>
            '"' +
            String(v)
              .replace(/^[\s]*[=+@-]/, "'$&")
              .replaceAll('"', '""') +
            '"',
        )
        .join(";"),
    )
    .join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }),
  );
  a.download = "CobrosQuin-" + mode + "-" + view + "-" + data.today + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}

async function resizeLogo(file) {
  requireValid(
    file.size <= 5 * 1024 * 1024 &&
      ["image/jpeg", "image/png", "image/webp"].includes(file.type),
    "Selecciona un PNG, JPG o WebP de hasta 5 MB.",
  );
  const image = new Image();
  image.src = "data:" + file.type + ";base64," + to64(await file.arrayBuffer());
  try {
    await image.decode();
  } catch {
    throw Error("No se pudo leer el logotipo.");
  }
  const scale = Math.min(
    1,
    240 / image.naturalWidth,
    240 / image.naturalHeight,
  );
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}
function companySettings() {
  const saved = data.company || { name: "", logo: "" };
  let logo = saved.logo;
  modal(
    "Empresa y apariencia",
    field(
      "companyName",
      "Nombre de la empresa",
      saved.name,
      'maxlength="60" placeholder="CobrosQuin"',
    ) +
      '<div class="logoEditor"><img id="logoPreview" src="' +
      esc(logo || "./logo.svg") +
      '" alt="Vista previa del logotipo">' +
      '<label>Logotipo<input type="file" id="companyFile" accept="image/png,image/jpeg,image/webp"><small>PNG, JPG o WebP · Hasta 5 MB</small></label></div>' +
      '<button type="button" class="compact" id="clearLogo">Quitar logotipo</button>' +
      "<p>La empresa se muestra al desbloquear esta cartera. El nombre y el logotipo se guardan en la copia cifrada.</p>" +
      select(
        "theme",
        "Apariencia en este dispositivo",
        {
          auto: "Usar tema del dispositivo",
          light: "Modo claro",
          dark: "Modo oscuro",
        },
        localStorage.cqTheme || "auto",
      ),
    "Guardar cambios",
    async (p) => {
      const theme = p.theme;
      await mutate(
        "company",
        { name: p.companyName, logo },
        "Apariencia actualizada",
      );
      localStorage.cqTheme = theme;
      applyTheme();
    },
  );
  const input = $("#companyFile"),
    image = $("#logoPreview"),
    remove = $("#clearLogo"),
    submit = dlg.querySelector("[type=submit]");
  remove.hidden = !logo;
  remove.onclick = () => {
    input.value = "";
    logo = "";
    image.src = "./logo.svg";
    remove.hidden = true;
    $("#error").hidden = true;
  };
  input.onchange = async () => {
    if (!input.files.length) return;
    submit.disabled = input.disabled = remove.disabled = true;
    $("#error").hidden = true;
    try {
      logo = await resizeLogo(input.files[0]);
      image.src = logo;
      remove.hidden = false;
    } catch (error) {
      input.value = "";
      if (input.isConnected) fail(error);
    } finally {
      submit.disabled = input.disabled = remove.disabled = false;
    }
  };
}
async function action(el) {
  const [a, k] = el.dataset.act.split(":"),
    c = customers[Number(k)];
  if (a in titles) {
    $("#toast").hidden = true;
    navigate(a);
    return;
  }
  switch (a) {
    case "startEmpty":
      location.replace("./?inicio=limpio");
      break;
    case "lock":
      lockApp();
      break;
    case "install":
      explainInstallation();
      break;
    case "promptInstall":
      await promptInstall();
      break;
    case "company":
      companySettings();
      break;
    case "profile":
      pop(el, [
        ["company", "Empresa y apariencia", "Building2"],
        ...(!isAppWindow()
          ? [["install", "Instalar app", "Download"], []]
          : []),
        ...(data.hasPrevious
          ? [
              [
                "switch",
                mode === "previous"
                  ? "Ir a Mi cartera"
                  : "Ir a cartera anterior",
                "Database",
              ],
            ]
          : []),
        ["period", "Configurar avisos", "Settings"],
        ["help", "Riesgo y prioridad", "Info"],
        [],
        ["backup", "Guardar copia", "Download"],
        ["restore", "Restaurar copia", "Upload"],
        ...(data.canStartEmpty
          ? [["startEmpty", "Empezar de cero", "RotateCcw"]]
          : []),
        [],
        ["lock", "Bloquear sesión", "LockKeyhole"],
      ]);
      break;
    case "switch": {
      const prev = mode;
      mode = mode === "previous" ? "real" : "previous";
      try {
        const d = await request("state");
        localStorage.cqMode = mode;
        prepare(d);
        navigate("home");
        toast(portfolio() + " activa");
      } catch (e) {
        mode = prev;
        throw e;
      }
      break;
    }
    case "backup": {
      const b = await request("backup"),
        a = document.createElement("a");
      a.href = URL.createObjectURL(
        new Blob([JSON.stringify(b)], { type: "application/json" }),
      );
      a.download = "CobrosQuin-" + mode + "-" + isoDay() + ".json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      toast("Copia de " + portfolio() + " cifrada con tu contraseña actual.");
      break;
    }
    case "restore": {
      modal(
        "Restaurar copia",
        "<p>Selecciona una copia JSON de CobrosQuin. Se sustituirán todos los datos de <b>" +
          portfolio() +
          '</b> en este navegador. Guarda una copia antes de continuar.</p><input type="file" id="backup" accept=".json" required><label>Contraseña de la copia<input type="password" id="backupPass" autocomplete="off" placeholder="Si es de otro dispositivo"></label><label class="check"><input type="checkbox" required>Confirmo que quiero reemplazar esta cartera.</label>',
        "Restaurar",
        async () => {
          const b = await unpackBackup(
            JSON.parse(await $("#backup").files[0].text()),
            $("#backupPass").value,
          );
          await mutate("restore", b, "Copia restaurada");
          navigate("home");
        },
      );
      break;
    }
    case "help":
      modal(
        "Riesgo y prioridad",
        "<p>" +
          riskDot("Alto") +
          " <b>Alto</b> · Promesa vencida sin cumplir o 90 días o más de retraso.</p><p>" +
          riskDot("Medio") +
          " <b>Medio</b> · De 1 a 89 días de retraso.</p><p>" +
          riskDot("Bajo") +
          " <b>Bajo</b> · Sin retrasos. El semáforo resume la situación de cobro actual.</p>" +
          "<h3>Prioridad de cobro</h3><p>Se combinan los días de retraso del documento más antiguo (hasta 60 puntos a los 365 días) y el saldo pendiente del cliente (hasta 40 puntos a los 1.000 €). Antes del vencimiento la prioridad es baja.</p><p>Alta desde 60 puntos, media desde 25 y baja por debajo de 25.</p><p>En el móvil, desliza el cliente hacia la izquierda para abrir el formulario de pago.</p>",
      );
      break;
    case "expand":
      sessionStorage.cqGraph =
        sessionStorage.cqGraph === "open" ? "closed" : "open";
      summary();
      break;
    case "graph":
      pop(el, [
        ["unit:amount", "Por importe", "Coins"],
        ["unit:count", "Por documentos", "Files"],
      ]);
      break;
    case "unit":
      graph = k;
      summary();
      break;
    case "dismiss":
      $("#toast").hidden = true;
      break;
    case "row":
      pop(el, [
        ["detail:" + k, "Ver detalle", "FileText"],
        ...(c.count ? [["collect:" + k, "Registrar pago", "Banknote"]] : []),
        ...(c.count
          ? [
              [
                "promise:" + k,
                c.promise ? "Renegociar promesa" : "Promesa de pago",
                "CalendarClock",
              ],
            ]
          : []),
        ["new:" + k, "Nuevo cobro", "Plus"],
        ["contact:" + k, "Añadir nota", "Pencil"],
        ["edit:" + k, "Editar cliente", "Pencil"],
        ...(alerts.includes(c)
          ? [["review:" + k, "Marcar revisado", "Check"]]
          : []),
      ]);
      break;
    case "detail":
      detail(c);
      break;
    case "promise":
      promiseForm(c);
      break;
    case "cancelPromise":
      modal(
        "Cancelar promesa",
        "<p>Se cancelará el recordatorio de " +
          cash(c.promise.remaining) +
          " de " +
          esc(c.name) +
          ". El saldo y los pagos se conservan.</p>",
        "Cancelar promesa",
        () =>
          mutate("cancelPromise", agreementRef(c), "Promesa cancelada", c.code),
      );
      break;
    case "contact":
      addContact(c);
      break;
    case "edit":
      edit(c);
      break;
    case "new":
      newDebt(c);
      break;
    case "pay":
      payment(pending.filter((d) => d.id == k));
      break;
    case "collect":
      payment(c.docs);
      break;
    case "reverse":
      modal(
        "Anular pago",
        "<p>El importe volverá al saldo pendiente del documento. La anulación quedará en el historial.</p>",
        "Anular pago",
        () => mutate("reverse", { id: k }, "Pago anulado"),
      );
      break;
    case "review":
      await mutate("review", { codes: [c.code] }, "Revisión registrada");
      break;
    case "allReviewed":
      modal(
        "Revisar todos los avisos",
        "<p>Se registrará hoy la revisión de los " +
          alerts.length +
          " clientes pendientes, incluidos los que no estén visibles.</p>",
        "Confirmar",
        () =>
          mutate(
            "review",
            { codes: alerts.map((c) => c.code) },
            "Avisos revisados",
          ),
      );
      break;
    case "period":
      noticeSetup();
      break;
    case "pdf":
      choosePDF();
      break;
    case "download":
      modal(
        "Exportar CSV",
        "<p>El CSV contiene datos de clientes y no está cifrado. Guárdalo en un lugar privado. Para un archivo protegido, elige «Guardar copia» en el menú.</p>",
        "Exportar CSV",
        () => {
          download();
          dlg.close();
        },
      );
      break;
    case "filters":
      filterModal();
      break;
    case "risk":
      filters.risk = filters.risk === k ? "" : k;
      page = 1;
      list();
      break;
    case "clear":
      filters[k] = "";
      page = 1;
      list();
      break;
    case "reset":
      dlg.close();
      reset();
      render();
      break;
    case "sort":
      pop(el, [
        ...(view === "history"
          ? ["time", "amount", "name"]
          : [
              "score",
              "amount",
              "age",
              "name",
              "count",
              ...(view === "alerts" ? ["notice"] : []),
            ]
        ).map((key) => [
          "order:" + key,
          sortLabels[key],
          key === order ? (desc ? "ArrowDown" : "ArrowUp") : "ArrowUpDown",
        ]),
        [],
        ["help", "Cómo se prioriza", "Info"],
      ]);
      break;
    case "order":
      desc = order === k ? !desc : k !== "name" && k !== "notice";
      order = k;
      page = 1;
      list();
      break;
    case "prev":
    case "next":
      page += a === "next" ? 1 : -1;
      list();
      $(".panel").scrollIntoView({ block: "start" });
      break;
    case "close":
      dlg.close();
      break;
  }
}
// A horizontal gesture only opens the same editable form as the Cobrar button.
let swipe,
  ignoreTap = null;
function finishSwipe(e) {
  if (!swipe || e.pointerId !== swipe.id) return;
  if (e.type === "lostpointercapture" && e.target !== swipe.row) return;
  const { row, dragging, x, y } = swipe;
  swipe = null;
  row.classList.remove("dragging", "ready");
  row.style.removeProperty("--drag");
  if (!dragging || !row.isConnected) return;
  ignoreTap = { row, until: performance.now() + 500 };
  if (
    e.type === "pointerup" &&
    x - e.clientX >= 70 &&
    x - e.clientX > Math.abs(y - e.clientY) * 1.5 &&
    !dlg.open &&
    !busy &&
    sessionKey
  ) {
    menu.hidden = true;
    payment(customers[Number(row.dataset.collect)].docs);
  }
}
main.addEventListener("pointerdown", (e) => {
  if (
    !e.isPrimary ||
    e.pointerType === "mouse" ||
    !matchMedia("(max-width:740px)").matches ||
    e.target.closest("button,input,select") ||
    busy ||
    dlg.open
  )
    return;
  const row = e.target.closest("[data-collect]");
  if (row)
    swipe = {
      row,
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      dragging: false,
    };
});
main.addEventListener("pointermove", (e) => {
  if (!swipe || e.pointerId !== swipe.id) return;
  const dx = swipe.x - e.clientX,
    dy = Math.abs(swipe.y - e.clientY),
    row = swipe.row;
  if (!swipe.dragging) {
    if (Math.max(Math.abs(dx), dy) < 10) return;
    if (dx < dy * 1.5) {
      swipe = null;
      return;
    }
    swipe.dragging = true;
    row.setPointerCapture(e.pointerId);
    row.classList.add("dragging");
  }
  row.classList.toggle("ready", dx >= 70 && dx > dy * 1.5);
  row.style.setProperty("--drag", -Math.min(96, Math.max(0, dx)) + "px");
});
for (const type of ["pointerup", "pointercancel", "lostpointercapture"])
  main.addEventListener(type, finishSwipe);
document.addEventListener("click", (e) => {
  if (
    ignoreTap &&
    performance.now() < ignoreTap.until &&
    ignoreTap.row.contains(e.target)
  )
    return;
  const el = e.target.closest("[data-act]");
  menu.hidden = true;
  if (el && !busy) action(el).catch(fail);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") menu.hidden = true;
});
window.addEventListener("resize", () => (menu.hidden = true));
window.addEventListener("scroll", () => {
  if (innerWidth > 740) menu.hidden = true;
});
dlg.oncancel = (e) => {
  if (busy) e.preventDefault();
};
const poll = setInterval(async () => {
  if (
    !sessionKey ||
    swipe ||
    dlg.open ||
    !menu.hidden ||
    busy ||
    document.activeElement?.id === "search"
  )
    return;
  try {
    await refresh();
    notify();
  } catch (e) {
    fail(e);
  }
}, 60000);
