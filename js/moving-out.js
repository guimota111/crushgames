import { db } from "./firebase-config.js";
import {
  collection,
  addDoc,
  updateDoc,
  deleteDoc,
  setDoc,
  doc,
  onSnapshot,
  query,
  orderBy,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { haversineKm, geocode, routeDrive, loadLeaflet, formatKm, formatMin } from "./geo.js";

const propertiesRef = collection(db, "properties");
const settingsRef = doc(db, "movingOutSettings", "config");

/* ================= Constantes ================= */

const STATUSES = [
  { id: "a-contatar", label: "A contatar corretor", emoji: "📞" },
  { id: "contato-feito", label: "Contato feito", emoji: "💬" },
  { id: "visita-marcada", label: "Visita marcada", emoji: "📅" },
  { id: "visitado", label: "Já visitamos", emoji: "👀" },
  { id: "proposta", label: "Proposta enviada", emoji: "📝" },
  { id: "shortlist", label: "Shortlist", emoji: "💖" },
  { id: "descartado", label: "Descartado", emoji: "🚫" }
];

const FEATURES = [
  "Mobiliado",
  "Semi-mobiliado",
  "Aceita pet",
  "Varanda",
  "Churrasqueira",
  "Portaria 24h",
  "Elevador",
  "Academia",
  "Piscina",
  "Salão de festas",
  "Ar-condicionado",
  "Armários planejados",
  "Área de serviço",
  "Perto do metrô",
  "Perto do trabalho",
  "Silencioso",
  "Sol da manhã",
  "Vista legal"
];

const PAYMENTS = [
  "Fiador",
  "Seguro-fiança",
  "Caução (depósito)",
  "Título de capitalização",
  "Sem garantia",
  "Financiamento bancário",
  "FGTS",
  "Consórcio",
  "À vista",
  "Direto com proprietário",
  "Parcelado com a construtora"
];

const WEIGHT_DEFS = [
  { id: "couple", label: "💞 Notas de vocês", short: "💞 Notas", def: 35 },
  { id: "location", label: "📍 Localização", short: "📍 Local", def: 20 },
  { id: "price", label: "💸 Custo mensal", short: "💸 Custo", def: 25 },
  { id: "space", label: "📐 Espaço e cômodos", short: "📐 Espaço", def: 15 },
  { id: "commute", label: "🚗 Perto do trabalho", short: "🚗 Trampo", def: 15 },
  { id: "extras", label: "✨ Extras", short: "✨ Extras", def: 5 }
];

// Os dois endereços de trabalho usados no cálculo de distância.
const WORK_SLOTS = [
  { id: "gui", def: "Trabalho do Gui" },
  { id: "lara", def: "Trabalho da Lara" }
];

const WEIGHTS_KEY = "crushgames.movingout.weights";
const MAX_PHOTOS = 4;
const PHOTO_BUDGET = 850000; // margem de segurança do limite de 1 MiB do Firestore

/* ================= Elementos ================= */

const form = document.getElementById("propertyForm");
const formTitle = document.getElementById("formTitle");
const formStatus = document.getElementById("formStatus");
const submitBtn = document.getElementById("submitBtn");
const cancelEditBtn = document.getElementById("cancelEditBtn");

const photoInput = document.getElementById("photoInput");
const photoDrop = document.getElementById("photoDrop");
const photoStrip = document.getElementById("photoStrip");

const typeSelect = document.getElementById("type");
const rentLabel = document.getElementById("rentLabel");
const purchaseRow = document.getElementById("purchaseRow");
const totalPreview = document.getElementById("totalPreview");

const featureChips = document.getElementById("featureChips");
const paymentChips = document.getElementById("paymentChips");
const customFeature = document.getElementById("customFeature");
const addFeatureBtn = document.getElementById("addFeatureBtn");

const statusSelect = document.getElementById("status");
const filterStatus = document.getElementById("filterStatus");
const sortBy = document.getElementById("sortBy");

const weightsToggle = document.getElementById("weightsToggle");
const weightsPanel = document.getElementById("weightsPanel");
const weightSliders = document.getElementById("weightSliders");
const resetWeights = document.getElementById("resetWeights");

const worksToggle = document.getElementById("worksToggle");
const worksPanel = document.getElementById("worksPanel");
const worksRows = document.getElementById("worksRows");
const saveWorks = document.getElementById("saveWorks");
const worksStatus = document.getElementById("worksStatus");

const viewToggle = document.getElementById("viewToggle");
const mapPanel = document.getElementById("mapPanel");
const mapStatus = document.getElementById("mapStatus");
const locateAllBtn = document.getElementById("locateAllBtn");

const geocodeBtn = document.getElementById("geocodeBtn");
const geoStatus = document.getElementById("geoStatus");

const listEl = document.getElementById("list");
const highlightsEl = document.getElementById("highlights");
const emptyState = document.getElementById("emptyState");

const lightbox = document.getElementById("lightbox");
const lightboxImg = document.getElementById("lightboxImg");

/* ================= Estado ================= */

let photos = [];
let editingId = null;
let allItems = [];
const ratings = { gui: 0, lara: 0, location: 0 };
const selected = { features: new Set(), payments: new Set() };
let customFeatures = [];
let weights = loadWeights();

// Coordenada do imóvel sendo editado no formulário.
let formGeo = null;
// Endereços de trabalho (vindos do Firestore, compartilhados entre os dois).
let works = [];
let mapVisible = false;

/* ================= Helpers ================= */

// Escapa também as aspas, porque usamos o resultado dentro de atributos (alt, title).
function escapeHtml(str) {
  return String(str == null ? "" : str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Aceita "2.500", "2500", "1.234,56" e "65,5".
function parseNumber(value) {
  if (value == null) return 0;
  let s = String(value).trim().replace(/\s/g, "").replace(/r\$/gi, "");
  if (!s) return 0;
  if (s.includes(",")) {
    s = s.replace(/\./g, "").replace(",", ".");
  } else {
    const parts = s.split(".");
    // "1.500" e "1.234.567" são separadores de milhar; "65.5" é decimal.
    if (parts.length > 1 && parts[parts.length - 1].length === 3) s = parts.join("");
  }
  const n = parseFloat(s);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function money(v) {
  if (!v) return "–";
  return v.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    maximumFractionDigits: 0
  });
}

function statusInfo(id) {
  return STATUSES.find((s) => s.id === id) || STATUSES[0];
}

function monthlyTotal(d) {
  return (
    parseNumber(d.rent) + parseNumber(d.condo) + parseNumber(d.iptu) + parseNumber(d.otherFees)
  );
}

function loadWeights() {
  const base = {};
  WEIGHT_DEFS.forEach((w) => (base[w.id] = w.def));
  try {
    const saved = JSON.parse(localStorage.getItem(WEIGHTS_KEY) || "null");
    if (saved && typeof saved === "object") {
      WEIGHT_DEFS.forEach((w) => {
        const v = Number(saved[w.id]);
        if (Number.isFinite(v) && v >= 0 && v <= 100) base[w.id] = v;
      });
    }
  } catch (err) {
    /* ignora config corrompida */
  }
  return base;
}

function saveWeights() {
  try {
    localStorage.setItem(WEIGHTS_KEY, JSON.stringify(weights));
  } catch (err) {
    /* localStorage indisponível — segue com os pesos em memória */
  }
}

/* ================= Motor de ranking ================= */

// Normaliza um valor dentro do conjunto, de 0 a 10.
// `invert` = menor é melhor (usado no custo).
function makeScale(values, invert) {
  const valid = values.filter((v) => v > 0);
  if (!valid.length) return () => 5;
  const min = Math.min(...valid);
  const max = Math.max(...valid);
  if (max === min) return (v) => (v > 0 ? 10 : 5);
  return (v) => {
    if (!v || v <= 0) return 5; // sem dado = neutro, não penaliza
    const t = (v - min) / (max - min);
    return (invert ? 1 - t : t) * 10;
  };
}

/* ---------- Distância até os trabalhos ---------- */

function configuredWorks() {
  return works.filter((w) => w && isFinite(w.lat) && isFinite(w.lng));
}

function hasCoords(d) {
  return d && isFinite(d.lat) && isFinite(d.lng);
}

// Identifica a rota salva: se o imóvel ou o trabalho mudarem de lugar,
// a rota em cache deixa de valer.
function commuteKey(d, work) {
  return [d.lat, d.lng, work.lat, work.lng].map((n) => Number(n).toFixed(4)).join(",");
}

function distancesFor(d) {
  const list = configuredWorks();
  if (!list.length || !hasCoords(d)) return [];
  return list.map((work) => {
    const cached = d.commute && d.commute[work.id];
    const drive = cached && cached.key === commuteKey(d, work) ? cached : null;
    return { work, straight: haversineKm({ lat: d.lat, lng: d.lng }, work), drive };
  });
}

function activeWeightDefs() {
  const hasWork = configuredWorks().length > 0;
  return WEIGHT_DEFS.filter((w) => w.id !== "commute" || hasWork);
}

function computeScores(items) {
  // A referência de comparação são os imóveis ainda na disputa.
  const pool = items.filter((i) => i.data.status !== "descartado");
  const ref = pool.length ? pool : items;

  // Só usa distância de carro quando TODOS já têm rota calculada — misturar
  // rota com linha reta no mesmo ranking favoreceria quem ainda não carregou.
  const located = ref.filter((i) => hasCoords(i.data));
  const useDrive =
    configuredWorks().length > 0 &&
    located.length > 0 &&
    located.every((i) => {
      const ds = distancesFor(i.data);
      return ds.length && ds.every((x) => x.drive);
    });

  items.forEach((item) => {
    const ds = distancesFor(item.data);
    item.distances = ds;
    item.useDrive = useDrive;
    item.commuteKm = ds.length
      ? ds.reduce((sum, x) => sum + (useDrive && x.drive ? x.drive.km : x.straight), 0) / ds.length
      : 0;
  });

  const commuteScale = makeScale(ref.map((i) => i.commuteKm), true);
  const costScale = makeScale(ref.map((i) => monthlyTotal(i.data)), true);
  const areaScale = makeScale(ref.map((i) => parseNumber(i.data.area)), false);
  const bedScale = makeScale(ref.map((i) => parseNumber(i.data.bedrooms)), false);
  const bathScale = makeScale(ref.map((i) => parseNumber(i.data.bathrooms)), false);
  const parkScale = makeScale(ref.map((i) => parseNumber(i.data.parking)), false);
  const extrasScale = makeScale(
    ref.map((i) => (Array.isArray(i.data.features) ? i.data.features.length : 0)),
    false
  );

  const defs = activeWeightDefs();
  const totalWeight = defs.reduce((sum, w) => sum + (weights[w.id] || 0), 0) || 1;

  items.forEach((item) => {
    const d = item.data;
    const given = [d.guiRating, d.laraRating].filter((n) => n > 0);
    const couple = given.length ? given.reduce((a, b) => a + b, 0) / given.length : 5;
    const location = d.locationRating > 0 ? d.locationRating : 5;
    const price = costScale(monthlyTotal(d));
    const space =
      areaScale(parseNumber(d.area)) * 0.5 +
      bedScale(parseNumber(d.bedrooms)) * 0.25 +
      bathScale(parseNumber(d.bathrooms)) * 0.15 +
      parkScale(parseNumber(d.parking)) * 0.1;
    const extras = extrasScale(Array.isArray(d.features) ? d.features.length : 0);

    const commute = commuteScale(item.commuteKm);

    const parts = { couple, location, price, space, commute, extras };
    const weighted = defs.reduce((sum, w) => sum + parts[w.id] * (weights[w.id] || 0), 0);

    item.parts = parts;
    item.score = Math.round((weighted / totalWeight) * 10);
    item.total = monthlyTotal(d);
    item.couple = given.length ? couple : 0;
    item.hasRatings = given.length > 0;
  });

  return items;
}

/* ================= Fotos ================= */

function compressImage(file, maxSize = 900, quality = 0.62) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Não deu pra ler a imagem."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Imagem inválida."));
      img.onload = () => {
        let { width, height } = img;
        if (width > height && width > maxSize) {
          height = Math.round((height * maxSize) / width);
          width = maxSize;
        } else if (height > maxSize) {
          width = Math.round((width * maxSize) / height);
          height = maxSize;
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        canvas.getContext("2d").drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function photosSize() {
  return photos.reduce((sum, p) => sum + p.length, 0);
}

async function addPhotoFiles(files) {
  const list = Array.from(files || []).filter((f) => f && f.type.startsWith("image/"));
  if (!list.length) return;

  for (const file of list) {
    if (photos.length >= MAX_PHOTOS) {
      formStatus.textContent = "Máximo de " + MAX_PHOTOS + " fotos por imóvel.";
      break;
    }
    formStatus.textContent = "Preparando a foto…";
    try {
      const dataUrl = await compressImage(file);
      if (photosSize() + dataUrl.length > PHOTO_BUDGET) {
        formStatus.textContent = "As fotos ficaram pesadas demais. Remove uma antes de add outra.";
        break;
      }
      photos.push(dataUrl);
      formStatus.textContent = "";
    } catch (err) {
      formStatus.textContent = err.message || "Erro ao carregar a foto.";
    }
  }
  renderPhotoStrip();
}

function renderPhotoStrip() {
  photoStrip.innerHTML = "";
  photos.forEach((src, index) => {
    const thumb = document.createElement("div");
    thumb.className = "mo-thumb";

    const img = document.createElement("img");
    img.src = src;
    img.alt = "Foto " + (index + 1);
    img.addEventListener("click", () => openLightbox(photos, index));
    thumb.appendChild(img);

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "mo-thumb-del";
    remove.title = "Remover foto";
    remove.textContent = "×";
    remove.addEventListener("click", () => {
      photos.splice(index, 1);
      renderPhotoStrip();
    });
    thumb.appendChild(remove);

    photoStrip.appendChild(thumb);
  });
  photoDrop.classList.toggle("has-photos", photos.length > 0);
}

photoInput.addEventListener("change", () => {
  addPhotoFiles(photoInput.files);
  photoInput.value = "";
});

// Colar print com Ctrl+V em qualquer lugar da página.
document.addEventListener("paste", (e) => {
  const items = e.clipboardData && e.clipboardData.items;
  if (!items) return;
  const files = [];
  for (const item of Array.from(items)) {
    if (item.kind === "file" && item.type.startsWith("image/")) {
      const file = item.getAsFile();
      if (file) files.push(file);
    }
  }
  if (files.length) {
    e.preventDefault();
    addPhotoFiles(files);
    photoDrop.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
});

// Arrastar e soltar.
["dragenter", "dragover"].forEach((evt) =>
  photoDrop.addEventListener(evt, (e) => {
    e.preventDefault();
    photoDrop.classList.add("dragging");
  })
);
["dragleave", "drop"].forEach((evt) =>
  photoDrop.addEventListener(evt, (e) => {
    e.preventDefault();
    photoDrop.classList.remove("dragging");
  })
);
photoDrop.addEventListener("drop", (e) => {
  if (e.dataTransfer && e.dataTransfer.files) addPhotoFiles(e.dataTransfer.files);
});

let lightboxList = [];
let lightboxIndex = 0;

function openLightbox(list, startIndex) {
  lightboxList = Array.isArray(list) ? list : [list];
  lightboxIndex = startIndex || 0;
  lightboxImg.src = lightboxList[lightboxIndex];
  lightbox.hidden = false;
}

function closeLightbox() {
  lightbox.hidden = true;
  lightboxImg.src = "";
  lightboxList = [];
}

function stepLightbox(delta) {
  if (lightboxList.length < 2) return;
  lightboxIndex = (lightboxIndex + delta + lightboxList.length) % lightboxList.length;
  lightboxImg.src = lightboxList[lightboxIndex];
}

// Clicar na imagem avança; clicar no fundo fecha.
lightboxImg.addEventListener("click", (e) => {
  e.stopPropagation();
  if (lightboxList.length > 1) stepLightbox(1);
  else closeLightbox();
});
lightbox.addEventListener("click", closeLightbox);

document.addEventListener("keydown", (e) => {
  if (lightbox.hidden) return;
  if (e.key === "Escape") closeLightbox();
  if (e.key === "ArrowRight") stepLightbox(1);
  if (e.key === "ArrowLeft") stepLightbox(-1);
});

/* ================= Montagem do formulário ================= */

function buildScale(container, who, valueEl) {
  container.innerHTML = "";
  for (let i = 1; i <= 10; i++) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mo-scale-btn";
    btn.dataset.value = String(i);
    btn.textContent = String(i);
    btn.addEventListener("click", () => {
      ratings[who] = ratings[who] === i ? 0 : i; // clicar de novo limpa
      paintScale(container, ratings[who], valueEl);
    });
    container.appendChild(btn);
  }
}

function paintScale(container, value, valueEl) {
  container.querySelectorAll(".mo-scale-btn").forEach((el) => {
    el.classList.toggle("on", Number(el.dataset.value) <= value);
  });
  valueEl.textContent = value ? String(value) : "–";
}

const guiScale = document.getElementById("guiScale");
const laraScale = document.getElementById("laraScale");
const locationScale = document.getElementById("locationScale");
const guiValue = document.getElementById("guiValue");
const laraValue = document.getElementById("laraValue");
const locationValue = document.getElementById("locationValue");

buildScale(guiScale, "gui", guiValue);
buildScale(laraScale, "lara", laraValue);
buildScale(locationScale, "location", locationValue);

function renderChipPicker(container, options, set) {
  container.innerHTML = "";
  options.forEach((label) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "mo-chip-btn" + (set.has(label) ? " on" : "");
    chip.textContent = label;
    chip.addEventListener("click", () => {
      if (set.has(label)) set.delete(label);
      else set.add(label);
      chip.classList.toggle("on", set.has(label));
    });
    container.appendChild(chip);
  });
}

function renderFeaturePicker() {
  renderChipPicker(featureChips, FEATURES.concat(customFeatures), selected.features);
}

renderFeaturePicker();
renderChipPicker(paymentChips, PAYMENTS, selected.payments);

function addCustomFeature() {
  const label = customFeature.value.trim();
  if (!label) return;
  if (!FEATURES.includes(label) && !customFeatures.includes(label)) customFeatures.push(label);
  selected.features.add(label);
  customFeature.value = "";
  renderFeaturePicker();
}

addFeatureBtn.addEventListener("click", addCustomFeature);
customFeature.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    addCustomFeature();
  }
});

