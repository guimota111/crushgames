// ==UserScript==
// @name         Moving Out · Coletor de anúncios
// @namespace    https://guimota111.github.io/crushgames/
// @version      1.1.0
// @description  Lê o anúncio do imóvel (preços, cômodos, área, fotos) e abre o Moving Out já preenchido
// @author       Gui & Lara
// @match        *://*.dfimoveis.com.br/*
// @match        *://*.quintoandar.com.br/*
// @match        *://*.zapimoveis.com.br/*
// @match        *://*.vivareal.com.br/*
// @match        *://*.imovelweb.com.br/*
// @match        *://*.wimoveis.com.br/*
// @match        *://*.chavesnamao.com.br/*
// @match        *://*.olx.com.br/*
// @exclude      *://guimota111.github.io/crushgames/*
// @grant        GM_xmlhttpRequest
// @grant        GM_registerMenuCommand
// @grant        GM_setClipboard
// @grant        unsafeWindow
// @connect      *
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
  "use strict";

  const SITE = "https://guimota111.github.io/crushgames/games/moving-out.html";
  const SITE_ORIGIN = new URL(SITE).origin;

  const MAX_PHOTOS = 4;
  const PHOTO_MAX_SIDE = 900;
  const PHOTO_QUALITY = 0.6;
  // Margem do limite de 1 MiB por documento do Firestore.
  const PHOTO_BUDGET = 800000;
  // Acima disso a URL fica arriscada em alguns navegadores — aí vai por postMessage.
  const HASH_BUDGET = 60000;

  /* ================================================================
     Utilidades
     ================================================================ */

  // "R$ 2.500" → 2500 · "1.234,56" → 1234.56 · "65,5" → 65.5
  function parseMoney(raw) {
    if (raw == null) return 0;
    let s = String(raw).replace(/[\s ]/g, "").replace(/r\$/gi, "");
    if (!s) return 0;
    const m = s.match(/-?[\d.,]+/);
    if (!m) return 0;
    s = m[0];
    if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
    else if (/\.\d{1,2}$/.test(s) && !/\.\d{3}$/.test(s)) s = s.replace(/,/g, "");
    else s = s.replace(/[.,]/g, "");
    const n = parseFloat(s);
    return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
  }

  function firstNumber(raw) {
    if (raw == null) return 0;
    if (Array.isArray(raw)) return firstNumber(raw[0]);
    if (typeof raw === "object") return firstNumber(raw.value ?? raw.amount ?? raw.price);
    const m = String(raw).match(/\d+([.,]\d+)?/);
    return m ? parseMoney(m[0]) : 0;
  }

  const clean = (s) => String(s == null ? "" : s).replace(/[\s ]+/g, " ").trim();

  /* ---------------- Texto da página ---------------- */

  // Palavras-chave (extras, garantias) saem do miolo da página, pra não pescar
  // "financiamento" do rodapé. Já os números saem do body inteiro: em vários
  // portais — DFImóveis entre eles — o preço fica num cabeçalho fora do <main>.
  function contentRoot() {
    return document.querySelector("main, [role='main'], article") || document.body;
  }

  function pageText() {
    return clean(contentRoot().innerText || "").slice(0, 60000);
  }

  function pageLines() {
    return (document.body.innerText || "")
      .replace(/ /g, " ")
      .split(/\n+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 1500);
  }

  // Procura um valor em R$ perto de um rótulo. Os portais variam muito:
  // "Condomínio R$ 650", "R$ 650 Condomínio", ou o rótulo numa linha e o
  // valor na de baixo — por isso olhamos a linha e as vizinhas.
  function moneyNear(lines, labelRe, avoidRe) {
    const grab = (line) => {
      const m = line.match(/R\$\s*([\d.,]+)/i);
      return m ? parseMoney(m[1]) : 0;
    };
    for (let i = 0; i < lines.length; i++) {
      if (!labelRe.test(lines[i])) continue;
      if (avoidRe && avoidRe.test(lines[i])) continue;
      const same = grab(lines[i]);
      if (same) return same;
      for (let j = i + 1; j <= Math.min(i + 2, lines.length - 1); j++) {
        if (labelRe.test(lines[j])) break;
        const v = grab(lines[j]);
        if (v) return v;
      }
      for (let j = i - 1; j >= Math.max(0, i - 2); j--) {
        if (labelRe.test(lines[j])) break;
        const v = grab(lines[j]);
        if (v) return v;
      }
    }
    return 0;
  }

  // Blocos que não são ESTE anúncio: cards de "imóveis semelhantes", rodapé,
  // menu. No DFImóveis os semelhantes usam .price/.valu-cont — sem excluir,
  // o preço lido acaba sendo o do apartamento do vizinho.
  const NOISE =
    ".price, .valu-cont, footer, nav, [class*='similar'], [class*='semelhant'], " +
    "[class*='relacionad'], [class*='recomend'], [class*='carousel'], [class*='slider']";

  // Valor em R$ a partir de um rótulo, andando pelo DOM em vez de adivinhar por
  // linhas: fica com o MENOR elemento que contém rótulo e valor juntos, que é o
  // que cola um no outro ("Valor do imóvel: R$ 3.450").
  function moneyByLabel(labelRe, avoidRe) {
    const nodes = document.querySelectorAll(
      "div,section,li,p,span,td,th,strong,b,h1,h2,h3,h4,label,dd,dt"
    );
    let best = 0;
    let bestLen = Infinity;
    for (const el of nodes) {
      const text = clean(el.innerText || "");
      if (!text || text.length > 200 || text.length >= bestLen) continue;
      if (!labelRe.test(text)) continue;
      if (avoidRe && avoidRe.test(text)) continue;
      if (el.closest(NOISE)) continue;
      const m = text.match(/R\$\s*([\d.,]+)/i);
      if (!m) continue;
      const value = parseMoney(m[1]);
      if (value) {
        best = value;
        bestLen = text.length;
      }
    }
    return best;
  }

  // O número tem que estar COLADO no rótulo — "3 Quartos", "Quartos: 3" — ou
  // sozinho numa linha vizinha. Pegar o primeiro número da linha erra feio:
  // "AOS 01 Bloco D · 120 m²" virava 1 m².
  function numberNear(lines, labelRe, max, avoidRe) {
    const limit = max || 99;
    const val = (raw) => {
      const n = parseMoney(raw);
      return n > 0 && n <= limit ? n : 0;
    };
    const num = "(\\d{1,5}(?:[.,]\\d{1,2})?)";
    const label = "(?:" + labelRe.source + ")";
    const before = new RegExp(num + "\\s*" + label, "i");
    const after = new RegExp(label + "\\D{0,12}?" + num, "i");

    for (let i = 0; i < lines.length; i++) {
      if (!labelRe.test(lines[i])) continue;
      if (avoidRe && avoidRe.test(lines[i])) continue;
      const m = lines[i].match(before) || lines[i].match(after);
      if (m && val(m[1])) return val(m[1]);
      // Layout de card: rótulo numa linha, número sozinho na de cima ou de baixo.
      for (const j of [i + 1, i - 1]) {
        const near = lines[j];
        if (near && /^\d{1,5}([.,]\d{1,2})?$/.test(near) && val(near)) return val(near);
      }
    }
    return 0;
  }

  /* ---------------- Dados estruturados ---------------- */

  function jsonLdNodes() {
    const raw = [];
    document.querySelectorAll('script[type="application/ld+json"]').forEach((s) => {
      try {
        const parsed = JSON.parse(s.textContent);
        raw.push(...(Array.isArray(parsed) ? parsed : [parsed]));
      } catch (err) {
        /* JSON-LD quebrado é comum; simplesmente ignoramos */
      }
    });
    const flat = [];
    raw.forEach((n) => {
      if (!n) return;
      if (Array.isArray(n["@graph"])) flat.push(...n["@graph"]);
      else flat.push(n);
    });
    return flat;
  }

  function embeddedStates() {
    const states = [];
    const next = document.getElementById("__NEXT_DATA__");
    if (next) {
      try {
        states.push(JSON.parse(next.textContent));
      } catch (err) {
        /* ignora */
      }
    }
    const win = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
    ["__INITIAL_STATE__", "__NUXT__", "__PRELOADED_STATE__", "__APOLLO_STATE__", "dataLayer"].forEach(
      (key) => {
        try {
          if (win[key] && typeof win[key] === "object") states.push(win[key]);
        } catch (err) {
          /* propriedade protegida */
        }
      }
    );
    return states;
  }

  // Varredura em largura por uma chave conhecida dentro do estado embutido.
  function deepFind(root, keyRe, accept, budget = 120000) {
    const seen = new Set();
    const queue = [root];
    let steps = 0;
    while (queue.length && steps++ < budget) {
      const cur = queue.shift();
      if (!cur || typeof cur !== "object" || seen.has(cur)) continue;
      seen.add(cur);
      for (const key of Object.keys(cur)) {
        const value = cur[key];
        if (keyRe.test(key)) {
          const ok = accept(value);
          if (ok) return ok;
        }
        if (value && typeof value === "object") queue.push(value);
      }
    }
    return null;
  }

  const acceptNumber = (v) => {
    const n = firstNumber(v);
    return n > 0 ? n : null;
  };

  function fromStates(keyRe) {
    for (const state of embeddedStates()) {
      const hit = deepFind(state, keyRe, acceptNumber);
      if (hit) return hit;
    }
    return 0;
  }

  /* ---------------- Extras e garantias ---------------- */

  const FEATURE_RULES = [
    ["Semi-mobiliado", /semi[\s-]?mobiliad/i],
    ["Mobiliado", /\bmobiliad|com m[óo]veis/i],
    ["Aceita pet", /aceita\s+(pet|animais)|pet[\s-]?friendly|permite animais/i],
    ["Varanda", /varanda|sacada|terra[çc]o/i],
    ["Churrasqueira", /churrasqueira|espa[çc]o gourmet/i],
    ["Portaria 24h", /portaria 24|portaria eletr|24 horas|porteiro/i],
    ["Elevador", /elevador/i],
    ["Academia", /academia|fitness/i],
    ["Piscina", /piscina/i],
    ["Salão de festas", /sal[ãa]o de festas/i],
    ["Ar-condicionado", /ar[\s-]?condicionado|split/i],
    ["Armários planejados", /arm[áa]rio|planejad/i],
    ["Área de serviço", /[áa]rea de servi[çc]o|lavanderia/i],
    ["Perto do metrô", /metr[ôo]|esta[çc][ãa]o de trem|cptm/i]
  ];

  const PAYMENT_RULES = [
    ["Fiador", /fiador(?!\s*ou\s*seguro)/i],
    ["Seguro-fiança", /seguro[\s-]?fian[çc]a/i],
    ["Caução (depósito)", /cau[çc][ãa]o|dep[óo]sito cal[çc]|dep[óo]sito de garantia/i],
    ["Título de capitalização", /t[íi]tulo de capitaliza/i],
    ["Sem garantia", /sem garantia|sem fiador|sem burocracia/i],
    ["Financiamento bancário", /financiament/i],
    ["FGTS", /\bfgts\b/i],
    ["Consórcio", /cons[óo]rcio/i],
    ["À vista", /[àa] vista/i]
  ];

  function matchRules(rules, text) {
    const found = [];
    rules.forEach(([label, re]) => {
      if (re.test(text)) found.push(label);
    });
    // "Mobiliado" e "Semi-mobiliado" na mesma lista confundem: fica só o semi.
    if (found.includes("Semi-mobiliado")) {
      const i = found.indexOf("Mobiliado");
      if (i >= 0) found.splice(i, 1);
    }
    return found;
  }

  /* ---------------- Localização ---------------- */

  const UF =
    "AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO";

  // Muitos portais escrevem bairro/cidade/UF no slug da URL:
  //   /imovel/apartamento-3-quartos-aluguel-octogonal-brasilia-df-aos-01-bloco-d-1310174
  //                                       ^bairro   ^cidade ^uf ^endereço
  function slugPlace() {
    const slug = location.pathname.toLowerCase().split("/").filter(Boolean).pop() || "";
    const parts = slug.split("-");
    const start = parts.findIndex((p) => /^(aluguel|venda|locacao|alugar|comprar)$/.test(p));
    if (start < 0) return null;
    const ufAt = parts.findIndex((p, i) => i > start && new RegExp("^(" + UF + ")$", "i").test(p));
    // Precisa sobrar bairro E cidade entre o tipo de negócio e a UF.
    if (ufAt < start + 3) return null;
    const title = (s) =>
      s
        .replace(/(^|\s)\S/g, (c) => c.toUpperCase())
        .replace(/\b(De|Do|Da|Dos|Das)\b/g, (w) => w.toLowerCase());
    return {
      hood: title(parts.slice(start + 1, ufAt - 1).join(" ")),
      city: title(parts[ufAt - 1]),
      uf: parts[ufAt].toUpperCase()
    };
  }

  // Sem slug útil, procura um "Brasília - DF" escrito na página.
  function cityRegion(lines) {
    const re = new RegExp(
      "([A-ZÀ-Ú][A-Za-zÀ-ú']+(?:\\s+(?:de|do|da|dos|das|[A-ZÀ-Ú][A-Za-zÀ-ú']+))*)\\s*[-–/,]\\s*(" +
        UF +
        ")\\b"
    );
    for (const line of lines) {
      const m = line.match(re);
      if (m) return m[1].trim() + " - " + m[2];
    }
    return "";
  }

  function completeAddress(address, lines, place) {
    const parts = [address];
    if (place) {
      if (place.hood && !new RegExp(place.hood, "i").test(address)) parts.push(place.hood);
      parts.push(place.city + " - " + place.uf);
    } else if (!new RegExp("\\b(" + UF + ")\\b").test(address)) {
      parts.push(cityRegion(lines));
    }
    return parts.map(clean).filter(Boolean).join(", ");
  }

  /* ---------------- Fotos ---------------- */

  function bestFromSrcset(img) {
    const set = img.getAttribute("srcset") || img.getAttribute("data-srcset");
    if (!set) return null;
    let best = null;
    set.split(",").forEach((part) => {
      const bits = part.trim().split(/\s+/);
      if (!bits[0]) return;
      const w = parseInt((bits[1] || "").replace(/\D/g, ""), 10) || 0;
      if (!best || w > best.w) best = { url: bits[0], w };
    });
    return best && best.url;
  }

  function photoUrls() {
    const urls = [];
    const push = (u) => {
      if (!u || typeof u !== "string") return;
      if (/^data:/.test(u)) return;
      let abs;
      try {
        abs = new URL(u, location.href).href;
      } catch (err) {
        return;
      }
      if (!/^https?:/.test(abs)) return;
      if (/\.svg(\?|$)/i.test(abs)) return;
      if (/logo|sprite|icon|avatar|placeholder|watermark/i.test(abs)) return;
      if (!urls.includes(abs)) urls.push(abs);
    };

    jsonLdNodes().forEach((node) => {
      const img = node.image || node.photo;
      if (!img) return;
      (Array.isArray(img) ? img : [img]).forEach((i) => push(typeof i === "string" ? i : i && i.url));
    });

    const og = document.querySelector('meta[property="og:image"], meta[name="og:image"]');
    if (og) push(og.content);

    const imgs = Array.from(document.images)
      .map((img) => ({
        img,
        area: (img.naturalWidth || img.width || 0) * (img.naturalHeight || img.height || 0)
      }))
      .filter((x) => (x.img.naturalWidth || x.img.width || 0) >= 280)
      .sort((a, b) => b.area - a.area)
      .slice(0, 12);
    imgs.forEach((x) => push(bestFromSrcset(x.img) || x.img.currentSrc || x.img.src));

    return urls.slice(0, 10);
  }

  function fetchBlob(url) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: "GET",
        url,
        responseType: "blob",
        timeout: 20000,
        onload: (r) =>
          r.status >= 200 && r.status < 300 ? resolve(r.response) : reject(new Error("HTTP " + r.status)),
        onerror: () => reject(new Error("falha de rede")),
        ontimeout: () => reject(new Error("timeout"))
      });
    });
  }

  // Blob local → sem CORS no canvas, dá pra exportar em JPEG pequeno.
  function compressBlob(blob) {
    return new Promise((resolve, reject) => {
      const objectUrl = URL.createObjectURL(blob);
      const img = new Image();
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error("imagem inválida"));
      };
      img.onload = () => {
        let { naturalWidth: w, naturalHeight: h } = img;
        if (w > h && w > PHOTO_MAX_SIDE) {
          h = Math.round((h * PHOTO_MAX_SIDE) / w);
          w = PHOTO_MAX_SIDE;
        } else if (h > PHOTO_MAX_SIDE) {
          w = Math.round((w * PHOTO_MAX_SIDE) / h);
          h = PHOTO_MAX_SIDE;
        }
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        canvas.getContext("2d").drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(objectUrl);
        try {
          resolve(canvas.toDataURL("image/jpeg", PHOTO_QUALITY));
        } catch (err) {
          reject(err);
        }
      };
      img.src = objectUrl;
    });
  }

  async function grabPhotos(urls, onProgress) {
    const out = [];
    for (const url of urls) {
      if (out.length >= MAX_PHOTOS) break;
      try {
        if (onProgress) onProgress(out.length + 1);
        const dataUrl = await compressBlob(await fetchBlob(url));
        if (out.reduce((s, p) => s + p.length, 0) + dataUrl.length > PHOTO_BUDGET) break;
        out.push(dataUrl);
      } catch (err) {
        console.warn("[moving-out] foto ignorada", url, err.message);
      }
    }
    return out;
  }

  /* ================================================================
     Leitura do anúncio
     ================================================================ */

  function readListing() {
    const lines = pageLines();
    const text = pageText();
    const ld = jsonLdNodes();

    const listing =
      ld.find((n) =>
        /RealEstateListing|Apartment|House|Residence|SingleFamilyResidence|Accommodation|Product|Offer/i.test(
          String(n["@type"])
        )
      ) || {};
    const offer = listing.offers
      ? Array.isArray(listing.offers)
        ? listing.offers[0]
        : listing.offers
      : {};

    /* ----- endereço ----- */
    let address = "";
    const addr = listing.address;
    if (typeof addr === "string") address = clean(addr);
    else if (addr && typeof addr === "object") {
      address = clean(
        [addr.streetAddress, addr.addressLocality, addr.addressRegion]
          .filter(Boolean)
          .join(", ")
      );
    }
    if (!address) {
      const h1 = document.querySelector("h1");
      const h1txt = clean(h1 && h1.textContent);
      // Muito portal usa o H1 como endereço ("Rua X, 123 - Bairro, Cidade").
      if (/\d/.test(h1txt) && /(rua|av\.?|avenida|alameda|travessa|pra[çc]a|rodovia|estrada)/i.test(h1txt)) {
        address = h1txt;
      } else {
        const line = lines.find((l) =>
          /^(rua|av\.?|avenida|alameda|travessa|pra[çc]a|estrada)\s/i.test(l)
        );
        address = clean(line) || h1txt;
      }
    }
    const place = slugPlace();
    address = completeAddress(address, lines, place);

    /* ----- tipo ----- */
    const saysRent = /alugu?el|para alugar|loca[çc][ãa]o|\/m[êe]s|por m[êe]s/i.test(text);
    const saysBuy = /[àa] venda|para comprar|comprar|venda\b/i.test(text);
    const type = saysRent || !saysBuy ? "aluguel" : "compra";

    /* ----- valores ----- */
    const avoidTotal = /total|somando|com tudo|pacote|valor total|por m²|\/m²|estimad/i;
    // No DFImóveis o valor mensal aparece como "Valor do imóvel" — só vale como
    // aluguel quando o anúncio é de locação; na venda esse rótulo é o preço.
    const rentLabel =
      type === "aluguel"
        ? /alugu?el|loca[çc][ãa]o|valor do im[óo]vel/i
        : /alugu?el|loca[çc][ãa]o/i;

    let rent =
      moneyByLabel(rentLabel, avoidTotal) ||
      moneyNear(lines, rentLabel, avoidTotal) ||
      fromStates(/^(rentalprice|rentaltotalprice|valoraluguel|rentvalue|aluguel)$/i);
    let purchasePrice =
      type === "compra"
        ? moneyByLabel(/venda|valor do im[óo]vel|pre[çc]o/i, avoidTotal) ||
          moneyNear(lines, /venda|valor do im[óo]vel|pre[çc]o/i, avoidTotal) ||
          firstNumber(offer.price) ||
          fromStates(/^(salepricce|saleprice|valorvenda|sellingprice|price)$/i)
        : 0;

    if (!rent && type === "aluguel") rent = firstNumber(offer.price);

    const condoLabel = /cond(?:om[íi]nio|o)\b/i;
    const condo =
      moneyByLabel(condoLabel, avoidTotal) ||
      moneyNear(lines, condoLabel, avoidTotal) ||
      fromStates(/^(condominiumfee|condofee|condominium|valorcondominio|condominio)$/i);
    const iptu =
      moneyByLabel(/\biptu\b/i, avoidTotal) ||
      moneyNear(lines, /\biptu\b/i, avoidTotal) ||
      fromStates(/^(iptu|iptuvalue|valoriptu|iptuprice)$/i);
    const feeLabel = /seguro inc[êe]ndio|taxa de servi[çc]o|taxa mensal/i;
    const otherFees = moneyByLabel(feeLabel, avoidTotal) || moneyNear(lines, feeLabel, avoidTotal);

    /* ----- cômodos ----- */
    const area =
      firstNumber(listing.floorSize && listing.floorSize.value) ||
      // "Valor R$/m²: 57" tem "m²" e um número — sem o avoid, virava área.
      numberNear(
        lines,
        /m²|m2\b|[áa]rea (?:[úu]til|privativa|total|constru[íi]da)/i,
        3000,
        /R\$|pre[çc]o|valor/i
      ) ||
      fromStates(/^(usablearea|usableareas|areautil|totalarea|floorsize|area)$/i);
    const bedrooms =
      firstNumber(listing.numberOfRooms || listing.numberOfBedrooms) ||
      numberNear(lines, /quartos?|dormit[óo]rios?|\bdorms?\b/i, 20) ||
      fromStates(/^(bedrooms|numberofbedrooms|quartos|dormitorios)$/i);
    const bathrooms =
      firstNumber(listing.numberOfBathroomsTotal || listing.numberOfBathrooms) ||
      numberNear(lines, /banheiros?|lavabos?/i, 20) ||
      fromStates(/^(bathrooms|numberofbathrooms|banheiros)$/i);
    const parking =
      numberNear(lines, /vagas?|garagem|estacionamento/i, 20) ||
      fromStates(/^(parkingspaces|parking|vagas|garagem)$/i);

    /* ----- apelido ----- */
    // O bairro do slug é mais confiável que fatiar o endereço montado.
    const bairro = (
      (place && place.hood) ||
      address.split(/[-,–]/).map(clean).filter(Boolean).slice(-2)[0] ||
      ""
    ).slice(0, 30);
    const name = clean(
      (bedrooms ? bedrooms + "Q " : "") +
        (bairro || clean(document.title).split(/[|·—-]/)[0] || "Imóvel")
    ).slice(0, 70);

    return {
      name,
      address,
      url: location.href.split("#")[0],
      type,
      rent,
      purchasePrice,
      condo,
      iptu,
      otherFees,
      area,
      bedrooms,
      bathrooms,
      parking,
      features: matchRules(FEATURE_RULES, text),
      payments: matchRules(PAYMENT_RULES, text),
      paymentNotes: "",
      notes: "Do anúncio: " + clean(document.title).slice(0, 120),
      photoUrls: photoUrls(),
      photos: []
    };
  }

  /* ================================================================
     Envio pro Moving Out
     ================================================================ */

  function toBase64Url(obj) {
    const bytes = new TextEncoder().encode(JSON.stringify(obj));
    let bin = "";
    bytes.forEach((b) => (bin += String.fromCharCode(b)));
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_");
  }

  function send(payload, say) {
    const light = { ...payload };
    delete light.photoUrls;

    const hasPhotos = Array.isArray(light.photos) && light.photos.length > 0;
    if (!hasPhotos) {
      const token = toBase64Url(light);
      if (token.length < HASH_BUDGET) {
        window.open(SITE + "#mo=" + token, "_blank", "noopener");
        say("Aberto no Moving Out ✨");
        return;
      }
    }

    // Com fotos a URL não dá conta: abrimos a aba e entregamos por postMessage.
    const win = window.open(SITE + "#mo=wait", "_blank");
    if (!win) {
      say("O navegador bloqueou a aba. Libera o popup e tenta de novo.");
      return;
    }
    say("Mandando pro Moving Out…");

    let done = false;
    const onMessage = (e) => {
      if (e.origin !== SITE_ORIGIN || !e.data || e.data.source !== "moving-out-site") return;
      if (e.data.ready) {
        win.postMessage({ source: "moving-out-scraper", payload: light }, SITE_ORIGIN);
      }
      if (e.data.ok) {
        done = true;
        window.removeEventListener("message", onMessage);
        say("Chegou lá! ✨");
      }
    };
    window.addEventListener("message", onMessage);

    setTimeout(() => {
      if (done) return;
      window.removeEventListener("message", onMessage);
      GM_setClipboard(JSON.stringify(light));
      say("A aba não respondeu — copiei o JSON pro clipboard.");
    }, 12000);
  }

  /* ================================================================
     Painel
     ================================================================ */

  const CSS = `
  #mo-panel{position:fixed;top:16px;right:16px;width:340px;max-height:calc(100vh - 32px);
    overflow:auto;z-index:2147483647;background:#1b1430;color:#f3eeff;border-radius:16px;
    box-shadow:0 18px 48px rgba(0,0,0,.45);font:14px/1.4 system-ui,-apple-system,Segoe UI,sans-serif;
    padding:14px 16px 16px;box-sizing:border-box}
  #mo-panel *{box-sizing:border-box;font-family:inherit}
  #mo-panel h2{margin:0;font-size:15px;font-weight:600;letter-spacing:.2px}
  #mo-panel .mo-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px}
  #mo-panel .mo-x{background:none;border:0;color:#bda9e8;font-size:20px;cursor:pointer;line-height:1;padding:0 2px}
  #mo-panel label{display:block;font-size:11px;text-transform:uppercase;letter-spacing:.5px;
    color:#b6a3dd;margin:8px 0 3px}
  #mo-panel input,#mo-panel select,#mo-panel textarea{width:100%;padding:7px 9px;border-radius:9px;
    border:1px solid #3b2d5e;background:#241a3f;color:#f3eeff;font-size:13px}
  #mo-panel textarea{resize:vertical;min-height:46px}
  #mo-panel .mo-grid{display:grid;grid-template-columns:1fr 1fr;gap:0 10px}
  #mo-panel .mo-shots{display:flex;gap:6px;flex-wrap:wrap;margin-top:6px}
  #mo-panel .mo-shots img{width:70px;height:52px;object-fit:cover;border-radius:8px;cursor:pointer;
    border:2px solid transparent;opacity:.35}
  #mo-panel .mo-shots img.on{opacity:1;border-color:#ff8fc7}
  #mo-panel .mo-actions{display:flex;gap:8px;margin-top:14px}
  #mo-panel button.mo-go{flex:1;padding:10px;border:0;border-radius:10px;cursor:pointer;
    background:linear-gradient(135deg,#ff7eb6,#8b6cff);color:#fff;font-weight:600;font-size:14px}
  #mo-panel button.mo-alt{padding:10px;border:1px solid #4a3a72;border-radius:10px;cursor:pointer;
    background:transparent;color:#cbb9f2;font-size:13px}
  #mo-panel .mo-say{margin:10px 0 0;font-size:12px;color:#ffd7ec;min-height:16px}
  #mo-fab{position:fixed;bottom:20px;right:20px;z-index:2147483646;border:0;cursor:pointer;
    padding:11px 15px;border-radius:999px;font:600 14px system-ui,sans-serif;color:#fff;
    background:linear-gradient(135deg,#ff7eb6,#8b6cff);box-shadow:0 10px 26px rgba(0,0,0,.35)}
  `;

  function injectCss() {
    if (document.getElementById("mo-style")) return;
    const style = document.createElement("style");
    style.id = "mo-style";
    style.textContent = CSS;
    document.documentElement.appendChild(style);
  }

  const FIELDS = [
    ["name", "Apelido", "text", true],
    ["address", "Endereço / bairro", "text", true],
    ["rent", "Aluguel R$", "number", false],
    ["condo", "Condomínio R$", "number", false],
    ["iptu", "IPTU R$", "number", false],
    ["otherFees", "Outras R$", "number", false],
    ["purchasePrice", "Compra R$", "number", false],
    ["area", "Área m²", "number", false],
    ["bedrooms", "Quartos", "number", false],
    ["bathrooms", "Banheiros", "number", false],
    ["parking", "Vagas", "number", false]
  ];

  function openPanel() {
    injectCss();
    document.getElementById("mo-panel")?.remove();

    const data = readListing();
    const chosenPhotos = new Set(data.photoUrls.slice(0, MAX_PHOTOS));

    const panel = document.createElement("div");
    panel.id = "mo-panel";

    const wide = FIELDS.filter((f) => f[3]);
    const narrow = FIELDS.filter((f) => !f[3]);
    const input = (id, label, type) =>
      `<label for="mo-${id}">${label}</label><input id="mo-${id}" type="${
        type === "number" ? "text" : "text"
      }" value="${String(data[id] || "").replace(/"/g, "&quot;")}" />`;

    panel.innerHTML =
      `<div class="mo-head"><h2>🏡 Moving Out</h2><button class="mo-x" title="Fechar">×</button></div>` +
      wide.map((f) => input(f[0], f[1], f[2])).join("") +
      `<label for="mo-type">Tipo</label>
       <select id="mo-type">
         <option value="aluguel">Aluguel</option>
         <option value="compra">Compra</option>
       </select>` +
      `<div class="mo-grid">` +
      narrow.map((f) => `<div>${input(f[0], f[1], f[2])}</div>`).join("") +
      `</div>` +
      `<label for="mo-features">Extras (separados por vírgula)</label>
       <textarea id="mo-features">${data.features.join(", ")}</textarea>` +
      `<label for="mo-payments">Garantias</label>
       <textarea id="mo-payments">${data.payments.join(", ")}</textarea>` +
      `<label for="mo-notes">Observações</label>
       <textarea id="mo-notes">${data.notes}</textarea>` +
      `<label>Fotos <span style="text-transform:none;letter-spacing:0">(clique pra escolher até ${MAX_PHOTOS})</span></label>
       <div class="mo-shots"></div>` +
      `<div class="mo-actions">
         <button class="mo-go">Enviar pro site</button>
         <button class="mo-alt">Copiar JSON</button>
       </div>
       <p class="mo-say"></p>`;

    document.body.appendChild(panel);

    panel.querySelector("#mo-type").value = data.type;

    const shots = panel.querySelector(".mo-shots");
    data.photoUrls.forEach((url) => {
      const img = document.createElement("img");
      img.src = url;
      img.loading = "lazy";
      img.className = chosenPhotos.has(url) ? "on" : "";
      img.title = url;
      img.addEventListener("click", () => {
        if (chosenPhotos.has(url)) chosenPhotos.delete(url);
        else if (chosenPhotos.size < MAX_PHOTOS) chosenPhotos.add(url);
        else return say(`Máximo de ${MAX_PHOTOS} fotos.`);
        img.classList.toggle("on", chosenPhotos.has(url));
      });
      shots.appendChild(img);
    });

    const sayEl = panel.querySelector(".mo-say");
    const say = (msg) => (sayEl.textContent = msg);

    function collect() {
      const out = { ...data };
      FIELDS.forEach(([id, , type]) => {
        const raw = panel.querySelector("#mo-" + id).value;
        out[id] = type === "number" ? parseMoney(raw) : clean(raw);
      });
      out.type = panel.querySelector("#mo-type").value;
      out.notes = clean(panel.querySelector("#mo-notes").value);
      const split = (v) =>
        v
          .split(",")
          .map(clean)
          .filter(Boolean);
      out.features = split(panel.querySelector("#mo-features").value);
      out.payments = split(panel.querySelector("#mo-payments").value);
      return out;
    }

    async function withPhotos() {
      const payload = collect();
      const urls = data.photoUrls.filter((u) => chosenPhotos.has(u));
      if (urls.length) {
        payload.photos = await grabPhotos(urls, (n) => say(`Baixando foto ${n}/${urls.length}…`));
        if (!payload.photos.length) say("Não consegui baixar as fotos — vai sem elas.");
      }
      return payload;
    }

    panel.querySelector(".mo-x").addEventListener("click", () => panel.remove());

    panel.querySelector(".mo-go").addEventListener("click", async (e) => {
      e.target.disabled = true;
      try {
        send(await withPhotos(), say);
      } catch (err) {
        console.error(err);
        say("Deu ruim: " + err.message);
      } finally {
        e.target.disabled = false;
      }
    });

    panel.querySelector(".mo-alt").addEventListener("click", async () => {
      const payload = await withPhotos();
      delete payload.photoUrls;
      GM_setClipboard(JSON.stringify(payload));
      say("JSON copiado 📋");
    });
  }

  /* ================================================================
     Ativação
     ================================================================ */

  GM_registerMenuCommand("🏡 Coletar este anúncio", openPanel);

  // Botão flutuante só quando a página tem cara de anúncio de imóvel —
  // evita poluir o resto da web, já que o script roda em todo lugar.
  function looksLikeListing() {
    const text = pageText();
    if (text.length < 300) return false;
    const hasPrice = /R\$\s*[\d.]{3,}/.test(text);
    const hasRooms = /\b(quartos?|dormit[óo]rios?|su[íi]tes?)\b/i.test(text);
    const hasArea = /\d+\s*m²|\d+\s*m2/i.test(text);
    const hasIntent = /alugu?el|alugar|[àa] venda|comprar|im[óo]vel|apartamento|casa/i.test(text);
    return hasPrice && hasIntent && (hasRooms || hasArea);
  }

  function mountFab() {
    if (document.getElementById("mo-fab") || !looksLikeListing()) return;
    injectCss();
    const fab = document.createElement("button");
    fab.id = "mo-fab";
    fab.textContent = "🏡 Moving Out";
    fab.addEventListener("click", openPanel);
    document.body.appendChild(fab);
  }

  mountFab();
  // Portais em SPA trocam de anúncio sem recarregar — reavaliamos de tempos em tempos.
  setInterval(mountFab, 3000);
})();
