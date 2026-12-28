"use strict";
// Web Crypto keys stay in memory while this page is unlocked.
const encoder = new TextEncoder();
const from64 = (value) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
function to64(input) {
  const bytes = new Uint8Array(input);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 16384)
    binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(binary);
}
const random64 = (n) => to64(crypto.getRandomValues(new Uint8Array(n)));
async function passwordKey(password, salt) {
  const material = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", iterations: 600000, salt: from64(salt) },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
async function seal(key, salt, value, purpose) {
  const iv = random64(12);
  const ciphertext = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: from64(iv),
      additionalData: encoder.encode(purpose),
    },
    key,
    encoder.encode(JSON.stringify(value)),
  );
  return { format: purpose, salt, iv, ciphertext: to64(ciphertext) };
}
async function unseal(key, record, purpose) {
  try {
    if (record.format !== purpose) throw Error();
    const bytes = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: from64(record.iv),
        additionalData: encoder.encode(purpose),
      },
      key,
      from64(record.ciphertext),
    );
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw Error("Contraseña incorrecta o archivo dañado.");
  }
}
const VAULT = "CobrosQuin-vault-1",
  BACKUP = "CobrosQuin-backup-1";
let sessionKey = null;
let connection;
function database() {
  if (!connection)
    connection = new Promise((resolve, reject) => {
      const req = indexedDB.open("CobrosQuin", 2);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains("books"))
          req.result.createObjectStore("books");
      };
      req.onblocked = () =>
        reject(
          Error(
            "Cierra las otras pestañas de CobrosQuin y vuelve a abrir esta página para actualizar el archivo.",
          ),
        );
      req.onsuccess = () => {
        req.result.onversionchange = () => req.result.close();
        resolve(req.result);
      };
      req.onerror = () =>
        reject(Error("Activa el almacenamiento del navegador para continuar."));
    });
  return connection;
}
async function readRecord(name) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const get = db.transaction("books").objectStore("books").get(name);
    get.onsuccess = () => resolve(get.result);
    get.onerror = () => reject(Error("No se pudo leer el archivo local."));
  });
}
// Encryption is asynchronous. Check the original revision in the same transaction
// as the write, so concurrent tabs cannot silently overwrite one another.
async function commitRecord(previous, record) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("books", "readwrite"),
      store = tx.objectStore("books"),
      current = store.get("vault");
    tx.oncomplete = () => resolve();
    tx.onabort = () =>
      reject(Error("No se pudo guardar. Comprueba el espacio disponible."));
    current.onsuccess = () => {
      if (current.result?.iv !== previous?.iv) {
        reject(
          Error(
            "Otra pestaña ha cambiado la cartera. Vuelve a abrir la aplicación.",
          ),
        );
        tx.abort();
        return;
      }
      store.put(record, "vault");
      if (!previous) {
        store.delete("demo");
        store.delete("real");
      }
    };
  });
}
async function openVault(password, create, startEmpty = false) {
  const existing = await readRecord("vault");
  requireValid(
    !!existing !== create,
    "El archivo cambió en otra pestaña. Vuelve a abrir la aplicación.",
  );
  const salt = existing?.salt || random64(16);
  const key = await passwordKey(password, salt);
  let books = existing
    ? await unseal(key, existing, VAULT)
    : {
        demo: await readRecord("demo"),
        real: (await readRecord("real")) || emptyBook(),
      };
  // The protected marker and the clean ledger are saved in one transaction.
  // Reopening an old link cannot clear the user's first import.
  const reset = startEmpty && !books.startedEmpty;
  if (reset) books = { real: emptyBook(), startedEmpty: true };
  const removedExamples = [books.demo, books.real, books.previous].reduce(
    (total, book) =>
      total +
      (book?.docs.filter((doc) => doc.source === "Ejemplo").length || 0),
    0,
  );
  if (!existing || books.demo || removedExamples || reset) {
    books.real = withoutExamples(books.real);
    if (books.previous) {
      books.previous = withoutExamples(books.previous);
      if (!books.previous.docs.length) delete books.previous;
    }
    if (books.demo) {
      const previous = withoutExamples(books.demo);
      if (previous.docs.length) {
        if (books.real.docs.length || books.real.clients.length)
          books.previous = previous;
        else books.real = previous;
      }
      delete books.demo;
    }
    if (
      !books.previous &&
      !books.real.clients.length &&
      !books.real.docs.length
    )
      books.startedEmpty = true;
    const record = await seal(key, salt, books, VAULT);
    record.startedEmpty = !!books.startedEmpty;
    await unseal(key, record, VAULT);
    await commitRecord(existing, record);
  }
  mode =
    books.previous && globalThis.localStorage?.cqMode === "previous"
      ? "previous"
      : "real";
  sessionKey = key;
  return reset ? "reset" : removedExamples;
}
async function unpackBackup(record, password) {
  if (record?.format !== BACKUP) return checkBook(record); // v1 unencrypted copies
  const key = password ? await passwordKey(password, record.salt) : sessionKey;
  return checkBook(await unseal(key, record, BACKUP));
}
async function request(action, p = {}, options = {}) {
  const key = sessionKey,
    selected = mode;
  requireValid(key, "Desbloquea la cartera para continuar.");
  if (action === "preview" || action === "import") p = await extractPDF(p);
  const source = await readRecord("vault");
  const books = await unseal(key, source, VAULT);
  let b = books[selected],
    result;
  if (action === "backup") return seal(key, source.salt, b, BACKUP);
  if (action === "restore") b = withoutExamples(p);
  else if (action === "preview" || action === "import") {
    if (action === "import")
      requireValid(
        options.revision === source.iv && options.mode === selected,
        "La cartera cambió desde la vista previa. Cierra y vuelve a seleccionar el PDF.",
      );
    result = {
      ...importDocs(b, p, options.aliases, options),
      revision: source.iv,
      mode: selected,
    };
  } else if (action !== "state") applyAction(b, action, p);
  if (action !== "state" && action !== "preview") {
    books[selected] = checkBook(b);
    const record = await seal(key, source.salt, books, VAULT);
    record.startedEmpty = !!books.startedEmpty;
    requireValid(key === sessionKey, "La sesión está bloqueada.");
    await commitRecord(source, record);
  }
  requireValid(key === sessionKey, "La sesión está bloqueada.");
  return (
    result ?? {
      ...stateOf(b),
      hasPrevious: !!books.previous,
      canStartEmpty: !books.startedEmpty,
    }
  );
}