STATUSES.forEach((s) => {
  const opt = document.createElement("option");
  opt.value = s.id;
  opt.textContent = s.emoji + " " + s.label;
  statusSelect.appendChild(opt);
});

const allOption = document.createElement("option");
allOption.value = "ativos";
allOption.textContent = "Na disputa";
filterStatus.appendChild(allOption);
const everyOption = document.createElement("option");
everyOption.value = "todos";
everyOption.textContent = "Todos (com descartados)";
filterStatus.appendChild(everyOption);
STATUSES.forEach((s) => {
  const opt = document.createElement("option");
  opt.value = s.id;
  opt.textContent = s.emoji + " " + s.label;
  filterStatus.appendChild(opt);
});

/* ================= Pesos ================= */

function renderWeights() {
  weightSliders.innerHTML = "";
  activeWeightDefs().forEach((w) => {
    const row = document.createElement("div");
    row.className = "mo-weight-row";

    const label = document.createElement("label");
    label.className = "mo-weight-label";
    label.setAttribute("for", "weight-" + w.id);
    label.innerHTML = escapeHtml(w.label) + ' <b id="weight-val-' + w.id + '">' + w.def + "</b>";

    const slider = document.createElement("input");
    slider.type = "range";
    slider.id = "weight-" + w.id;
    slider.min = "0";
    slider.max = "50";
    slider.step = "5";
    slider.value = String(weights[w.id]);

    row.appendChild(label);
    row.appendChild(slider);
    weightSliders.appendChild(row);

    const valueEl = label.querySelector("b");
    valueEl.textContent = String(weights[w.id]);

    slider.addEventListener("input", () => {
      weights[w.id] = Number(slider.value);
      valueEl.textContent = slider.value;
      saveWeights();
      render();
    });
  });
}

