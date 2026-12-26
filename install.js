"use strict";
let installPrompt;
const isAppWindow = () =>
  matchMedia("(display-mode: standalone)").matches ||
  navigator.standalone === true;
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installPrompt = event;
  const trigger = document.querySelector('[data-act="promptInstall"]');
  if (trigger) trigger.hidden = false;
});
window.addEventListener("appinstalled", () => {
  installPrompt = null;
  if (document.querySelector("#installHelp")) dlg.close();
  toast("CobrosQuin se ha instalado.");
});
function explainInstallation() {
  const apple =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const ios =
    "<p><b>iPhone o iPad</b><br>Abre este enlace en Safari. Pulsa Compartir, elige «Añadir a pantalla de inicio», activa «Abrir como app web» si aparece y toca «Añadir».</p>";
  const android =
    "<p><b>Android</b><br>Abre este enlace en Chrome. En el menú ⋮, elige «Instalar aplicación» o «Añadir a pantalla de inicio» y confirma la instalación.</p>";
  modal(
    "Instalar CobrosQuin",
    '<div class="installIntro" id="installHelp"><img src="./icons/192.png" width="56" height="56" alt=""><b>CobrosQuin<small>Acceso desde la pantalla de inicio</small></b></div>' +
      '<button type="button" class="primary" data-act="promptInstall" ' +
      (installPrompt ? "" : "hidden") +
      ">Instalar ahora</button>" +
      (apple ? ios + android : android + ios) +
      '<p class="safety">Si ya tienes datos, guarda una copia antes. Si al abrir el icono aparece una cartera vacía, usa «Restaurar copia» en el menú de Joaquín.</p>',
  );
}
async function promptInstall() {
  const event = installPrompt;
  if (!event) return explainInstallation();
  installPrompt = null;
  await event.prompt();
  const choice = await event.userChoice;
  if (choice.outcome === "accepted") dlg.close();
  else explainInstallation();
}
if ("serviceWorker" in navigator && window.isSecureContext) {
  window.addEventListener("load", () =>
    navigator.serviceWorker
      .register("./sw.js", { updateViaCache: "none" })
      .catch(() =>
        console.warn(
          "La caché sin conexión no está disponible en este navegador.",
        ),
      ),
  );
}
