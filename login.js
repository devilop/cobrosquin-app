"use strict";
const inactivityLimit = 10 * 60 * 1000;
let lastActivity = Date.now();
let locked = false;
const lockChannel =
  "BroadcastChannel" in window ? new BroadcastChannel("CobrosQuin-lock") : null;
function lockApp(broadcast = true) {
  if (!sessionKey || locked) return;
  locked = true;
  sessionKey = null;
  if (broadcast) lockChannel?.postMessage("lock");
  dlg.close();
  document.body.className = "locked";
  document.body.replaceChildren();
  location.reload();
}
if (lockChannel)
  lockChannel.onmessage = (event) => {
    if (event.data === "lock") lockApp(false);
  };
function checkTime(active = false) {
  if (!sessionKey) return;
  const now = Date.now();
  if (now - lastActivity >= inactivityLimit) {
    lockApp(false);
    return;
  }
  if (active) lastActivity = now;
}
for (const type of ["pointerdown", "keydown", "touchstart", "scroll"]) {
  document.addEventListener(type, () => checkTime(true), {
    capture: true,
    passive: true,
  });
}
setInterval(() => checkTime(), 15000);
document.addEventListener("visibilitychange", () => {
  if (!sessionKey) return;
  if (document.hidden) document.body.classList.add("covered");
  else {
    checkTime();
    if (sessionKey) document.body.classList.remove("covered");
  }
});
window.addEventListener("pageshow", (e) => {
  if (e.persisted && sessionKey) lockApp(false);
});
async function startLogin() {
  const body = $("#loginBody");
  localStorage.removeItem("lastdemo");
  localStorage.removeItem("lastreal");
  if (!window.isSecureContext || !crypto.subtle)
    throw Error("Abre CobrosQuin con HTTPS en un navegador actualizado.");
  const localVault = await readRecord("vault");
  const first = !localVault;
  const migrating =
    first && !!((await readRecord("real")) || (await readRecord("demo")));
  const requested =
    new URL(location.href).searchParams.get("inicio") === "limpio";
  const startEmpty =
    requested && !localVault?.startedEmpty && (!first || migrating);
  if (requested && !startEmpty)
    history.replaceState(null, "", location.pathname);
  const prompt = startEmpty
    ? "Empezar de cero"
    : first
      ? "Crea tu contraseña"
      : "Iniciar sesión";
  const install = $(".installLink");
  install.innerHTML = icon("Smartphone", 19) + "Instalar app";
  install.hidden = isAppWindow();
  body.innerHTML =
    "<h1>" +
    prompt +
    "</h1><p>" +
    (startEmpty
      ? "Se borrarán todos los clientes, documentos, pagos y avisos de este dispositivo, incluida la cartera anterior. La contraseña se conservará. Esta acción no se puede deshacer."
      : first
        ? migrating
          ? "Tus carteras actuales se cifrarán al crear la contraseña."
          : "Protege tus cobros en este dispositivo. Solo tú puedes abrirlos con tu contraseña."
        : "Introduce tu contraseña para abrir la cartera de este dispositivo.") +
    "</p>" +
    '<form id="loginForm" method="post"><label>Usuario<input autocomplete="username" value="admin" readonly name="username"></label>' +
    '<label>Contraseña<span class="secret"><input id="pass" type="password" name="password" autocomplete="' +
    (first ? "new-password" : "current-password") +
    '" required maxlength="256" minlength="8" placeholder="' +
    (first ? "Mínimo 8 caracteres" : "Tu contraseña") +
    '"><button class="plain" id="reveal" type="button" aria-label="Mostrar contraseña">' +
    icon("Eye", 20) +
    "</button></span></label>" +
    (first
      ? '<label>Repetir contraseña<input name="repeat" type="password" required autocomplete="new-password" maxlength="256" placeholder="Confirma tu contraseña"></label>'
      : "") +
    '<div id="loginError" role="alert" hidden></div><button type="submit" class="primary">' +
    icon("LockKeyhole", 18) +
    (startEmpty
      ? "Reiniciar y entrar"
      : first
        ? "Crear contraseña y entrar"
        : "Entrar") +
    "</button>" +
    (startEmpty
      ? '<button type="button" id="cancelReset">Volver sin borrar</button>'
      : "") +
    "</form>" +
    '<p class="loginHint">' +
    (first
      ? "Sin recuperación por correo. Guarda la contraseña en un lugar seguro."
      : "Tu sesión se bloquea tras 10 minutos de inactividad.") +
    "</p>";
  const form = $("#loginForm");
  if (startEmpty)
    $("#cancelReset").onclick = () => location.replace(location.pathname);
  $("#reveal").onclick = () => {
    const visible = $("#pass").type === "password";
    for (const field of [$("#pass"), form.elements.repeat].filter(Boolean))
      field.type = visible ? "text" : "password";
    $("#reveal").setAttribute(
      "aria-label",
      visible ? "Ocultar contraseña" : "Mostrar contraseña",
    );
    $("#reveal").innerHTML = icon(visible ? "EyeOff" : "Eye", 20);
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    const submit = form.querySelector("[type=submit]");
    const error = $("#loginError");
    const password = $("#pass").value;
    busy = submit.disabled = true;
    error.hidden = true;
    try {
      if (first) {
        requireValid(password.trim().length >= 8, "Usa al menos 8 caracteres.");
        requireValid(
          password === form.elements.repeat.value,
          "Las contraseñas no coinciden.",
        );
      }
      const removedExamples = await openVault(password, first, startEmpty);
      if (requested) history.replaceState(null, "", location.pathname);
      if (removedExamples === "reset") {
        lockChannel?.postMessage("lock");
        for (const key of [
          "cqMode",
          "noticeDate-real",
          "noticeDate-demo",
          "noticeDate-previous",
          "desktopreal",
          "desktopdemo",
          "desktopprevious",
        ])
          localStorage.removeItem(key);
        sessionStorage.removeItem("cqGraph");
      }
      lastActivity = Date.now();
      await refresh();
      form.reset();
      $("#login").remove();
      document.body.classList.remove("locked");
      if (mode === "real" || localStorage["desktop" + mode] === "on") notify();
      if (removedExamples === "reset")
        toast("Cartera vacía. Ya puedes importar tu primer PDF.");
      else if (removedExamples)
        toast(
          "Se han retirado los documentos de ejemplo. Tus cobros se conservan.",
        );
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
      if (!first) {
        $("#pass").value = "";
        $("#pass").focus();
      }
    } finally {
      busy = submit.disabled = false;
    }
  };
}
startLogin().catch((error) => {
  $("#loginBody").textContent = error.message;
});
