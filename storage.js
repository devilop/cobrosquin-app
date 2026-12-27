"use strict";
// All ledger state is in this origin's IndexedDB. Never save the input PDF.
function isoDay(d = new Date()) {
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
function shift(day, n) {
  const d = new Date(day + "T12:00:00");
  d.setDate(d.getDate() + n);
  return isoDay(d);
}
function requireValid(value, msg = "Revisa los datos introducidos.") {
  if (!value) throw Error(msg);
}
function validDate(v) {
  return (
    typeof v === "string" &&
    /^(19|20|21)\d\d-\d\d-\d\d$/.test(v) &&
    shift(v, 0) === v
  );
}
const isAmount = (n) => Number.isSafeInteger(n) && n > 0 && n <= 1e12;
const isID = (n) => Number.isSafeInteger(n) && n > 0;
const isPeriod = (n) => [1, 3, 7, 14, 30].includes(n);
function cleanAlias(value = "") {
  requireValid(
    typeof value === "string" && value.length <= 40,
    "Usa un alias de hasta 40 caracteres.",
  );
  return value.trim().replace(/\s+/gu, " ");
}
const emptyBook = () => ({
  version: 1,
  period: 7,
  clients: [],
  docs: [],
  payments: [],
});
function checkBook(book) {
  const { version, period, clients, docs, payments } = book;
  const err = "Copia de seguridad incompatible o incompleta.";
  requireValid(
    version === 1 &&
      isPeriod(period) &&
      [clients, docs, payments].every(Array.isArray),
    err,
  );
  const ids = new Map(),
    codes = new Set(),
    paid = new Set();
  const strings = (o, ...keys) =>
    keys.every((k) => typeof o[k] === "string" && o[k].length < 5000);
  for (const c of clients) {
    if (c.alias !== undefined) c.alias = cleanAlias(c.alias);
    requireValid(
      strings(c, "code", "name", "phone", "notes") &&
        c.name.trim() &&
        c.code &&
        (!c.reviewed || validDate(c.reviewed)) &&
        (!c.period || isPeriod(c.period)) &&
        !codes.has(c.code),
      err,
    );
    codes.add(c.code);
  }
  for (const r of docs) {
    requireValid(
      isID(r.id) &&
        !ids.has(r.id) &&
        codes.has(r.code) &&
        strings(r, "ref", "series", "part", "source", "created") &&
        validDate(r.created.slice(0, 10)) &&
        isAmount(r.amount) &&
        validDate(r.due) &&
        validDate(r.issued),
      err,
    );
    ids.set(r.id, r.amount);
  }
  for (const p of payments) {
    requireValid(
      isID(p.id) &&
        !paid.has(p.id) &&
        ids.has(p.doc) &&
        strings(p, "note", "created") &&
        validDate(p.created.slice(0, 10)) &&
        isAmount(p.amount) &&
        validDate(p.paid) &&
        (!p.reversed ||
          (typeof p.reversed === "string" &&
            validDate(p.reversed.slice(0, 10)))),
      err,
    );
    paid.add(p.id);
    if (!p.reversed) ids.set(p.doc, ids.get(p.doc) - p.amount);
    requireValid(ids.get(p.doc) >= 0, err);
  }
  return book;
}
function stateOf(book) {
  const d = structuredClone(book),
    totals = new Map();
  d.today = isoDay();
  for (const p of d.payments)
    if (!p.reversed) totals.set(p.doc, (totals.get(p.doc) || 0) + p.amount);
  for (const r of d.docs) r.balance = r.amount - (totals.get(r.id) || 0);
  d.docs.sort((a, b) => a.due.localeCompare(b.due) || a.id - b.id);
  d.clients.sort((a, b) => a.name.localeCompare(b.name, "es"));
  for (const c of d.clients)
    c.next = c.reviewed ? shift(c.reviewed, c.period || d.period) : d.today;
  return d;
}
// Only generated documents from older versions carry the "Ejemplo" source.
// Never identify an example by the client name, code or invoice number.
function withoutExamples(book) {
  const b = checkBook(book);
  const samples = b.docs.filter((doc) => doc.source === "Ejemplo");
  if (!samples.length) return b;
  const removed = new Set(samples.map((doc) => doc.id));
  const sampleClients = new Set(samples.map((doc) => doc.code));
  const docs = b.docs.filter((doc) => !removed.has(doc.id));
  const keep = new Set(docs.map((doc) => doc.code));
  return checkBook({
    ...b,
    docs,
    payments: b.payments.filter((payment) => !removed.has(payment.doc)),
    clients: b.clients.filter(
      (c) => !sampleClients.has(c.code) || keep.has(c.code),
    ),
  });
}
function appendDoc(b, r, source) {
  let c = b.clients.find((v) => v.code === r.code);
  if (!c) {
    c = {
      code: r.code,
      name: r.name.trim(),
      alias: cleanAlias(r.alias),
      phone: r.phone.trim(),
      notes: "",
      period: null,
    };
    b.clients.push(c);
  }
  c.reviewed = null;
  const { code, ref, series, part, issued, due, amount } = r;
  b.docs.push({
    id: (b.docs.at(-1)?.id || 0) + 1,
    created: new Date().toISOString(),
    code,
    ref,
    series,
    part,
    issued,
    due,
    amount,
    source,
  });
}
function importDocs(b, rows, aliasChanges = []) {
  const old = stateOf(b);
  const key = (r) =>
    JSON.stringify([r.code, r.ref.toUpperCase(), r.series, r.part]);
  const byKey = new Map(old.docs.map((r) => [key(r), r])),
    names = new Map(old.clients.map((c) => [c.code, c.name]));
  const results = rows.map((r) => {
    const same =
      byKey.get(key(r)) || byKey.get(key({ ...r, series: "", part: "1" }));
    let status = "Nuevo";
    if (same)
      status =
        same.balance === r.amount &&
        same.due === r.due &&
        same.issued === r.issued
          ? "Existente"
          : "Saldo o fecha diferente";
    else if (
      names.has(r.code) &&
      names.get(r.code).toUpperCase() !== r.name.toUpperCase()
    )
      status = "Nombre diferente";
    else {
      appendDoc(b, r, "PDF");
      names.set(r.code, r.name);
      byKey.set(key(r), r);
    }
    return { ...r, status };
  });
  const clients = new Map(b.clients.map((c) => [c.code, c]));
  for (const entry of aliasChanges) {
    const client = clients.get(entry.code);
    requireValid(
      client &&
        client.name.toUpperCase() === entry.name.toUpperCase() &&
        (client.alias || "") === entry.alias,
      "El cliente ha cambiado. Vuelve a revisar la importación.",
    );
    client.alias = cleanAlias(entry.value);
  }
  return results;
}
function applyAction(b, action, p) {
  const client = b.clients.find((c) => c.code === p.code),
    now = new Date().toISOString();
  switch (action) {
    case "new": {
      const auto = () => "M-" + crypto.randomUUID().slice(0, 8).toUpperCase();
      const code = p.code?.trim() || auto(),
        ref = p.ref.trim() || auto();
      requireValid(
        !b.docs.some(
          (d) => d.code === code && d.ref.toUpperCase() === ref.toUpperCase(),
        ),
        "Ya existe esa referencia para este cliente.",
      );
      requireValid(
        !p.name ||
          !b.clients.some((c) => c.code.toLowerCase() === code.toLowerCase()),
        "El código de cliente ya existe.",
      );
      appendDoc(b, { ...p, code, ref, series: "", part: "1" }, "Manual");
      break;
    }
    case "pay": {
      const doc = Number(p.doc);
      requireValid(
        isAmount(p.amount) &&
          p.amount <= stateOf(b).docs.find((d) => d.id === doc)?.balance,
        "El pago supera el saldo pendiente.",
      );
      requireValid(p.paid <= isoDay(), "El pago no puede tener fecha futura.");
      b.payments.push({
        id: (b.payments.at(-1)?.id || 0) + 1,
        created: now,
        doc,
        amount: p.amount,
        paid: p.paid,
        note: p.note.trim(),
      });
      break;
    }
    case "reverse": {
      const pay = b.payments.find((r) => r.id == p.id);
      requireValid(pay && !pay.reversed, "El pago ya está anulado.");
      pay.reversed = now;
      break;
    }
    case "period":
      b.period = p.period;
      break;
    case "review":
      for (const c of b.clients)
        if (p.codes.includes(c.code)) c.reviewed = isoDay();
      break;
    case "edit":
      Object.assign(client, {
        name: p.name.trim(),
        alias: cleanAlias(p.alias),
        phone: p.phone.trim(),
        notes: p.notes.trim(),
        period: p.period,
      });
      break;
    default:
      throw Error("Acción no válida.");
  }
}
function parseDateES(text) {
  let [d, m, y] = text.split("/");
  if (y?.length === 2) y = "20" + y;
  const result = y + "-" + m + "-" + d;
  requireValid(validDate(result), "Fecha no válida en el PDF.");
  return result;
}
function parseEuro(text) {
  requireValid(
    /^(?:\d{1,3}(?:\.\d{3})+|\d+),\d\d$/.test(text),
    "Importe no válido en el PDF.",
  );
  return Number(text.replace(/[.,]/g, ""));
}
async function extractPDF(file) {
  const pdfjs = await import("./pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = "./pdf.worker.min.mjs";
  const task = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    isEvalSupported: false,
    useSystemFonts: true,
  });
  try {
    const pdf = await task.promise,
      rows = [],
      totals = [],
      seen = new Set();
    requireValid(pdf.numPages <= 250, "Se admiten hasta 250 páginas.");
    let group = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const items = (
        await (await pdf.getPage(n)).getTextContent()
      ).items.filter((t) => t.str?.trim());
      const lines = [];
      for (const t of items.sort((a, b) => b.transform[5] - a.transform[5])) {
        if (!lines.length || lines.at(-1)[0].transform[5] - t.transform[5] > 2)
          lines.push([]);
        lines.at(-1).push(t);
      }
      const texts = lines.map((l) =>
        l
          .sort((a, b) => a.transform[4] - b.transform[4])
          .map((t) => t.str.trim())
          .join(" ")
          .replace(/\s+/g, " "),
      );
      requireValid(
        texts.some((t) => t.toUpperCase().includes("CARTERA COBROS")),
        "Usa un listado CARTERA COBROS con texto seleccionable. No se admiten escaneos.",
      );
      for (const text of texts) {
        const l = text.split(" "),
          compact = l.join("").toUpperCase();
        if (compact.startsWith("SUBTOTALCLIENTE:")) {
          requireValid(
            group.length &&
              new Set(group.map((r) => r.code)).size === 1 &&
              group.reduce((v, r) => v + r.amount, 0) === parseEuro(l.at(-1)),
            "El subtotal de la página " + n + " no coincide.",
          );
          group = [];
        } else if (compact.startsWith("TOTAL:"))
          totals.push(parseEuro(l.at(-1)));
        else if (/^.\s\S+ \d+ \d+ /.test(text)) {
          const i = l.findIndex((s) => /^\d\d\/\d\d\/(?:\d\d|\d{4})$/.test(s));
          requireValid(
            i > 4,
            "No se pudo leer un documento de la página " + n + ".",
          );
          const [series, ref, part, code] = l;
          const r = {
            series,
            ref,
            part,
            code,
            name: l.slice(4, i).join(" "),
            issued: parseDateES(l[i]),
            due: parseDateES(l[i + 1]),
            amount: parseEuro(l[i + 2]),
            phone: l.slice(i + 3, -2).join(" "),
          };
          const key = JSON.stringify(l.slice(0, 4));
          requireValid(
            isAmount(r.amount) && !seen.has(key),
            "Documento repetido o importe no válido en la página " + n + ".",
          );
          seen.add(key);
          group.push(r);
          rows.push(r);
        }
      }
    }
    requireValid(
      rows.length &&
        !group.length &&
        totals.length === 1 &&
        totals[0] === rows.reduce((v, r) => v + r.amount, 0),
      "El detalle no coincide con los totales. No se ha importado nada.",
    );
    return rows;
  } finally {
    await task.destroy();
  }
}