renderWeights();

weightsToggle.addEventListener("click", () => {
  weightsPanel.hidden = !weightsPanel.hidden;
  weightsToggle.classList.toggle("on", !weightsPanel.hidden);
});

resetWeights.addEventListener("click", () => {
  WEIGHT_DEFS.forEach((w) => (weights[w.id] = w.def));
  saveWeights();
  renderWeights();
  render();
});

/* ================= Trabalhos, distâncias e mapa ================= */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function renderWorksRows() {
  worksRows.innerHTML = "";
  WORK_SLOTS.forEach((slot) => {
    const saved = works.find((w) => w.id === slot.id) || {};
    const row = document.createElement("div");
    row.className = "mo-work-row";

    const label = document.createElement("input");
    label.type = "text";
    label.id = "workLabel-" + slot.id;
    label.maxLength = 30;
    label.placeholder = slot.def;
    label.value = saved.label || "";

    const address = document.createElement("input");
    address.type = "text";
    address.id = "workAddress-" + slot.id;
    address.maxLength = 140;
    address.placeholder = "Endereço (rua, número, cidade)";
    address.value = saved.address || "";

    const pin = document.createElement("span");
    pin.className = "mo-work-pin";
    pin.textContent = isFinite(saved.lat) ? "📍" : "";
    pin.title = saved.display || "";

    row.appendChild(label);
    row.appendChild(address);
    row.appendChild(pin);
    worksRows.appendChild(row);
  });
}

