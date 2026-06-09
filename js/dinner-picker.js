(function () {
  "use strict";

  var STORAGE_KEY = "crushgames.dinnerPicker.options";

  var DEFAULT_OPTIONS = [
    "Pizza",
    "Hambúrguer",
    "Sushi",
    "Pastel",
    "Salada",
    "Poke",
    "Lara escolhe",
    "Guilherme escolhe",
    "Se virar em casa",
    "Diferentona",
    "Comida chinesa",
    "Massas",
    "Mexicana"
  ];

  // Pleasant rotating palette for the wheel slices.
  var PALETTE = [
    "#ff5d8f", "#ff9f68", "#ffd36e", "#7ed957", "#4ecdc4",
    "#5aa9ff", "#7c5cff", "#c77dff", "#ff7eb3", "#ffb86b",
    "#9bde6b", "#56c6c0", "#8a8cff"
  ];

  var canvas = document.getElementById("wheel");
  var ctx = canvas.getContext("2d");
  var spinBtn = document.getElementById("spinBtn");
  var resultEl = document.getElementById("result");
  var listEl = document.getElementById("optionsList");
  var addForm = document.getElementById("addForm");
  var newInput = document.getElementById("newOption");
  var resetBtn = document.getElementById("resetBtn");

  var options = load();
  var currentRotation = 0; // in degrees
  var spinning = false;

  /* ---------------- Persistence ---------------- */
  function load() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length) {
          return parsed.filter(function (o) { return typeof o === "string" && o.trim(); });
        }
      }
    } catch (e) { /* ignore corrupt storage */ }
    return DEFAULT_OPTIONS.slice();
  }

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(options));
    } catch (e) { /* storage may be unavailable */ }
  }

  function colorFor(index) {
    return PALETTE[index % PALETTE.length];
  }

  /* ---------------- Wheel drawing ---------------- */
  function drawWheel() {
    var size = canvas.width;
    var center = size / 2;
    var radius = center - 6;
    ctx.clearRect(0, 0, size, size);

    if (options.length === 0) {
      ctx.fillStyle = "#f0e9fb";
      ctx.beginPath();
      ctx.arc(center, center, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#6d5a7e";
      ctx.font = "600 18px Poppins, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("Adicione opções →", center, center);
      return;
    }

    var n = options.length;
    var arc = (Math.PI * 2) / n;

    for (var i = 0; i < n; i++) {
      var start = i * arc - Math.PI / 2; // start at top
      var end = start + arc;

      ctx.beginPath();
      ctx.moveTo(center, center);
      ctx.arc(center, center, radius, start, end);
      ctx.closePath();
      ctx.fillStyle = colorFor(i);
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.7)";
      ctx.lineWidth = 2;
      ctx.stroke();

      // Label
      ctx.save();
      ctx.translate(center, center);
      ctx.rotate(start + arc / 2);
      ctx.textAlign = "right";
      ctx.fillStyle = "#fff";
      ctx.font = "600 " + labelSize(n) + "px Poppins, sans-serif";
      ctx.shadowColor = "rgba(0,0,0,0.25)";
      ctx.shadowBlur = 3;
      var label = options[i];
      if (label.length > 18) label = label.slice(0, 17) + "…";
      ctx.fillText(label, radius - 16, 6);
      ctx.restore();
    }

    // Center hub
    ctx.beginPath();
    ctx.arc(center, center, 26, 0, Math.PI * 2);
    ctx.fillStyle = "#fff";
    ctx.fill();
    ctx.strokeStyle = "#ffa5c3";
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.fillStyle = "#ff5d8f";
    ctx.font = "20px serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("💖", center, center + 1);
    ctx.textBaseline = "alphabetic";
  }

  function labelSize(n) {
    if (n <= 6) return 18;
    if (n <= 10) return 16;
    if (n <= 16) return 13;
    return 11;
  }

  /* ---------------- Spin ---------------- */
  function spin() {
    if (spinning || options.length === 0) return;
    spinning = true;
    spinBtn.disabled = true;
    resultEl.innerHTML = "Girando… 🌀";

    var n = options.length;
    var arc = 360 / n;
    var winner = Math.floor(Math.random() * n);

    // The pointer sits at the top (12 o'clock). Slice i is centered at
    // angle (i*arc + arc/2) measured clockwise from the top in wheel space.
    // To bring the winner under the pointer we rotate so that center aligns to 0.
    var targetWithin = 360 - (winner * arc + arc / 2);
    var fullSpins = 5 + Math.floor(Math.random() * 3); // 5-7 turns
    var base = currentRotation - (currentRotation % 360);
    currentRotation = base + fullSpins * 360 + targetWithin;

    canvas.style.transform = "rotate(" + currentRotation + "deg)";

    window.setTimeout(function () {
      spinning = false;
      spinBtn.disabled = false;
      resultEl.innerHTML = "Hoje é… <strong>" + escapeHtml(options[winner]) + "</strong> 🎉";
    }, 5100);
  }

  /* ---------------- Manage list ---------------- */
  function renderList() {
    listEl.innerHTML = "";

    if (options.length === 0) {
      var note = document.createElement("li");
      note.className = "empty-note";
      note.textContent = "Sem opções ainda. Adicione a primeira! 👆";
      listEl.appendChild(note);
      return;
    }

    options.forEach(function (name, index) {
      var li = document.createElement("li");
      li.className = "option-item";

      var dot = document.createElement("span");
      dot.className = "option-color";
      dot.style.background = colorFor(index);
      li.appendChild(dot);

      var nameEl = document.createElement("span");
      nameEl.className = "option-name";
      nameEl.textContent = name;
      li.appendChild(nameEl);

      var editBtn = document.createElement("button");
      editBtn.className = "icon-btn";
      editBtn.title = "Editar";
      editBtn.textContent = "✏️";
      editBtn.addEventListener("click", function () { startEdit(li, index); });
      li.appendChild(editBtn);

      var delBtn = document.createElement("button");
      delBtn.className = "icon-btn";
      delBtn.title = "Remover";
      delBtn.textContent = "🗑️";
      delBtn.addEventListener("click", function () { removeOption(index); });
      li.appendChild(delBtn);

      listEl.appendChild(li);
    });
  }

  function startEdit(li, index) {
    li.innerHTML = "";
    var dot = document.createElement("span");
    dot.className = "option-color";
    dot.style.background = colorFor(index);
    li.appendChild(dot);

    var input = document.createElement("input");
    input.className = "edit-name";
    input.type = "text";
    input.maxLength = 40;
    input.value = options[index];
    li.appendChild(input);

    var ok = document.createElement("button");
    ok.className = "icon-btn";
    ok.title = "Salvar";
    ok.textContent = "✅";
    li.appendChild(ok);

    function commit() {
      var val = input.value.trim();
      if (val) {
        options[index] = val;
        save();
        drawWheel();
      }
      renderList();
    }

    ok.addEventListener("click", commit);
    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter") commit();
      if (e.key === "Escape") renderList();
    });
    input.focus();
    input.select();
  }

  function addOption(name) {
    var val = name.trim();
    if (!val) return;
    options.push(val);
    save();
    drawWheel();
    renderList();
  }

  function removeOption(index) {
    options.splice(index, 1);
    save();
    drawWheel();
    renderList();
  }

  function resetDefaults() {
    if (!window.confirm("Restaurar a lista padrão de opções?")) return;
    options = DEFAULT_OPTIONS.slice();
    save();
    drawWheel();
    renderList();
  }

  function escapeHtml(str) {
    return str.replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /* ---------------- Wire up ---------------- */
  addForm.addEventListener("submit", function (e) {
    e.preventDefault();
    addOption(newInput.value);
    newInput.value = "";
    newInput.focus();
  });
  spinBtn.addEventListener("click", spin);
  resetBtn.addEventListener("click", resetDefaults);

  drawWheel();
  renderList();
})();
