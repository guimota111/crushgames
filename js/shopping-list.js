import { db } from "./firebase-config.js";
import {
  collection,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  onSnapshot,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const itemsRef = collection(db, "shoppingList");

/* ---------- Categorias ---------- */
const CATEGORIES = [
  { id: "hortifruti", label: "Hortifrúti", icon: "🥦" },
  { id: "padaria", label: "Padaria", icon: "🥐" },
  { id: "carnes", label: "Carnes", icon: "🥩" },
  { id: "mercearia", label: "Mercearia", icon: "🍝" },
  { id: "bebidas", label: "Bebidas", icon: "🥤" },
  { id: "limpeza", label: "Limpeza", icon: "🧽" },
  { id: "higiene", label: "Higiene", icon: "🧴" },
  { id: "outros", label: "Outros", icon: "🛒" }
];
const CAT_BY_ID = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));
const DEFAULT_CAT = "outros";

function catOf(id) {
  return CAT_BY_ID[id] || CAT_BY_ID[DEFAULT_CAT];
}

/* ---------- Elementos ---------- */
const form = document.getElementById("addForm");
const nameInput = document.getElementById("itemName");
const qtyInput = document.getElementById("itemQty");
const addBtn = document.getElementById("addBtn");
const catPicker = document.getElementById("catPicker");
const listEl = document.getElementById("list");
const emptyState = document.getElementById("emptyState");
const counter = document.getElementById("counter");
const syncDot = document.getElementById("syncDot");
const syncText = document.getElementById("syncText");
const clearDoneBtn = document.getElementById("clearDoneBtn");
const clearAllBtn = document.getElementById("clearAllBtn");

let selectedCat = localStorage.getItem("sl-cat") || DEFAULT_CAT;
let items = [];
let editingId = null;

/* ---------- Seletor de categoria ---------- */
CATEGORIES.forEach((cat) => {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "sl-cat-btn" + (cat.id === selectedCat ? " on" : "");
  btn.dataset.cat = cat.id;
  btn.innerHTML = '<span aria-hidden="true">' + cat.icon + "</span>" + cat.label;
  btn.addEventListener("click", () => {
    selectedCat = cat.id;
    localStorage.setItem("sl-cat", cat.id);
    catPicker.querySelectorAll(".sl-cat-btn").forEach((el) => {
      el.classList.toggle("on", el.dataset.cat === cat.id);
    });
  });
  catPicker.appendChild(btn);
});

/* ---------- Adicionar ---------- */
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = nameInput.value.trim();
  if (!name) {
    nameInput.focus();
    return;
  }
  const qty = qtyInput.value.trim();

  nameInput.value = "";
  qtyInput.value = "";
  nameInput.focus();

  try {
    await addDoc(itemsRef, {
      name,
      qty,
      category: selectedCat,
      done: false,
      createdAt: serverTimestamp()
    });
  } catch (err) {
    console.error(err);
    setSync("erro", "Não deu pra salvar o item 😕");
    nameInput.value = name;
    qtyInput.value = qty;
  }
});

/* ---------- Ações nos itens ---------- */
async function toggleItem(id, done) {
  try {
    await updateDoc(doc(db, "shoppingList", id), { done: !done });
  } catch (err) {
    console.error(err);
    setSync("erro", "Não deu pra atualizar o item 😕");
  }
}

async function removeItem(id) {
  try {
    await deleteDoc(doc(db, "shoppingList", id));
  } catch (err) {
    console.error(err);
    setSync("erro", "Não deu pra remover o item 😕");
  }
}

async function renameItem(id, name, qty) {
  try {
    await updateDoc(doc(db, "shoppingList", id), { name, qty });
  } catch (err) {
    console.error(err);
    setSync("erro", "Não deu pra editar o item 😕");
  }
}

async function removeMany(docs) {
  try {
    await Promise.all(docs.map((it) => deleteDoc(doc(db, "shoppingList", it.id))));
  } catch (err) {
    console.error(err);
    setSync("erro", "Não deu pra limpar a lista 😕");
  }
}

clearDoneBtn.addEventListener("click", () => {
  const done = items.filter((it) => it.done);
  if (!done.length) return;
  if (confirm("Remover os " + done.length + " itens riscados?")) removeMany(done);
});

clearAllBtn.addEventListener("click", () => {
  if (!items.length) return;
  if (confirm("Apagar a lista inteira?")) removeMany(items.slice());
});

/* ---------- Render ---------- */
function sortKey(item) {
  const ts = item.createdAt;
  return ts && ts.seconds ? ts.seconds * 1000 + Math.floor((ts.nanoseconds || 0) / 1e6) : Infinity;
}

