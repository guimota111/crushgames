import { db } from "./firebase-config.js";
import {
  collection,
  addDoc,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  orderBy,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const ratingsRef = collection(db, "foodRatings");

/* ---------- Elementos ---------- */
const form = document.getElementById("ratingForm");
const restaurantInput = document.getElementById("restaurant");
const foodInput = document.getElementById("food");
const photoInput = document.getElementById("photo");
const photoPreview = document.getElementById("photoPreview");
const photoPlaceholder = document.getElementById("photoPlaceholder");
const submitBtn = document.getElementById("submitBtn");
const formStatus = document.getElementById("formStatus");
const gallery = document.getElementById("gallery");
const emptyState = document.getElementById("emptyState");

let photoDataUrl = "";
const pickerRatings = { lara: 0, gui: 0 };

/* ---------- Estrelas do formulário ---------- */
function buildStarPicker(container, who) {
  container.innerHTML = "";
  for (let i = 1; i <= 5; i++) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "star";
    btn.dataset.value = String(i);
    btn.setAttribute("aria-label", i + " estrela" + (i > 1 ? "s" : ""));
    btn.textContent = "★";
    btn.addEventListener("click", () => {
      pickerRatings[who] = i;
      paintStars(container, i);
    });
    container.appendChild(btn);
  }
}

function paintStars(container, value) {
  container.querySelectorAll(".star").forEach((el) => {
    el.classList.toggle("on", Number(el.dataset.value) <= value);
  });
}

const laraPicker = document.getElementById("laraStars");
const guiPicker = document.getElementById("guiStars");
buildStarPicker(laraPicker, "lara");
buildStarPicker(guiPicker, "gui");

/* ---------- Foto: compressão no navegador ---------- */
function compressImage(file, maxSize = 1000, quality = 0.72) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Não deu pra ler o arquivo."));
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

photoInput.addEventListener("change", async () => {
  const file = photoInput.files && photoInput.files[0];
  if (!file) return;
  formStatus.textContent = "Preparando a foto…";
  try {
    photoDataUrl = await compressImage(file);
    photoPreview.src = photoDataUrl;
    photoPreview.hidden = false;
    photoPlaceholder.hidden = true;
    formStatus.textContent = "";
  } catch (err) {
    formStatus.textContent = err.message || "Erro ao carregar a foto.";
  }
});

/* ---------- Salvar ---------- */
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const restaurant = restaurantInput.value.trim();
  if (!restaurant) {
    formStatus.textContent = "Escreve o nome da lanchonete 😊";
    restaurantInput.focus();
    return;
  }
  if (!pickerRatings.lara && !pickerRatings.gui) {
    formStatus.textContent = "Dá pelo menos uma nota 💞";
    return;
  }

  submitBtn.disabled = true;
  formStatus.textContent = "Salvando…";
  try {
    await addDoc(ratingsRef, {
      restaurant,
      food: foodInput.value.trim(),
      photo: photoDataUrl || "",
      laraRating: pickerRatings.lara,
      guiRating: pickerRatings.gui,
      createdAt: serverTimestamp()
    });
    resetForm();
    formStatus.textContent = "Salvo! 🎉";
    setTimeout(() => (formStatus.textContent = ""), 2000);
  } catch (err) {
    console.error(err);
    formStatus.textContent = "Não rolou salvar. Confere a conexão/regras do Firestore.";
  } finally {
    submitBtn.disabled = false;
  }
});

function resetForm() {
  form.reset();
  photoDataUrl = "";
  photoPreview.hidden = true;
  photoPreview.src = "";
  photoPlaceholder.hidden = false;
  pickerRatings.lara = 0;
  pickerRatings.gui = 0;
  paintStars(laraPicker, 0);
  paintStars(guiPicker, 0);
}

/* ---------- Render da galeria ---------- */
function starsRow(value, extraClass) {
  let out = "";
  for (let i = 1; i <= 5; i++) {
    out += '<span class="s' + (i <= value ? " on" : "") + '">★</span>';
  }
  return '<div class="stars-display ' + extraClass + '">' + out + "</div>";
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str == null ? "" : String(str);
  return div.innerHTML;
}

function formatDate(ts) {
  if (!ts || !ts.toDate) return "";
  return ts.toDate().toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "short",
    year: "numeric"
  });
}

function renderCard(id, data) {
  const ratings = [data.laraRating, data.guiRating].filter((n) => n > 0);
  const avg = ratings.length
    ? (ratings.reduce((a, b) => a + b, 0) / ratings.length).toFixed(1)
    : "–";

  const card = document.createElement("article");
  card.className = "food-card";

  const photo = data.photo
    ? '<img class="food-photo" src="' + data.photo + '" alt="' + escapeHtml(data.restaurant) + '" />'
    : '<div class="food-photo no-photo">🍽️</div>';

  card.innerHTML =
    photo +
    '<div class="food-body">' +
    '<div class="food-head">' +
    '<h3>' + escapeHtml(data.restaurant) + "</h3>" +
    (data.food ? '<p class="food-name">' + escapeHtml(data.food) + "</p>" : "") +
    "</div>" +
    '<div class="rating-lines">' +
    '<div class="rating-line"><span class="who lara">Lara</span>' + starsRow(data.laraRating, "lara") + "</div>" +
    '<div class="rating-line"><span class="who gui">Gui</span>' + starsRow(data.guiRating, "gui") + "</div>" +
    "</div>" +
    '<div class="food-foot">' +
    '<span class="avg">Média <strong>' + avg + "</strong> ★</span>" +
    '<span class="date">' + formatDate(data.createdAt) + "</span>" +
    "</div>" +
    "</div>";

  const delBtn = document.createElement("button");
  delBtn.className = "del-btn";
  delBtn.title = "Remover";
  delBtn.setAttribute("aria-label", "Remover");
  delBtn.textContent = "×";
  delBtn.addEventListener("click", async () => {
    if (confirm("Remover essa avaliação?")) {
      try {
        await deleteDoc(doc(db, "foodRatings", id));
      } catch (err) {
        console.error(err);
        alert("Não deu pra remover.");
      }
    }
  });
  card.appendChild(delBtn);

  return card;
}

/* ---------- Escuta em tempo real ---------- */
const q = query(ratingsRef, orderBy("createdAt", "desc"));
onSnapshot(
  q,
  (snap) => {
    gallery.innerHTML = "";
    if (snap.empty) {
      emptyState.hidden = false;
      return;
    }
    emptyState.hidden = true;
    snap.forEach((docSnap) => {
      gallery.appendChild(renderCard(docSnap.id, docSnap.data()));
    });
  },
  (err) => {
    console.error(err);
    emptyState.hidden = false;
    emptyState.innerHTML =
      "Não deu pra carregar as avaliações. 😕<br /><small>Verifique as regras do Firestore (leitura/escrita liberadas).</small>";
  }
);
