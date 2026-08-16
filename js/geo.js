// Helpers de mapa e distância — tudo com serviço gratuito e sem chave de API:
//   • Nominatim (OpenStreetMap) para transformar endereço em coordenada
//   • OSRM para distância e tempo de carro
//   • Leaflet + tiles do OpenStreetMap para o mapa
// São instâncias públicas de uso comunitário: dão conta de um app privado
// como o nosso, mas não valem para volume alto.

const NOMINATIM = "https://nominatim.openstreetmap.org/search";
const OSRM = "https://router.project-osrm.org/route/v1/driving";
const LEAFLET_JS = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
const LEAFLET_CSS = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";

async function fetchJson(url, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- Distância em linha reta ---------- */
export function haversineKm(a, b) {
  if (!a || !b || !isFinite(a.lat) || !isFinite(b.lat)) return null;
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.sin(dLng / 2) ** 2 * Math.cos(lat1) * Math.cos(lat2);
  return 2 * R * Math.asin(Math.sqrt(h));
}

/* ---------- Endereço → coordenada ---------- */
export async function geocode(address, countryCode = "br") {
  const clean = String(address || "").trim();
  if (!clean) return null;
  const url = new URL(NOMINATIM);
  url.searchParams.set("q", clean);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("limit", "1");
  if (countryCode) url.searchParams.set("countrycodes", countryCode);

  const json = await fetchJson(url.toString());
  if (!Array.isArray(json) || !json.length) return null;
  const hit = json[0];
  const lat = parseFloat(hit.lat);
  const lng = parseFloat(hit.lon);
  if (!isFinite(lat) || !isFinite(lng)) return null;
  return { lat, lng, display: hit.display_name || clean };
}

/* ---------- Rota de carro ---------- */
export async function routeDrive(from, to) {
  if (!from || !to) return null;
  const url =
    OSRM + "/" + from.lng + "," + from.lat + ";" + to.lng + "," + to.lat + "?overview=false";
  const json = await fetchJson(url);
  if (!json || json.code !== "Ok" || !json.routes || !json.routes.length) return null;
  const r = json.routes[0];
  return { km: r.distance / 1000, min: r.duration / 60 };
}

/* ---------- Leaflet sob demanda ---------- */
let leafletPromise = null;
export function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (leafletPromise) return leafletPromise;

  leafletPromise = new Promise((resolve, reject) => {
    if (!document.querySelector('link[data-leaflet]')) {
      const css = document.createElement("link");
      css.rel = "stylesheet";
      css.href = LEAFLET_CSS;
      css.dataset.leaflet = "1";
      document.head.appendChild(css);
    }
    const script = document.createElement("script");
    script.src = LEAFLET_JS;
    script.async = true;
    script.onload = () => (window.L ? resolve(window.L) : reject(new Error("Leaflet não carregou.")));
    script.onerror = () => {
      leafletPromise = null;
      reject(new Error("Não deu pra baixar o mapa (sem internet?)."));
    };
    document.head.appendChild(script);
  });
  return leafletPromise;
}

/* ---------- Formatação ---------- */
export function formatKm(km) {
  if (km == null || !isFinite(km)) return "–";
  return km < 10 ? km.toFixed(1).replace(".", ",") + " km" : Math.round(km) + " km";
}

export function formatMin(min) {
  if (min == null || !isFinite(min)) return "–";
  const total = Math.round(min);
  if (total < 60) return total + " min";
  const h = Math.floor(total / 60);
  const m = total % 60;
  return m ? h + "h" + String(m).padStart(2, "0") : h + "h";
}