worksToggle.addEventListener("click", () => {
  worksPanel.hidden = !worksPanel.hidden;
  worksToggle.classList.toggle("on", !worksPanel.hidden);
});

saveWorks.addEventListener("click", async () => {
  saveWorks.disabled = true;
  worksStatus.textContent = "Localizando…";
  const next = [];
  try {
    for (const slot of WORK_SLOTS) {
      const label = document.getElementById("workLabel-" + slot.id).value.trim() || slot.def;
      const address = document.getElementById("workAddress-" + slot.id).value.trim();
      if (!address) continue;

      const prev = works.find((w) => w.id === slot.id);
      if (prev && prev.address === address && isFinite(prev.lat)) {
        next.push({ ...prev, label });
        continue;
      }
      const hit = await geocode(address);
      if (!hit) {
        worksStatus.textContent = 'Não achei "' + address + '". Tenta com rua, número e cidade.';
        return;
      }
      next.push({ id: slot.id, label, address, lat: hit.lat, lng: hit.lng, display: hit.display });
      await sleep(1100); // política de uso do Nominatim: 1 busca por segundo
    }
    await setDoc(settingsRef, { works: next, updatedAt: serverTimestamp() });
    worksStatus.textContent = next.length ? "Salvo! 📍" : "Nenhum endereço preenchido.";
    setTimeout(() => (worksStatus.textContent = ""), 2500);
  } catch (err) {
    console.error(err);
    worksStatus.textContent = "Não deu pra localizar agora. Tenta de novo em instantes.";
  } finally {
    saveWorks.disabled = false;
  }
});

/* ---------- Fila de rotas (distância de carro) ---------- */
const routeQueue = [];
const routeFailed = new Set();
let routeRunning = false;

function ensureRoutes() {
  const list = configuredWorks();
  if (!list.length) return;
  allItems.forEach((item) => {
    const d = item.data;
    if (!hasCoords(d) || d.status === "descartado") return;
    list.forEach((work) => {
      const cached = d.commute && d.commute[work.id];
      if (cached && cached.key === commuteKey(d, work)) return;
      const token = item.id + "|" + work.id + "|" + commuteKey(d, work);
      if (routeFailed.has(token) || routeQueue.some((r) => r.token === token)) return;
      routeQueue.push({ token, id: item.id, d, work });
    });
  });
  runRouteQueue();
}

async function runRouteQueue() {
  if (routeRunning) return;
  routeRunning = true;
  while (routeQueue.length) {
    const job = routeQueue.shift();
    try {
      const r = await routeDrive({ lat: job.d.lat, lng: job.d.lng }, job.work);
      if (!r) throw new Error("sem rota");
      const item = allItems.find((i) => i.id === job.id);
      const current = (item && item.data.commute) || job.d.commute || {};
      await updateDoc(doc(db, "properties", job.id), {
        commute: {
          ...current,
          [job.work.id]: { km: r.km, min: r.min, key: commuteKey(job.d, job.work) }
        }
      });
    } catch (err) {
      // Sem rota agora: registra pra não ficar tentando em loop nesta sessão.
      routeFailed.add(job.token);
      console.warn("rota indisponível", err);
    }
    await sleep(400);
  }
  routeRunning = false;
}

/* ---------- Geocodificação do formulário ---------- */

async function resolveFormGeo(address) {
  if (!address) {
    formGeo = null;
    return null;
  }
  if (formGeo && formGeo.address === address && isFinite(formGeo.lat)) return formGeo;
  const hit = await geocode(address);
  if (!hit) return null;
  formGeo = { address, lat: hit.lat, lng: hit.lng, display: hit.display };
  return formGeo;
}

geocodeBtn.addEventListener("click", async () => {
  const address = document.getElementById("address").value.trim();
  if (!address) {
    geoStatus.textContent = "Escreve o endereço primeiro.";
    return;
  }
  geocodeBtn.disabled = true;
  geoStatus.textContent = "Procurando…";
  try {
    const hit = await resolveFormGeo(address);
    geoStatus.textContent = hit
      ? "📍 " + hit.display
      : "Não achei esse endereço. Tenta incluir a cidade.";
    geoStatus.classList.toggle("ok", !!hit);
  } catch (err) {
    console.error(err);
    geoStatus.textContent = "Busca indisponível agora.";
    geoStatus.classList.remove("ok");
  } finally {
    geocodeBtn.disabled = false;
  }
});

/* ---------- Mapa ---------- */

let map = null;
let markerLayer = null;
let lastRendered = [];

// Uma promessa única: se o toggle e um snapshot pedirem o mapa ao mesmo tempo,
// os dois esperam a mesma inicialização em vez de criar dois mapas no container.
let mapPromise = null;

function ensureMap() {
  if (mapPromise) return mapPromise;
  mapPromise = (async () => {
    mapStatus.textContent = "Carregando o mapa…";
    const L = await loadLeaflet();
    map = L.map("map", { scrollWheelZoom: true }).setView([-23.5505, -46.6333], 11);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "&copy; OpenStreetMap"
    }).addTo(map);
    markerLayer = L.layerGroup().addTo(map);
    mapStatus.textContent = "";
    return L;
  })().catch((err) => {
    mapPromise = null; // deixa tentar de novo depois
    throw err;
  });
  return mapPromise;
}

function popupHtml(item) {
  const d = item.data;
  const lines = (item.distances || [])
    .map(
      (x) =>
        "<div>" +
        escapeHtml(x.work.label || "Trabalho") +
        ": " +
        (x.drive
          ? "🚗 " + formatKm(x.drive.km) + " · " + formatMin(x.drive.min)
          : "📏 " + formatKm(x.straight)) +
        "</div>"
    )
    .join("");
  return (
    '<div class="mo-popup">' +
    "<strong>" + escapeHtml(d.name) + "</strong>" +
    '<div class="mo-popup-sub">' + item.score + "/100" +
    (item.total ? " · " + money(item.total) + "/mês" : "") + "</div>" +
    lines +
    '<a href="https://www.google.com/maps/search/?api=1&query=' +
    d.lat + "," + d.lng +
    '" target="_blank" rel="noopener noreferrer">Abrir no Google Maps</a>' +
    "</div>"
  );
}

