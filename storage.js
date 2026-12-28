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
const contactTypes = ["Nota", "Llamada", "Mensaje", "Acuerdo"];
const reminderDays = [0, 1, 3, 7];
function validAgreement(p) {
  return (
    p &&
    validDate(p.start) &&
    validDate(p.due) &&
    p.due >= p.start &&
    isAmount(p.amount) &&
    reminderDays.includes(p.lead) &&
    Number.isSafeInteger(p.after) &&
    p.after >= 0 &&
    (p.cancelled === undefined || validDate(p.cancelled)) &&
    (p.reviewed === undefined || validDate(p.reviewed))
  );
}
function validCompany(v) {
  return (
    v &&
    typeof v.name === "string" &&
    v.name.length <= 60 &&
    typeof v.logo === "string" &&
    v.logo.length <= 350000 &&
    (!v.logo || /^data:image\/png;base64,[a-zA-Z0-9+/]+={0,2}$/.test(v.logo))
  );
}
function validContact(entry) {
  return (
    contactTypes.includes(entry?.kind) &&
    typeof entry.text === "string" &&
    entry.text.length <= 2000 &&
    !!entry.text.trim() &&
    typeof entry.created === "string" &&
    Number.isFinite(Date.parse(entry.created))
  );
}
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
      (book.company === undefined || validCompany(book.company)) &&
      (book.lastPdf === undefined || validDate(book.lastPdf)) &&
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
        (c.agreements === undefined ||
          (Array.isArray(c.agreements) &&
            c.agreements.every(validAgreement))) &&
        (c.contacts === undefined ||
          (Array.isArray(c.contacts) && c.contacts.every(validContact))) &&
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
        (r.pdfAmount === undefined || isAmount(r.pdfAmount)) &&
        (r.pdfAbsent === undefined || typeof r.pdfAbsent === "boolean") &&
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
function stateOf(book, today = isoDay()) {
  const d = structuredClone(book),
    totals = new Map();
  d.today = today;
  const documentOwners = new Map(d.docs.map((r) => [r.id, r.code]));
  const payments = new Map(),
    oldest = new Map();
  for (const p of d.payments) {
    if (p.reversed) continue;
    totals.set(p.doc, (totals.get(p.doc) || 0) + p.amount);
    const code = documentOwners.get(p.doc);
    if (!payments.has(code)) payments.set(code, []);
    payments.get(code).push(p);
  }
  for (const r of d.docs) r.balance = r.amount - (totals.get(r.id) || 0);
  d.docs.sort((a, b) => a.due.localeCompare(b.due) || a.id - b.id);
  d.clients.sort((a, b) => a.name.localeCompare(b.name, "es"));
  for (const doc of d.docs) {
    if (!doc.balance) continue;
    if (!oldest.has(doc.code)) oldest.set(doc.code, doc.due);
  }
  for (const c of d.clients) {
    c.next = c.reviewed ? shift(c.reviewed, c.period || d.period) : d.today;
    const due = oldest.get(c.code);
    c.notice = due && due > c.next ? due : c.next;
    c.promise = null;
    const entries = c.agreements || [];
    const receipts = payments.get(c.code) || [];
    for (const [i, entry] of entries.entries()) {
      // Payment ranges are disjoint, including after a replacement or reversal.
      const end = entries[i + 1]?.after ?? Infinity;
      const paid = receipts.reduce(
        (sum, p) =>
          sum +
          (p.id > entry.after && p.id <= end && p.paid >= entry.start
            ? p.amount
            : 0),
        0,
      );
      entry.remaining = Math.max(0, entry.amount - paid);
      entry.status = entry.cancelled
        ? "Cancelada"
        : !entry.remaining
          ? "Cumplida"
          : i < entries.length - 1
            ? "Sustituida"
            : !due
              ? "Sin saldo"
              : entry.due < today
                ? "Vencida"
                : entry.due === today
                  ? "Hoy"
                  : "Pendiente";
      if (
        i !== entries.length - 1 ||
        entry.cancelled ||
        !entry.remaining ||
        !due
      )
        continue;
      c.promise = entry;
      entry.remind = shift(entry.due, -entry.lead);
      if (entry.reviewed && entry.reviewed >= entry.remind)
        entry.remind = shift(entry.reviewed, 1);
      if (entry.remind < today) entry.remind = today;
      if (entry.remind < c.notice) c.notice = entry.remind;
    }
    const broken = c.promise?.due < today;
    const late = due && due < today;
    c.risk =
      broken || (late && due <= shift(today, -90))
        ? "Alto"
        : late
          ? "Medio"
          : "Bajo";
    c.riskReason = broken
      ? "Promesa vencida"
      : c.risk === "Alto"
        ? "90 días o más de retraso"
        : late
          ? "Deuda vencida hace menos de 90 días"
          : due
            ? "Sin retrasos"
            : "Sin deuda pendiente";
  }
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
// Run on a private copy for preview and again at commit against the same revision.
// Retain the last reported amount separately from the local outstanding balance.
function importDocs(b, rows, aliasChanges = [], options = {}) {
  const old = stateOf(b);
  const originals = new Map(b.docs.map((d) => [d.id, d]));
  const proposals = [],
    seen = new Set(),
    incoming = new Set();
  function propose(doc, target) {
    proposals.push({
      doc: doc.id,
      code: doc.code,
      ref: doc.ref,
      series: doc.series,
      part: doc.part,
      due: doc.due,
      balance: doc.balance,
      previous: doc.pdfAmount,
      absentBefore: !!doc.pdfAbsent,
      target,
      amount: doc.balance - target,
    });
  }
  const key = (r) =>
    JSON.stringify([r.code, r.ref.toUpperCase(), r.series, r.part]);
  const byKey = new Map(old.docs.map((r) => [key(r), r])),
    names = new Map(old.clients.map((c) => [c.code, c.name]));
  const results = rows.map((r) => {
    const same =
      byKey.get(key(r)) || byKey.get(key({ ...r, series: "", part: "1" }));
    requireValid(!incoming.has(key(r)), "Documento repetido en el PDF.");
    incoming.add(key(r));
    if (same) seen.add(same.id);
    let status = "Nuevo";
    if (
      names.has(r.code) &&
      names.get(r.code).toUpperCase() !== r.name.toUpperCase()
    ) {
      status = "Nombre diferente";
    } else if (same) {
      const datesMatch = same.due === r.due && same.issued === r.issued;
      status =
        datesMatch && same.balance === r.amount
          ? "Existente"
          : "Saldo o fecha diferente";
      if (same.source === "PDF" && datesMatch) {
        if (
          r.amount < same.balance &&
          r.amount <= (same.pdfAmount ?? same.amount)
        ) {
          propose(same, r.amount);
          status = "Posible pago";
        }
        const doc = originals.get(same.id);
        doc.pdfAmount = r.amount;
        doc.pdfAbsent = false;
      }
    } else {
      appendDoc(b, r, "PDF");
      b.docs.at(-1).pdfAmount = r.amount;
      names.set(r.code, r.name);
    }
    return { ...r, status };
  });
  for (const doc of old.docs) {
    if (doc.source !== "PDF" || !doc.balance || seen.has(doc.id)) continue;
    propose(doc, 0);
    if (options.complete === true) originals.get(doc.id).pdfAbsent = true;
  }
  const choices = options.payments ?? [];
  const available = new Map(proposals.map((p) => [p.doc, p]));
  for (const choice of choices) {
    const p = available.get(choice.doc);
    requireValid(
      p && p.amount === choice.amount && p.target === choice.target,
      "El saldo ha cambiado. Revisa otra vez el PDF.",
    );
    requireValid(
      p.target > 0 || options.complete === true,
      "Confirma que el listado está completo para cobrar documentos ausentes.",
    );
    requireValid(typeof choice.note === "string" && choice.note.length <= 500);
    available.delete(choice.doc);
    const reason = p.target
      ? "PDF · Saldo reducido"
      : "PDF · Documento ausente";
    recordPayment(
      b,
      {
        doc: p.doc,
        amount: p.amount,
        paid: choice.paid,
        note: reason + (choice.note.trim() ? " · " + choice.note.trim() : ""),
      },
      p.balance,
    );
  }
  b.lastPdf = old.today;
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
  return {
    rows: results,
    proposals,
    previousDate: old.lastPdf,
    paymentCount: choices.length,
  };
}
function recordPayment(b, p, balance) {
  requireValid(
    isAmount(p.amount) && p.amount <= balance,
    "El pago supera el saldo pendiente.",
  );
  requireValid(
    validDate(p.paid) && p.paid <= isoDay(),
    "Revisa la fecha del pago. No puede ser futura.",
  );
  b.payments.push({
    id: (b.payments.at(-1)?.id || 0) + 1,
    created: new Date().toISOString(),
    doc: Number(p.doc),
    amount: p.amount,
    paid: p.paid,
    note: p.note.trim(),
  });
}
function applyAction(b, action, p) {
  const client = b.clients.find((c) => c.code === p.code),
    now = new Date().toISOString();
  switch (action) {
    case "company":
      requireValid(validCompany(p), "Revisa el nombre y el logotipo.");
      b.company = { name: p.name.trim(), logo: p.logo };
      break;
    case "promise":
    case "cancelPromise": {
      const state = stateOf(b);
      const current = state.clients.find((c) => c.code === p.code);
      requireValid(
        client &&
          (client.agreements?.length || 0) === p.index &&
          (current.promise?.remaining ?? 0) === p.previous,
        "La promesa ha cambiado. Vuelve a abrir la ficha.",
      );
      if (action === "cancelPromise") {
        requireValid(current.promise, "No hay una promesa pendiente.");
        client.agreements.at(-1).cancelled = state.today;
        break;
      }
      const balance = state.docs.reduce(
        (sum, d) => sum + (d.code === p.code ? d.balance : 0),
        0,
      );
      const entry = {
        start: state.today,
        due: p.due,
        amount: p.amount,
        lead: p.lead,
        after: b.payments.reduce((id, r) => Math.max(id, r.id), 0),
      };
      requireValid(
        validAgreement(entry) && entry.amount <= balance,
        "Elige hoy o una fecha posterior y un importe positivo que no supere la deuda.",
      );
      (client.agreements ??= []).push(entry);
      break;
    }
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
      recordPayment(
        b,
        p,
        stateOf(b).docs.find((d) => d.id === Number(p.doc))?.balance,
      );
      break;
    }
    case "contact": {
      const entry = { kind: p.kind, text: p.text.trim(), created: now };
      requireValid(
        client && validContact(entry),
        "Escribe una nota de hasta 2000 caracteres.",
      );
      (client.contacts ??= []).push(entry);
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
      for (const c of b.clients) {
        if (!p.codes.includes(c.code)) continue;
        c.reviewed = isoDay();
        const agreement = c.agreements?.at(-1);
        if (
          agreement &&
          !agreement.cancelled &&
          shift(agreement.due, -agreement.lead) <= c.reviewed
        )
          agreement.reviewed = c.reviewed;
      }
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