function buildRow(item) {
  const row = document.createElement("div");
  row.className = "sl-item" + (item.done ? " done" : "");

  const check = document.createElement("button");
  check.type = "button";
  check.className = "sl-check";
  check.setAttribute("aria-pressed", String(!!item.done));
  check.setAttribute("aria-label", (item.done ? "Desmarcar " : "Riscar ") + item.name);
  check.textContent = item.done ? "✓" : "";
  check.addEventListener("click", () => toggleItem(item.id, item.done));

  const text = document.createElement("button");
  text.type = "button";
  text.className = "sl-text";
  const nameSpan = document.createElement("span");
  nameSpan.className = "sl-name";
  nameSpan.textContent = item.name;
  text.appendChild(nameSpan);
  if (item.qty) {
    const qtySpan = document.createElement("span");
    qtySpan.className = "sl-qty-tag";
    qtySpan.textContent = item.qty;
    text.appendChild(qtySpan);
  }
  text.addEventListener("click", () => toggleItem(item.id, item.done));

  const edit = document.createElement("button");
  edit.type = "button";
  edit.className = "sl-icon-btn";
  edit.title = "Editar";
  edit.setAttribute("aria-label", "Editar " + item.name);
  edit.textContent = "✎";
  edit.addEventListener("click", () => {
    editingId = item.id;
    render();
  });

  const del = document.createElement("button");
  del.type = "button";
  del.className = "sl-icon-btn danger";
  del.title = "Remover";
  del.setAttribute("aria-label", "Remover " + item.name);
  del.textContent = "×";
  del.addEventListener("click", () => removeItem(item.id));

  row.append(check, text, edit, del);
  return row;
}

function buildEditRow(item) {
  const row = document.createElement("form");
  row.className = "sl-item editing";

  const name = document.createElement("input");
  name.className = "sl-input";
  name.type = "text";
  name.value = item.name;
  name.maxLength = 60;

  const qty = document.createElement("input");
  qty.className = "sl-qty";
  qty.type = "text";
  qty.value = item.qty || "";
  qty.maxLength = 10;
  qty.placeholder = "Qtd";

  const save = document.createElement("button");
  save.type = "submit";
  save.className = "sl-icon-btn ok";
  save.textContent = "✓";
  save.setAttribute("aria-label", "Salvar");

  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "sl-icon-btn";
  cancel.textContent = "×";
  cancel.setAttribute("aria-label", "Cancelar edição");
  cancel.addEventListener("click", () => {
    editingId = null;
    render();
  });

  row.addEventListener("submit", (e) => {
    e.preventDefault();
    const newName = name.value.trim();
    if (!newName) {
      name.focus();
      return;
    }
    editingId = null;
    renameItem(item.id, newName, qty.value.trim());
    render();
  });

  row.append(name, qty, save, cancel);
  setTimeout(() => name.focus(), 0);
  return row;
}

function render() {
  listEl.innerHTML = "";

  const pending = items.filter((it) => !it.done);
  const done = items.filter((it) => it.done);

  counter.textContent = items.length
    ? pending.length + " pra pegar · " + done.length + " no carrinho"
    : "";
  emptyState.hidden = items.length > 0;
  clearDoneBtn.disabled = !done.length;
  clearAllBtn.disabled = !items.length;

  CATEGORIES.forEach((cat) => {
    const group = pending.filter((it) => (CAT_BY_ID[it.category] ? it.category : DEFAULT_CAT) === cat.id);
    if (!group.length) return;

    const section = document.createElement("section");
    section.className = "sl-group";
    const head = document.createElement("h2");
    head.className = "sl-group-head";
    head.innerHTML =
      '<span aria-hidden="true">' + cat.icon + "</span>" + cat.label +
      '<span class="sl-group-count">' + group.length + "</span>";
    section.appendChild(head);
    group.forEach((it) => section.appendChild(it.id === editingId ? buildEditRow(it) : buildRow(it)));
    listEl.appendChild(section);
  });

  if (done.length) {
    const section = document.createElement("section");
    section.className = "sl-group done-group";
    const head = document.createElement("h2");
    head.className = "sl-group-head";
    head.innerHTML =
      '<span aria-hidden="true">✅</span>No carrinho' +
      '<span class="sl-group-count">' + done.length + "</span>";
    section.appendChild(head);
    done.forEach((it) => section.appendChild(it.id === editingId ? buildEditRow(it) : buildRow(it)));
    listEl.appendChild(section);
  }
}

/* ---------- Status de sincronização ---------- */
function setSync(state, text) {
  syncDot.className = "sl-dot " + state;
  syncText.textContent = text;
}

/* ---------- Escuta em tempo real ---------- */
onSnapshot(
  itemsRef,
  { includeMetadataChanges: true },
  (snap) => {
    items = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => sortKey(a) - sortKey(b));

    if (editingId && !items.some((it) => it.id === editingId)) editingId = null;

    setSync(
      snap.metadata.fromCache ? "offline" : "live",
      snap.metadata.fromCache ? "Offline — sincroniza ao voltar" : "Sincronizado ao vivo"
    );
    render();
  },
  (err) => {
    console.error(err);
    setSync("erro", "Sem conexão com o Firestore. Confere as regras.");
  }
);