async function renderMap() {
  if (!mapVisible) return;
  let L;
  try {
    L = await ensureMap();
  } catch (err) {
    mapStatus.textContent = err.message || "Não deu pra carregar o mapa.";
    return;
  }

  markerLayer.clearLayers();
  const bounds = [];
  const medals = ["🥇", "🥈", "🥉"];

  let rank = 0;
  lastRendered.forEach((item) => {
    const d = item.data;
    const out = d.status === "descartado";
    const position = out ? null : rank++;
    const badge = out ? "🚫" : medals[position] || position + 1 + "º";
    if (!hasCoords(d)) return;

    const icon = L.divIcon({
      className: "mo-marker-wrap",
      html:
        '<div class="mo-marker' + (position === 0 ? " top" : "") + (out ? " out" : "") + '">' +
        '<span class="mo-marker-rank">' + badge + "</span>" +
        '<span class="mo-marker-score">' + item.score + "</span>" +
        "</div>",
      iconSize: [58, 26],
      iconAnchor: [29, 26]
    });
    L.marker([d.lat, d.lng], { icon, title: d.name })
      .bindPopup(popupHtml(item))
      .addTo(markerLayer);
    bounds.push([d.lat, d.lng]);
  });

  configuredWorks().forEach((work) => {
    const icon = L.divIcon({
      className: "mo-marker-wrap",
      html: '<div class="mo-marker work">💼 ' + escapeHtml(work.label || "Trabalho") + "</div>"
    });
    L.marker([work.lat, work.lng], { icon, title: work.label })
      .bindPopup("<strong>💼 " + escapeHtml(work.label || "Trabalho") + "</strong><br>" + escapeHtml(work.display || work.address || ""))
      .addTo(markerLayer);
    bounds.push([work.lat, work.lng]);
  });

  if (bounds.length > 1) map.fitBounds(bounds, { padding: [40, 40] });
  else if (bounds.length === 1) map.setView(bounds[0], 15);

  const semCoord = lastRendered.filter((i) => !hasCoords(i.data)).length;
  mapStatus.textContent = semCoord
    ? semCoord + (semCoord > 1 ? " imóveis sem coordenada" : " imóvel sem coordenada")
    : "";
  setTimeout(() => map.invalidateSize(), 60);
}

viewToggle.addEventListener("click", async () => {
  mapVisible = !mapVisible;
  mapPanel.hidden = !mapVisible;
  listEl.hidden = mapVisible;
  viewToggle.textContent = mapVisible ? "📋 Lista" : "🗺 Mapa";
  viewToggle.classList.toggle("on", mapVisible);
  if (mapVisible) await renderMap();
});

locateAllBtn.addEventListener("click", async () => {
  const pending = allItems.filter((i) => !hasCoords(i.data) && (i.data.address || "").trim());
  if (!pending.length) {
    mapStatus.textContent = "Todos já estão no mapa 🎉";
    return;
  }
  locateAllBtn.disabled = true;
  let ok = 0;
  for (const item of pending) {
    mapStatus.textContent = "Localizando " + item.data.name + "…";
    try {
      const hit = await geocode(item.data.address);
      if (hit) {
        await updateDoc(doc(db, "properties", item.id), {
          lat: hit.lat,
          lng: hit.lng,
          geoAddress: item.data.address,
          geoDisplay: hit.display
        });
        ok++;
      }
    } catch (err) {
      console.warn(err);
    }
    await sleep(1100);
  }
  mapStatus.textContent = ok + " de " + pending.length + " localizados.";
  locateAllBtn.disabled = false;
});

/* ---------- Configuração compartilhada (endereços de trabalho) ---------- */
onSnapshot(
  settingsRef,
  (snap) => {
    const data = snap && typeof snap.data === "function" ? snap.data() : null;
    works = data && Array.isArray(data.works) ? data.works : [];
    renderWorksRows();
    renderWeights();
    render();
    ensureRoutes();
  },
  (err) => console.warn("configuração indisponível", err)
);

/* ================= Salvar / editar ================= */

typeSelect.addEventListener("change", syncType);

function syncType() {
  const isPurchase = typeSelect.value === "compra";
  rentLabel.textContent = isPurchase ? "Parcela (R$/mês)" : "Aluguel (R$/mês)";
  purchaseRow.hidden = !isPurchase;
}

["rent", "condo", "iptu", "otherFees"].forEach((id) => {
  document.getElementById(id).addEventListener("input", updateTotalPreview);
});

function updateTotalPreview() {
  const total =
    parseNumber(document.getElementById("rent").value) +
    parseNumber(document.getElementById("condo").value) +
    parseNumber(document.getElementById("iptu").value) +
    parseNumber(document.getElementById("otherFees").value);
  totalPreview.textContent = total ? money(total) : "R$ 0";
}

