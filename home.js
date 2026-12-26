"use strict";

const flightPack = "flight-7906befcbd7df7ad.bin";
const packHash = "7906befcbd7df7adecd853388f4cb048660c06998b9945fa03c5e8d1c4a58098";
const downloadSize = "18";
let flightBytes;
let assetEntries;

function loadStep(message) {
  document.getElementById("load-step").textContent = message;
}

function showLoadError(error) {
  loadStep("Dome Air Race could not start. " + error.message);
  document.getElementById("retry-load").hidden = false;
}

async function prepareOfflinePlay() {
  const status = document.getElementById("offline-state");
  status.textContent = "Online play";
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
  try {
    const registration = await navigator.serviceWorker.register("./sw.js", {
      scope: "./", updateViaCache: "none"
    });
    if (!registration.active && registration.installing) {
      const worker = registration.installing;
      await new Promise(resolve => {
        function checkState() {
          if (worker.state === "activated" || worker.state === "redundant") {
            worker.removeEventListener("statechange", checkState);
            resolve();
          }
        }
        worker.addEventListener("statechange", checkState);
        checkState();
      });
    }
    if (registration.active && await caches.match(flightPack)) {
      status.textContent = "Ready for offline play";
    }
  } catch {
    status.textContent = "Offline storage unavailable. Stay connected to play.";
  }
}

async function loadFlightAssets() {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("Update Safari to play this version.");
  }
  loadStep("Preparing the course · " + downloadSize + " MB");
  await prepareOfflinePlay();
  const response = await fetch(flightPack);
  if (!response.ok) throw new Error("Reconnect and try the download again.");
  flightBytes = await response.arrayBuffer();
  if (window.isSecureContext && window.crypto?.subtle) {
    const digest = await crypto.subtle.digest("SHA-256", flightBytes);
    const hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
    if (hash !== packHash) {
      for (const name of await (window.caches?.keys() ?? [])) {
        if (name.startsWith("neon-skyes:" + new URL("./", location.href).href + ":")) {
          await (await caches.open(name)).delete(flightPack);
        }
      }
      await fetch(flightPack, {cache: "reload"}).catch(() => {});
      throw new Error("Incomplete download. Reconnect and try again.");
    }
  }
  const length = new DataView(flightBytes).getUint32(0, true);
  const decoded = new TextDecoder().decode(new Uint8Array(flightBytes, 4, length));
  assetEntries = JSON.parse(decoded);
  for (const entry of Object.values(assetEntries)) entry[0] += 4 + length;
  loadStep("Loading aircraft and cockpit…");
}

async function gameAsset(file, type) {
  const [offset, length, compressed] = assetEntries[file];
  const bytes = new Uint8Array(flightBytes, offset, length);
  if (type === "image") return new Blob([bytes], {type: "image/png"});
  if (compressed) {
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    const result = new Response(reader);
    return type === "text" ? result.text() : result.arrayBuffer();
  }
  if (type === "text") return new TextDecoder().decode(bytes);
  return flightBytes.slice(offset, offset + length);
}

function releaseFlightAssets() {
  flightBytes = undefined;
  assetEntries = undefined;
}

if (!window.isSecureContext) {
  document.querySelector("#install-guide p").textContent =
    "This Wi-Fi preview needs the host PC online. Drag on the flight view to steer.";
}

const installHelp = document.getElementById("install-help");
installHelp.hidden = navigator.standalone || matchMedia("(display-mode: standalone)").matches;
installHelp.addEventListener("click", () => document.getElementById("install-guide").showModal());
document.getElementById("retry-load").addEventListener("click", () => location.reload());
matchMedia("(orientation: portrait)").addEventListener("change", event => {
  if (event.matches && typeof pauseRace === "function") pauseRace();
});