function readForm() {
  return {
    name: document.getElementById("name").value.trim(),
    address: document.getElementById("address").value.trim(),
    url: document.getElementById("url").value.trim(),
    type: typeSelect.value,
    rent: parseNumber(document.getElementById("rent").value),
    purchasePrice: parseNumber(document.getElementById("purchasePrice").value),
    condo: parseNumber(document.getElementById("condo").value),
    iptu: parseNumber(document.getElementById("iptu").value),
    otherFees: parseNumber(document.getElementById("otherFees").value),
    area: parseNumber(document.getElementById("area").value),
    bedrooms: parseNumber(document.getElementById("bedrooms").value),
    bathrooms: parseNumber(document.getElementById("bathrooms").value),
    parking: parseNumber(document.getElementById("parking").value),
    features: Array.from(selected.features),
    payments: Array.from(selected.payments),
    paymentNotes: document.getElementById("paymentNotes").value.trim(),
    status: statusSelect.value,
    notes: document.getElementById("notes").value.trim(),
    guiRating: ratings.gui,
    laraRating: ratings.lara,
    locationRating: ratings.location,
    photos: photos.slice()
  };
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const data = readForm();

  if (!data.name) {
    formStatus.textContent = "Dá um apelido pro imóvel 😊";
    document.getElementById("name").focus();
    return;
  }

  submitBtn.disabled = true;

  // Resolve a coordenada do endereço (pro mapa e pra distância do trabalho).
  // Se a busca falhar, salva mesmo assim — o imóvel não pode se perder por isso.
  if (data.address) {
    formStatus.textContent = "Localizando o endereço…";
    try {
      const hit = await resolveFormGeo(data.address);
      if (hit) {
        data.lat = hit.lat;
        data.lng = hit.lng;
        data.geoAddress = hit.address;
        data.geoDisplay = hit.display;
      }
    } catch (err) {
      console.warn("geocodificação indisponível", err);
    }
  } else {
    data.lat = null;
    data.lng = null;
    data.geoAddress = "";
  }

  formStatus.textContent = "Salvando…";
  try {
    if (editingId) {
      await updateDoc(doc(db, "properties", editingId), {
        ...data,
        updatedAt: serverTimestamp()
      });
      formStatus.textContent = "Atualizado! ✨";
    } else {
      await addDoc(propertiesRef, {
        ...data,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      formStatus.textContent = "Salvo! 🎉";
    }
    resetForm();
    setTimeout(() => (formStatus.textContent = ""), 2200);
  } catch (err) {
    console.error(err);
    formStatus.textContent = "Não rolou salvar. Confere a conexão/regras do Firestore.";
  } finally {
    submitBtn.disabled = false;
  }
});

function resetForm() {
  form.reset();
  editingId = null;
  formGeo = null;
  geoStatus.textContent = "";
  geoStatus.classList.remove("ok");
  photos = [];
  renderPhotoStrip();
  selected.features.clear();
  selected.payments.clear();
  renderFeaturePicker();
  renderChipPicker(paymentChips, PAYMENTS, selected.payments);
  ratings.gui = 0;
  ratings.lara = 0;
  ratings.location = 0;
  paintScale(guiScale, 0, guiValue);
  paintScale(laraScale, 0, laraValue);
  paintScale(locationScale, 0, locationValue);
  formTitle.textContent = "Novo imóvel";
  submitBtn.textContent = "Salvar imóvel 🏡";
  cancelEditBtn.hidden = true;
  syncType();
  updateTotalPreview();
}

cancelEditBtn.addEventListener("click", () => {
  resetForm();
  formStatus.textContent = "";
});

function startEdit(id, d) {
  editingId = id;
  document.getElementById("name").value = d.name || "";
  document.getElementById("address").value = d.address || "";
  document.getElementById("url").value = d.url || "";
  typeSelect.value = d.type === "compra" ? "compra" : "aluguel";
  document.getElementById("rent").value = d.rent || "";
  document.getElementById("purchasePrice").value = d.purchasePrice || "";
  document.getElementById("condo").value = d.condo || "";
  document.getElementById("iptu").value = d.iptu || "";
  document.getElementById("otherFees").value = d.otherFees || "";
  document.getElementById("area").value = d.area || "";
  document.getElementById("bedrooms").value = d.bedrooms || "";
  document.getElementById("bathrooms").value = d.bathrooms || "";
  document.getElementById("parking").value = d.parking || "";
  document.getElementById("paymentNotes").value = d.paymentNotes || "";
  document.getElementById("notes").value = d.notes || "";
  statusSelect.value = d.status || STATUSES[0].id;

  selected.features = new Set(Array.isArray(d.features) ? d.features : []);
  selected.payments = new Set(Array.isArray(d.payments) ? d.payments : []);
  (Array.isArray(d.features) ? d.features : []).forEach((f) => {
    if (!FEATURES.includes(f) && !customFeatures.includes(f)) customFeatures.push(f);
  });
  renderFeaturePicker();
  renderChipPicker(paymentChips, PAYMENTS, selected.payments);

  ratings.gui = d.guiRating || 0;
  ratings.lara = d.laraRating || 0;
  ratings.location = d.locationRating || 0;
  paintScale(guiScale, ratings.gui, guiValue);
  paintScale(laraScale, ratings.lara, laraValue);
  paintScale(locationScale, ratings.location, locationValue);

  photos = Array.isArray(d.photos) ? d.photos.slice() : [];
  renderPhotoStrip();

  // Reaproveita a coordenada já salva enquanto o endereço não mudar.
  formGeo = hasCoords(d)
    ? { address: d.geoAddress || d.address || "", lat: d.lat, lng: d.lng, display: d.geoDisplay || "" }
    : null;
  geoStatus.textContent = formGeo ? "📍 " + (formGeo.display || "coordenada salva") : "";
  geoStatus.classList.toggle("ok", !!formGeo);

  formTitle.textContent = "Editando imóvel";
  submitBtn.textContent = "Salvar alterações ✨";
  cancelEditBtn.hidden = false;
  syncType();
  updateTotalPreview();
  formStatus.textContent = "";
  document.querySelector(".mo-form-panel").scrollIntoView({ behavior: "smooth", block: "start" });
}

/* ================= Render da lista ================= */

function chipsHtml(list, extraClass) {
  if (!Array.isArray(list) || !list.length) return "";
  return (
    '<div class="mo-chips ' + extraClass + '">' +
    list.map((c) => '<span class="mo-chip">' + escapeHtml(c) + "</span>").join("") +
    "</div>"
  );
}

function distancesHtml(item) {
  if (!item.distances || !item.distances.length) {
    if (configuredWorks().length && !hasCoords(item.data) && (item.data.address || "").trim()) {
      return '<p class="mo-commute-none">📍 sem coordenada — abra o mapa e toque em “Localizar os que faltam”</p>';
    }
    return "";
  }
  return (
    '<div class="mo-commute">' +
    item.distances
      .map(
        (x) =>
          '<div class="mo-commute-row"><span>' +
          escapeHtml(x.work.label || "Trabalho") +
          "</span><b>" +
          (x.drive
            ? "🚗 " + formatKm(x.drive.km) + " · " + formatMin(x.drive.min)
            : "📏 " + formatKm(x.straight) + " reto")
          + "</b></div>"
      )
      .join("") +
    "</div>"
  );
}

function barsHtml(parts) {
  return (
    '<div class="mo-bars">' +
    activeWeightDefs()
      .filter((w) => weights[w.id] > 0)
      .map((w) => {
        const value = parts[w.id];
        return (
          '<div class="mo-bar-row" title="' +
          escapeHtml(w.label) +
          ": " +
          value.toFixed(1) +
          '/10">' +
          '<span class="mo-bar-label">' +
          escapeHtml(w.short) +
          "</span>" +
          '<span class="mo-bar"><i style="width:' +
          Math.max(2, Math.round(value * 10)) +
          '%"></i></span>' +
          "</div>"
        );
      })
      .join("") +
    "</div>"
  );
}

function renderCard(item, rankIndex) {
  const d = item.data;
  const st = statusInfo(d.status);
  const card = document.createElement("article");
  card.className = "mo-card status-" + st.id;
  if (rankIndex === 0) card.classList.add("is-top");
  if (d.status === "descartado") card.classList.add("is-out");

  const medals = ["🥇", "🥈", "🥉"];
  const rankBadge =
    rankIndex != null && d.status !== "descartado"
      ? '<div class="mo-rank">' +
        (medals[rankIndex] || rankIndex + 1 + "º") +
        "</div>"
      : "";

  const photoList = Array.isArray(d.photos) ? d.photos : [];
  const cover = photoList.length
    ? '<img class="mo-cover" src="' + photoList[0] + '" alt="' + escapeHtml(d.name) + '" />'
    : '<div class="mo-cover no-photo">🏢</div>';
  const photoCount =
    photoList.length > 1 ? '<span class="mo-photo-count">+' + (photoList.length - 1) + "</span>" : "";

  const total = item.total;
  const pricePerM2 = total && parseNumber(d.area) ? total / parseNumber(d.area) : 0;

  const specs = [
    parseNumber(d.bedrooms) ? "🛏 " + parseNumber(d.bedrooms) : "",
    parseNumber(d.bathrooms) ? "🚿 " + parseNumber(d.bathrooms) : "",
    parseNumber(d.parking) ? "🚗 " + parseNumber(d.parking) : "",
    parseNumber(d.area) ? "📐 " + parseNumber(d.area) + " m²" : ""
  ]
    .filter(Boolean)
    .join(" · ");

  const moneyRows = [
    { label: d.type === "compra" ? "Parcela" : "Aluguel", value: parseNumber(d.rent) },
    { label: "Condomínio", value: parseNumber(d.condo) },
    { label: "IPTU", value: parseNumber(d.iptu) },
    { label: "Outras", value: parseNumber(d.otherFees) }
  ]
    .filter((r) => r.value > 0)
    .map((r) => "<div><span>" + r.label + "</span><b>" + money(r.value) + "</b></div>")
    .join("");

  card.innerHTML =
    rankBadge +
    '<div class="mo-cover-wrap">' + cover + photoCount + "</div>" +
    '<div class="mo-card-body">' +
      '<div class="mo-card-head">' +
        '<div class="mo-title-wrap">' +
          "<h3>" + escapeHtml(d.name) + "</h3>" +
          (d.address ? '<p class="mo-address">📍 ' + escapeHtml(d.address) + "</p>" : "") +
        "</div>" +
        '<div class="mo-score" title="Nota geral calculada com os pesos do ranking">' +
          "<b>" + item.score + "</b><span>/100</span>" +
        "</div>" +
      "</div>" +

      '<span class="mo-status-tag">' + st.emoji + " " + escapeHtml(st.label) + "</span>" +

      (moneyRows
        ? '<div class="mo-money">' +
          moneyRows +
          '<div class="mo-money-total"><span>Total/mês</span><b>' + money(total) + "</b></div>" +
          "</div>"
        : "") +

      (specs ? '<p class="mo-specs">' + specs +
        (pricePerM2 ? ' <span class="mo-perm2">· ' + money(pricePerM2) + "/m²</span>" : "") +
        "</p>" : "") +

      distancesHtml(item) +

      '<div class="mo-ratings">' +
        '<span class="who gui">Gui <b>' + (d.guiRating || "–") + "</b></span>" +
        '<span class="who lara">Lara <b>' + (d.laraRating || "–") + "</b></span>" +
        '<span class="who local">Local <b>' + (d.locationRating || "–") + "</b></span>" +
      "</div>" +

      barsHtml(item.parts) +

      chipsHtml(d.features, "feat") +
      chipsHtml(d.payments, "pay") +
      (d.paymentNotes ? '<p class="mo-pay-notes">💳 ' + escapeHtml(d.paymentNotes) + "</p>" : "") +
      (d.notes ? '<p class="mo-notes">' + escapeHtml(d.notes) + "</p>" : "") +

      '<div class="mo-card-foot"></div>' +
    "</div>";

  // Foto → lightbox (com as demais fotos navegáveis por clique/setas).
  const coverEl = card.querySelector("img.mo-cover");
  if (coverEl) coverEl.addEventListener("click", () => openLightbox(photoList, 0));

  const foot = card.querySelector(".mo-card-foot");

  const statusPicker = document.createElement("select");
  statusPicker.className = "mo-status-select";
  statusPicker.title = "Mudar o status";
  STATUSES.forEach((s) => {
    const opt = document.createElement("option");
    opt.value = s.id;
    opt.textContent = s.emoji + " " + s.label;
    statusPicker.appendChild(opt);
  });
  statusPicker.value = st.id;
  statusPicker.addEventListener("change", async () => {
    try {
      await updateDoc(doc(db, "properties", item.id), {
        status: statusPicker.value,
        updatedAt: serverTimestamp()
      });
    } catch (err) {
      console.error(err);
      alert("Não deu pra mudar o status.");
    }
  });
  foot.appendChild(statusPicker);

  if (d.url) {
    const link = document.createElement("a");
    link.className = "mo-foot-btn";
    link.href = d.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = "🔗 Anúncio";
    foot.appendChild(link);
  }

  const editBtn = document.createElement("button");
  editBtn.type = "button";
  editBtn.className = "mo-foot-btn";
  editBtn.textContent = "✏️ Editar";
  editBtn.addEventListener("click", () => startEdit(item.id, d));
  foot.appendChild(editBtn);

  const delBtn = document.createElement("button");
  delBtn.type = "button";
  delBtn.className = "mo-foot-btn danger";
  delBtn.textContent = "🗑";
  delBtn.title = "Remover";
  delBtn.addEventListener("click", async () => {
    if (!confirm("Remover “" + d.name + "” da lista?")) return;
    try {
      await deleteDoc(doc(db, "properties", item.id));
      if (editingId === item.id) resetForm();
    } catch (err) {
      console.error(err);
      alert("Não deu pra remover.");
    }
  });
  foot.appendChild(delBtn);

  return card;
}

function renderHighlights(items) {
  const pool = items.filter((i) => i.data.status !== "descartado");
  if (pool.length < 2) {
    highlightsEl.hidden = true;
    return;
  }

  const best = pool.reduce((a, b) => (b.score > a.score ? b : a));
  const withPrice = pool.filter((i) => i.total > 0);
  const cheapest = withPrice.length
    ? withPrice.reduce((a, b) => (b.total < a.total ? b : a))
    : null;
  const withArea = pool.filter((i) => parseNumber(i.data.area) > 0);
  const biggest = withArea.length
    ? withArea.reduce((a, b) => (parseNumber(b.data.area) > parseNumber(a.data.area) ? b : a))
    : null;
  const withLocal = pool.filter((i) => i.data.locationRating > 0);
  const bestLocal = withLocal.length
    ? withLocal.reduce((a, b) => (b.data.locationRating > a.data.locationRating ? b : a))
    : null;

  const cards = [
    { icon: "🏆", label: "Melhor no geral", name: best.data.name, extra: best.score + "/100" },
    cheapest && {
      icon: "💸",
      label: "Mais barato",
      name: cheapest.data.name,
      extra: money(cheapest.total) + "/mês"
    },
    biggest && {
      icon: "📐",
      label: "Maior",
      name: biggest.data.name,
      extra: parseNumber(biggest.data.area) + " m²"
    },
    bestLocal && {
      icon: "📍",
      label: "Melhor localização",
      name: bestLocal.data.name,
      extra: bestLocal.data.locationRating + "/10"
    }
  ].filter(Boolean);

  highlightsEl.innerHTML = cards
    .map(
      (c) =>
        '<div class="mo-highlight">' +
        '<span class="mo-hl-icon">' + c.icon + "</span>" +
        '<span class="mo-hl-label">' + c.label + "</span>" +
        '<strong class="mo-hl-name">' + escapeHtml(c.name) + "</strong>" +
        '<span class="mo-hl-extra">' + escapeHtml(c.extra) + "</span>" +
        "</div>"
    )
    .join("");
  highlightsEl.hidden = false;
}

function render() {
  computeScores(allItems);

  const filter = filterStatus.value;
  let items = allItems.filter((i) => {
    const status = i.data.status || STATUSES[0].id;
    if (filter === "ativos") return status !== "descartado";
    if (filter === "todos") return true;
    return status === filter;
  });

  const sort = sortBy.value;
  items.sort((a, b) => {
    if (sort === "price") {
      if (!a.total) return 1;
      if (!b.total) return -1;
      return a.total - b.total;
    }
    if (sort === "area") return parseNumber(b.data.area) - parseNumber(a.data.area);
    if (sort === "couple") return b.couple - a.couple;
    if (sort === "location") return (b.data.locationRating || 0) - (a.data.locationRating || 0);
    if (sort === "recent") {
      const at = a.data.createdAt && a.data.createdAt.seconds ? a.data.createdAt.seconds : 0;
      const bt = b.data.createdAt && b.data.createdAt.seconds ? b.data.createdAt.seconds : 0;
      return bt - at;
    }
    return b.score - a.score;
  });

  // Descartados sempre no fim.
  items.sort((a, b) => {
    const ad = a.data.status === "descartado" ? 1 : 0;
    const bd = b.data.status === "descartado" ? 1 : 0;
    return ad - bd;
  });

  lastRendered = items;
  listEl.innerHTML = "";
  if (!items.length) {
    emptyState.hidden = false;
    emptyState.textContent = allItems.length
      ? "Nenhum imóvel com esse filtro."
      : "Nenhum imóvel ainda. Bora achar o cantinho de vocês? 🏡💞";
    highlightsEl.hidden = true;
    if (mapVisible) renderMap();
    return;
  }
  emptyState.hidden = true;

  let rank = 0;
  items.forEach((item) => {
    const isOut = item.data.status === "descartado";
    listEl.appendChild(renderCard(item, isOut ? null : rank));
    if (!isOut) rank++;
  });

  renderHighlights(allItems);
  if (mapVisible) renderMap();
}

sortBy.addEventListener("change", render);
filterStatus.addEventListener("change", render);

/* ================= Firestore em tempo real ================= */

const q = query(propertiesRef, orderBy("createdAt", "desc"));
onSnapshot(
  q,
  (snap) => {
    allItems = snap.docs.map((docSnap) => ({ id: docSnap.id, data: docSnap.data() }));
    render();
    ensureRoutes();
  },
  (err) => {
    console.error(err);
    listEl.innerHTML = "";
    highlightsEl.hidden = true;
    emptyState.hidden = false;
    emptyState.innerHTML =
      "Não deu pra carregar os imóveis. 😕<br /><small>Verifique as regras do Firestore (coleção <code>properties</code> liberada).</small>";
  }
);

syncType();
updateTotalPreview();
renderWorksRows();

/* ================= Pré-preenchimento vindo do coletor de anúncios ================= */

// O userscript do Tampermonkey (tools/moving-out-scraper.user.js) lê o anúncio
// da imobiliária e abre esta página já com os dados. Dois caminhos:
//   • "#mo=<base64url do JSON>"  — anúncio sem foto, cabe na própria URL;
//   • "#mo=wait"                 — com fotos: a URL não aguenta as imagens,
//                                  então elas chegam por postMessage da aba do anúncio.
// Nada é salvo automaticamente: o formulário só fica preenchido esperando revisão.

function setFieldValue(id, value) {
  const el = document.getElementById(id);
  if (!el || value == null || value === "" || value === 0) return;
  el.value = String(value);
}

function applyPrefill(data) {
  if (!data || typeof data !== "object") return;

  resetForm();

  setFieldValue("name", data.name);
  setFieldValue("address", data.address);
  setFieldValue("url", data.url);
  setFieldValue("rent", data.rent);
  setFieldValue("purchasePrice", data.purchasePrice);
  setFieldValue("condo", data.condo);
  setFieldValue("iptu", data.iptu);
  setFieldValue("otherFees", data.otherFees);
  setFieldValue("area", data.area);
  setFieldValue("bedrooms", data.bedrooms);
  setFieldValue("bathrooms", data.bathrooms);
  setFieldValue("parking", data.parking);
  setFieldValue("paymentNotes", data.paymentNotes);
  setFieldValue("notes", data.notes);

  typeSelect.value = data.type === "compra" ? "compra" : "aluguel";

  (Array.isArray(data.features) ? data.features : []).forEach((f) => {
    const label = String(f).trim();
    if (!label) return;
    if (!FEATURES.includes(label) && !customFeatures.includes(label)) customFeatures.push(label);
    selected.features.add(label);
  });
  (Array.isArray(data.payments) ? data.payments : []).forEach((p) => {
    if (PAYMENTS.includes(p)) selected.payments.add(p);
  });
  renderFeaturePicker();
  renderChipPicker(paymentChips, PAYMENTS, selected.payments);

  addPrefillPhotos(data.photos);

  syncType();
  updateTotalPreview();
  formTitle.textContent = "Novo imóvel (do anúncio)";
  formStatus.textContent = "Peguei do anúncio ✨ Confere e completa o que faltou.";
  document.querySelector(".mo-form-panel").scrollIntoView({ behavior: "smooth", block: "start" });
}

// As fotos já vêm comprimidas pelo coletor, mas o orçamento do Firestore
// continua valendo aqui — melhor cortar do que falhar na hora de salvar.
function addPrefillPhotos(list) {
  if (!Array.isArray(list)) return;
  let ignored = 0;
  list.forEach((src) => {
    if (typeof src !== "string" || !src.startsWith("data:image/")) return;
    if (photos.length >= MAX_PHOTOS || photosSize() + src.length > PHOTO_BUDGET) {
      ignored++;
      return;
    }
    photos.push(src);
  });
  renderPhotoStrip();
  if (ignored) formStatus.textContent = ignored + " foto(s) ficaram de fora por limite de tamanho.";
}

(function initPrefill() {
  const match = /^#mo=(.*)$/.exec(location.hash);
  if (!match) return;
  const token = match[1];
  // Limpa a hash pra um F5 não repetir o preenchimento.
  history.replaceState(null, "", location.pathname + location.search);

  if (token === "wait") {
    if (!window.opener) return;
    window.addEventListener("message", (e) => {
      // Só aceita da aba que abriu esta — o conteúdo vira formulário, não dado salvo.
      if (e.source !== window.opener) return;
      if (!e.data || e.data.source !== "moving-out-scraper") return;
      applyPrefill(e.data.payload);
      window.opener.postMessage({ source: "moving-out-site", ok: true }, "*");
    });
    formStatus.textContent = "Recebendo o anúncio…";
    window.opener.postMessage({ source: "moving-out-site", ready: true }, "*");
    return;
  }

  try {
    const bin = atob(token.replace(/-/g, "+").replace(/_/g, "/"));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    applyPrefill(JSON.parse(new TextDecoder().decode(bytes)));
  } catch (err) {
    console.warn("prefill inválido", err);
  }
})();
