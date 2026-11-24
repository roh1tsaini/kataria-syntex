import { readFileSync, writeFileSync } from "node:fs";

const target = "design-compare/brand-identity-compare.html";
const assets = "design-compare/brand-assets/";
const themesPath = "demos/brand-themes.json";
const typePath = "demos/brand-type.json";

const source = readFileSync("packages/shared/src/index.ts", "utf8");
const fact = (key) => {
  const value = source.match(new RegExp(`${key}:\\s*"([^"]+)"`))?.[1];
  if (!value) throw new Error(`Missing company field: ${key}`);
  return value;
};
const company = {
  name: fact("name"),
  phone: fact("phone"),
  email: fact("email"),
  location: fact("location"),
};

const PALETTE_KEYS = ["ink", "action", "actionInk", "tint", "paper"];
const assetPath = (file) => (file.startsWith(assets) ? file : assets + file);
const encode = (file, mime) => `data:${mime};base64,${readFileSync(file).toString("base64")}`;
const escape = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
const slug = (value) =>
  String(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
const formatList = (items) => {
  if (items.length <= 1) return items[0] ?? "";
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
};

const loadedThemes = JSON.parse(readFileSync(themesPath, "utf8"));
const palettes = loadedThemes.palettes;
let directions = loadedThemes.directions;
const categories = loadedThemes.categories ?? [...new Set(directions.map((d) => d.category))];

const loadedType = JSON.parse(readFileSync(typePath, "utf8"));
const fontAssets = loadedType.fontAssets.map((asset) => ({
  name: asset.name,
  woff2: asset.woff2 ?? `${asset.stem}-latin.woff2`,
  ofl: asset.ofl ?? `${asset.stem}-OFL.txt`,
  weights: asset.weights,
}));
const logos = loadedType.logos;
const fonts = Object.fromEntries(
  Object.entries(loadedType.fonts).map(([key, font]) => [
    key,
    {
      ...font,
      weight: font.weight ?? font.displayWeight ?? 700,
      label: font.label ?? `${font.display} + ${font.body}`,
      name: font.name ?? font.label ?? `${font.display} + ${font.body}`,
    },
  ]),
);

const layouts = {
  split: "Split hero",
  editorial: "Editorial image",
  catalogue: "Product catalogue",
  poster: "Poster hero",
  trade: "Trade sheet",
};
const cards = {
  wordmark: "Full name on dark",
  initials: "KS on dark",
  light: "Full name on light",
  accent: "Full name with flat accent edge",
  centred: "Centred full name on dark",
};
const photos = {
  cotton: { name: "Cotton yarn", url: encode("apps/web/public/images/cotton-yarn.webp", "image/webp") },
  polyester: { name: "Polyester yarn", url: encode("apps/web/public/images/polyester-yarn.webp", "image/webp") },
  dyed: { name: "Dyed yarn", url: encode("apps/web/public/images/dyed-yarn.webp", "image/webp") },
};

// Fail fast when both data files exist; tolerate partial state while concurrent agents finish.
const logoKeys = Object.keys(logos);
const fontKeys = Object.keys(fonts);
const paletteKeys = Object.keys(palettes);
directions = directions.map((d) => {
  const missing = [];
  if (!palettes[d.palette]) missing.push(`palette "${d.palette}"`);
  if (!logos[d.logo]) missing.push(`logo "${d.logo}"`);
  if (!fonts[d.font]) missing.push(`font "${d.font}"`);
  if (!cards[d.card]) missing.push(`card "${d.card}"`);
  if (!layouts[d.layout]) missing.push(`layout "${d.layout}"`);
  if (!photos[d.photo]) missing.push(`photo "${d.photo}"`);
  if (missing.length) {
    if (hasThemes && hasType) {
      throw new Error(`Direction "${d.id}" references missing ${missing.join(", ")}`);
    }
    return {
      ...d,
      palette: palettes[d.palette] ? d.palette : paletteKeys[0],
      logo: logos[d.logo] ? d.logo : logoKeys[0],
      font: fonts[d.font] ? d.font : fontKeys[0],
      card: cards[d.card] ? d.card : "wordmark",
      layout: layouts[d.layout] ? d.layout : "split",
      photo: photos[d.photo] ? d.photo : "dyed",
    };
  }
  return d;
});

const allCategories = [
  ...categories,
  ...directions.map((d) => d.category).filter((category) => !categories.includes(category)),
];
const activeCategories = allCategories.filter((category) =>
  directions.some((d) => d.category === category),
);
const orderedDirections = activeCategories.flatMap((category) =>
  directions.filter((d) => d.category === category),
);

const logoData = {};
let definitions = "";
const parseSvg = (svg, label) => {
  const viewBox = svg.match(/viewBox="([^"]+)"/)?.[1];
  if (!viewBox) throw new Error(`Missing viewBox in ${label}`);
  const defsMatch = svg.match(/<defs>([\s\S]*?)<\/defs>/);
  if (defsMatch) {
    return {
      viewBox,
      definitions: defsMatch[1],
      uses: svg.slice(svg.indexOf("</defs>") + 7, svg.lastIndexOf("</svg>")).trim(),
    };
  }
  const openEnd = svg.indexOf(">");
  return {
    viewBox,
    definitions: "",
    uses: svg.slice(openEnd + 1, svg.lastIndexOf("</svg>")).trim(),
  };
};
for (const [key, logo] of Object.entries(logos)) {
  const fullPath = assetPath(logo.wordmark ?? `${key}-wordmark.svg`);
  const shortPath = assetPath(logo.ks ?? `${key}-ks.svg`);
  const full = readFileSync(fullPath, "utf8");
  const short = readFileSync(shortPath, "utf8");
  const a = parseSvg(full, fullPath);
  const b = parseSvg(short, shortPath);
  definitions += a.definitions;
  definitions += `<symbol id="full-${key}" viewBox="${a.viewBox}">${a.uses}</symbol><symbol id="short-${key}" viewBox="${b.viewBox}">${b.uses}</symbol>`;
  logoData[key] = { full, short, fullBox: a.viewBox, shortBox: b.viewBox };
}

const mark = (key, kind = "full", className = "") =>
  `<svg class="logo ${kind}-logo${className ? " " + className : ""}" viewBox="${logoData[key][kind + "Box"]}" role="img" aria-label="${kind === "full" ? "Kataria Syntex" : "KS"}, ${escape(logos[key].name)}"><use href="#${kind}-${key}"/></svg>`;
const paletteStyle = (key) =>
  PALETTE_KEYS.filter((name) => palettes[key][name])
    .map((name) => `--brand-${name.replace(/[A-Z]/g, (letter) => "-" + letter.toLowerCase())}:${palettes[key][name]}`)
    .join(";");
const fontStyle = (key) =>
  `--display:'${fonts[key].display}';--reading:'${fonts[key].body}';--display-weight:${fonts[key].weight}`;
const style = (d) => paletteStyle(d.palette) + ";" + fontStyle(d.font);
const colourStrip = (key) =>
  `<div class="colour-strip">${[
    ["ink", "Ink"],
    ["action", "Action"],
    ["tint", "Tint"],
    ["paper", "Paper"],
  ]
    .map(([role, name]) => `<div><i style="background:var(--brand-${role})"></i><span>${name}</span><span>${palettes[key][role]}</span></div>`)
    .join("")}</div>`;
const monoProof = (d) =>
  `<div class="mono-proof" aria-label="One-colour print test"><div class="mono-proof-marks">${mark(d.logo)}${mark(d.logo, "short")}</div><p class="mono-proof-label">1-colour print · black ink on white</p></div>`;
const photo = (key, className = "") =>
  `<div class="photo${className ? " " + className : ""}" data-photo="${key}" role="img" aria-label="Illustrative ${escape(photos[key].name.toLowerCase())}"></div>`;
const inquiryHref = `mailto:${company.email}?subject=Yarn%20enquiry`;
const products = (id) =>
  `<div class="product-row" id="${id}-products">${Object.keys(photos)
    .map((key) => `<div>${photo(key)}<p>${photos[key].name}</p></div>`)
    .join("")}</div>`;

function website(d, id) {
  const hero = `<div class="hero-copy"><h4>Yarn trading<br/>and dyeing.</h4><p>Sourcing and dyeing through job work, from Surat.</p><a class="site-action" href="${inquiryHref}">Enquire about yarn</a></div>`;
  return `<div class="website" data-layout="${d.layout}" data-site="${id}"><div class="site-header">${mark(d.logo)}<a href="#${id}-products">Yarns</a><a href="${inquiryHref}">Contact</a></div><div class="site-hero">${hero}${photo(d.photo, "hero-photo")}</div>${products(id)}<div class="site-footer"><span>Yarn type, shade and quantity.</span><span>Surat, Gujarat</span></div></div>`;
}

function cardPair(d) {
  return `<div class="card-pair"><figure class="card-figure"><div class="card-face card-front" data-card="${d.card}"><div class="card-brand">${mark(d.logo, d.card === "initials" ? "short" : "full")}</div><div class="card-trade"><span>Yarn trading and dyeing</span><span>Surat, Gujarat</span></div></div><figcaption>Front</figcaption></figure><figure class="card-figure"><div class="card-face card-back"><div class="card-back-body"><h4>Yarn enquiries</h4><p>${escape(company.phone)}</p><p>${escape(company.email)}</p><p>${escape(company.location)}</p></div>${mark(d.logo, "short")}</div><figcaption>Back</figcaption></figure></div>`;
}

function applications(d) {
  return `<div class="applications"><div class="avatar" aria-label="Profile image concept">${mark(d.logo, "short")}</div><div class="paper-header" aria-label="Letterhead concept">${mark(d.logo)}<p>${escape(company.email)}</p><p>${escape(company.phone)}</p></div></div>`;
}

function emailSignature(d) {
  return `<div class="email-signature"><h4>Email signature</h4>${mark(d.logo)}<p>Yarn enquiries · ${escape(company.phone)}</p><p>${escape(company.email)}</p></div>`;
}

function extraApplications(d) {
  return `<div class="extra-applications"><h3 class="extra-title">More finished uses</h3><p class="extra-intro">Social cover, shade-card cover and envelope, drawn with the same logo, colours and fonts as the current mix.</p><div class="extra-grid"><figure class="app-sample social-cover"><div class="social-banner"><div class="social-copy">${mark(d.logo)}<p class="social-line">Yarn trading and dyeing</p><p class="social-place">${escape(company.location)}</p></div>${mark(d.logo, "short")}</div><figcaption>Social cover</figcaption></figure><figure class="app-sample shade-card"><div class="shade-face"><div class="shade-top">${mark(d.logo)}</div><div class="shade-body"><div><h4 class="shade-title">Shade card</h4><ul class="shade-list"><li>Cotton yarn</li><li>Polyester yarn</li><li>Dyed yarn</li></ul></div><p class="shade-contact">${escape(company.phone)}<br/>${escape(company.email)}</p></div></div><figcaption>Sample-label or shade-card cover</figcaption></figure><figure class="app-sample envelope"><div class="envelope-face"><div class="envelope-top">${mark(d.logo)}<p class="envelope-line">Yarn enquiries</p></div><address class="envelope-address">Yarn trading and dyeing<br/>${escape(company.location)}<br/>${escape(company.phone)}<br/>${escape(company.email)}</address></div><figcaption>Envelope or document cover</figcaption></figure></div></div>`;
}

function board(d, open) {
  const palette = palettes[d.palette];
  const swatches = [
    ["Ink", palette.ink],
    ["Action", palette.action],
    ["Tint", palette.tint],
    ["Paper", palette.paper],
  ]
    .map(([name, value]) => `<i style="background:${value}" title="${name} ${value}"></i>`)
    .join("");
  return `<details class="direction" id="${escape(d.id)}" style="${style(d)}"${open ? " open" : ""}><summary class="direction-summary">${mark(d.logo, "short")}<span class="summary-text"><span class="direction-name">${escape(d.title)}</span><span class="summary-meta">${escape(d.category)} · ${escape(logos[d.logo].name)} logo · ${escape(fonts[d.font].label)}</span></span><span class="summary-swatches" aria-hidden="true">${swatches}</span></summary><div class="direction-body"><header class="direction-heading"><p class="direction-note">${escape(d.note)}</p><button type="button" class="start-button" data-start="${escape(d.id)}">Try this combination</button></header><div class="direction-grid"><div class="identity-column"><h3>Logo and colours</h3><div class="logo-sheet">${mark(d.logo)}<div class="logo-small-row">${mark(d.logo, "short")}<span>${escape(logos[d.logo].name)}</span></div></div>${colourStrip(d.palette)}${monoProof(d)}<div class="type-specimen"><h3>${escape(fonts[d.font].label)}</h3><p class="display-sample">Yarn. Colour.<br/>Kataria Syntex.</p><p class="body-sample">Clear details, readable enquiries and an identity that works in print.</p><p class="number-sample">Aa Rg · 0123456789</p></div><h3 class="application-title">Profile and letterhead</h3>${applications(d)}</div><div class="application-column"><h3>Website · ${escape(layouts[d.layout])}</h3>${website(d, d.id)}<h3 class="card-title">Visiting card · both sides</h3>${cardPair(d)}</div></div></div></details>`;
}

const initial = { ...orderedDirections[0] };
const options = (items, selected) =>
  Object.entries(items)
    .map(([key, value]) => `<option value="${escape(key)}"${key === selected ? " selected" : ""}>${escape(typeof value === "string" ? value : value.name)}</option>`)
    .join("");

const uniqueNotices = [];
const seenNotices = new Set();
for (const asset of fontAssets) {
  if (!asset.ofl) continue;
  const noticeKey = `${asset.name}|${asset.ofl}`;
  if (seenNotices.has(noticeKey)) continue;
  seenNotices.add(noticeKey);
  uniqueNotices.push([asset.name, asset.ofl]);
}
const fontFamilyNames = [...new Set(fontAssets.map((asset) => asset.name))];
const fontsCss = fontAssets
  .map(
    (asset) =>
      `@font-face{font-family:'${asset.name}';src:url('${encode(assetPath(asset.woff2), "font/woff2")}') format('woff2');font-style:normal;font-weight:${asset.weights};font-display:swap}`,
  )
  .join("\n");
const photoCss = Object.entries(photos)
  .map(([key, value]) => `--photo-${key}:url('${value.url}')`)
  .join(";");

const css = `
${fontsCss}
:root{color-scheme:light;--background:#F0F2F3;--foreground:#20282C;--muted-foreground:#4C5961;--card:#FFFFFF;--secondary:#E1E6E9;--primary:#20282C;--primary-foreground:#FFFFFF;--ring:#1746D1;--radius:4px;--font-sans:Manrope,'Segoe UI',sans-serif;--print-paper:#FFFFFF;--print-ink:#111111;${photoCss}}
:root[data-theme=dark]{color-scheme:dark;--background:#151B20;--foreground:#F0F3F5;--muted-foreground:#BAC5CE;--card:#222C33;--secondary:#334049;--primary:#EAF0F4;--primary-foreground:#151B20;--ring:#B8D8F5}
*{box-sizing:border-box}
[hidden]{display:none!important}
html{scroll-behavior:smooth}
body{margin:0;background:var(--background);color:var(--foreground);font:16px/1.55 var(--font-sans)}
button,input,select,textarea{font:inherit}
button,a,select{touch-action:manipulation}
button{cursor:pointer}
p,h1,h2,h3,h4,figure{margin:0}
a{color:inherit;text-underline-offset:4px}
a:hover{text-decoration-thickness:3px}
button,a,select{min-height:44px}
a:focus-visible,button:focus-visible,select:focus-visible,textarea:focus-visible{outline:3px solid var(--ring);outline-offset:4px}
button,select{border:0;border-radius:var(--radius);padding:10px 14px;color:var(--foreground);background:var(--secondary)}
button:hover{background:var(--card);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--foreground) 22%,transparent)}
button:active{transform:translateY(1px)}
.page{max-width:1360px;padding:28px;margin:auto}
.definitions{position:absolute;width:0;height:0;overflow:hidden}
.topbar{display:flex;align-items:center;justify-content:space-between;gap:20px}
.topbar>p{font-weight:700}
.top-actions{display:flex;flex-wrap:wrap;gap:8px}
.intro{padding:36px 0 28px}
h1{font-size:clamp(34px,6vw,84px);line-height:1.04;letter-spacing:-.045em}
.intro>p{max-width:60ch;margin-top:18px}
.jump-links{display:flex;gap:12px 22px;flex-wrap:wrap;margin-top:14px}
.jump-links a{display:inline-flex;align-items:center;font-weight:700}
.directions-bar{display:flex;flex-direction:column;gap:18px;margin-top:40px}
.directions-bar h2{font-size:clamp(26px,3vw,36px)}
.directions-intro{margin-top:8px;max-width:64ch;color:var(--muted-foreground)}
.directions-toolbar{display:flex;align-items:center;justify-content:space-between;gap:12px 20px;flex-wrap:wrap}
.category-filters{display:flex;gap:8px;flex-wrap:wrap}
.filter-button{font-size:14px;font-weight:600;padding:10px 14px}
.filter-button[aria-pressed=true]{background:var(--primary);color:var(--primary-foreground);font-weight:700}
.filter-button[aria-pressed=true]:hover{background:var(--primary);color:var(--primary-foreground);box-shadow:none}
.board-controls{display:flex;gap:8px;flex-wrap:wrap}
.board-controls button{font-size:14px;font-weight:600}
.overview{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:12px;margin-top:20px;scroll-margin-top:24px}
.overview>a{padding:16px;border-radius:var(--radius);background:var(--brand-ink);color:var(--brand-paper);text-decoration:none;display:flex;flex-direction:column;justify-content:space-between;gap:14px;min-height:152px;min-width:0;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--brand-paper) 16%,transparent)}
.overview>a:hover .overview-name{text-decoration:underline;text-decoration-thickness:2px}
.overview>a:hover{box-shadow:inset 0 0 0 2px color-mix(in srgb,var(--brand-paper) 42%,transparent)}
.overview .short-logo{color:var(--brand-tint);width:54px}
.overview-text{display:flex;flex-direction:column;gap:3px;min-width:0}
.overview-name{font-size:16px;font-weight:700;line-height:1.25;color:var(--brand-paper);overflow-wrap:break-word}
.overview-category{font-size:12px;font-weight:500;line-height:1.35;color:var(--brand-paper);overflow-wrap:break-word}
.overview-swatches{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px;width:100%}
.overview-swatches i{display:block;height:14px;border-radius:2px;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--brand-paper) 28%,transparent)}
.logo{display:block;max-width:100%;height:auto;overflow:visible;flex-shrink:0}
.logo.full-logo{width:100%}
.logo.short-logo{width:70px}
.photo{background-size:cover;background-position:center;background-repeat:no-repeat}
.photo[data-photo=cotton]{background-image:var(--photo-cotton)}
.photo[data-photo=polyester]{background-image:var(--photo-polyester)}
.photo[data-photo=dyed]{background-image:var(--photo-dyed)}
.direction-group{margin-top:36px;scroll-margin-top:24px}
.category-heading{font-size:18px;font-weight:800;letter-spacing:-.02em;color:var(--muted-foreground);scroll-margin-top:24px}
.direction{margin-top:64px;scroll-margin-top:24px}
.direction-group .direction{margin-top:14px;background:var(--card);border-radius:var(--radius)}
.direction-summary{display:flex;align-items:center;gap:18px;flex-wrap:wrap;min-height:44px;padding:16px 20px;list-style:none;cursor:pointer}
.direction-summary::-webkit-details-marker{display:none}
.direction-summary:hover{background:var(--background)}
.direction-summary:focus-visible{outline:3px solid var(--ring);outline-offset:-3px}
.direction-summary>.short-logo{width:52px;flex-shrink:0}
.summary-text{flex:1;min-width:160px;overflow-wrap:break-word}
.direction-name{display:block;font-size:20px;font-weight:800;letter-spacing:-.02em}
.summary-meta{display:block;margin-top:4px;font-size:13px;color:var(--muted-foreground)}
.summary-swatches{display:flex;gap:6px;flex-wrap:wrap}
.summary-swatches i{width:22px;height:22px;display:block;border-radius:var(--radius);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--foreground) 16%,transparent)}
.direction-summary::after{content:"";flex-shrink:0;width:12px;height:12px;border-right:2px solid currentColor;border-bottom:2px solid currentColor;transform:rotate(45deg);transition:transform .2s ease}
details.direction[open] .direction-summary::after{transform:rotate(225deg)}
.direction-body{padding:14px 22px 26px}
.direction-heading{display:flex;gap:28px;justify-content:space-between;align-items:flex-start;margin-bottom:22px}
.direction-note{margin-top:0;max-width:60ch;color:var(--muted-foreground)}
h2{font-size:clamp(28px,3vw,40px);line-height:1.1;letter-spacing:-.04em}
h3{font-size:18px;line-height:1.3;letter-spacing:-.02em}
.start-button,.use-button{flex-shrink:0;font-size:14px;font-weight:700;white-space:nowrap}
.direction-grid{display:grid;grid-template-columns:minmax(0,.8fr) minmax(0,1.6fr);gap:28px;align-items:start}
.identity-column,.application-column{min-width:0}
.logo-sheet{margin-top:14px;padding:24px;background:var(--brand-paper);color:var(--brand-ink);min-height:152px;display:flex;flex-direction:column;justify-content:center;gap:22px;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--brand-ink) 12%,transparent)}
.logo-small-row{display:flex;align-items:center;justify-content:space-between;gap:16px}
.logo-small-row .short-logo{width:68px}
.logo-small-row span{font-size:14px}
.colour-strip{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;margin-top:14px}
.colour-strip>div{min-width:0}
.colour-strip i{height:40px;display:block;margin-bottom:6px;border-radius:2px;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--foreground) 16%,transparent)}
.colour-strip span{display:block;font-size:13px;font-variant-numeric:tabular-nums}
.mono-proof{margin-top:14px;padding:16px 18px;background:var(--print-paper);color:var(--print-ink);border:1px solid color-mix(in srgb,var(--print-ink) 16%,transparent);display:flex;flex-direction:column;gap:12px}
.mono-proof-marks{display:flex;align-items:center;justify-content:space-between;gap:16px}
.mono-proof .full-logo{width:min(68%,220px);color:var(--print-ink)}
.mono-proof .short-logo{width:46px;color:var(--print-ink)}
.mono-proof-label{font-size:12px;line-height:1.4;color:var(--print-ink)}
.type-specimen{padding:22px;margin-top:18px;background:var(--background)}
.type-specimen h3{font-size:16px}
.display-sample{font-family:var(--display);font-weight:var(--display-weight);font-size:clamp(26px,2.4vw,34px);line-height:1.13;letter-spacing:-.035em;margin-top:14px}
.body-sample{font-family:var(--reading);margin-top:12px}
.number-sample{font-family:var(--reading);margin-top:14px;font-variant-numeric:tabular-nums}
.application-title{margin-top:20px}
.applications{display:grid;grid-template-columns:88px minmax(0,1fr);gap:12px;margin-top:14px}
.avatar{background:var(--brand-ink);color:var(--brand-tint);display:grid;place-items:center;aspect-ratio:1;align-self:start;padding:16px;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--brand-paper) 16%,transparent)}
.avatar .short-logo{width:100%}
.paper-header{background:var(--brand-paper);color:var(--brand-ink);padding:16px 18px;min-width:0;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--brand-ink) 12%,transparent)}
.paper-header .full-logo{max-width:200px;margin-bottom:10px}
.paper-header p{font-size:13px;overflow-wrap:anywhere}
.email-signature{margin-top:16px;padding:18px 20px;background:var(--brand-paper);color:var(--brand-ink);font-family:var(--reading);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--brand-ink) 12%,transparent)}
.email-signature h4{font-size:14px;margin-bottom:12px}
.email-signature .full-logo{max-width:220px;margin-bottom:10px}
.email-signature p{font-size:13px;overflow-wrap:anywhere}
.website{--site-ground:var(--brand-paper);--site-ink:var(--brand-ink);--site-action:var(--brand-action);--site-action-ink:var(--brand-action-ink);--ring:var(--site-ink);font-family:var(--reading);background:var(--site-ground);color:var(--site-ink);padding:24px;margin-top:14px;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--site-ink) 14%,transparent)}
.website .photo{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--site-ink) 14%,transparent)}
.site-header{display:flex;align-items:center;gap:18px}
.site-header>.full-logo{width:min(55%,220px);margin-right:auto}
.site-header a{display:inline-flex;align-items:center;font-size:14px;text-decoration:none}
.site-header a:hover{text-decoration:underline}
.site-hero{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,.8fr);gap:24px;align-items:center;margin-top:24px}
.hero-copy h4{font-family:var(--display);font-weight:var(--display-weight);font-size:clamp(28px,3vw,42px);line-height:1.08;letter-spacing:-.035em}
.hero-copy p{margin-top:16px;max-width:31ch;font-size:16px}
.site-action{margin-top:20px;display:inline-flex;align-items:center;justify-content:center;padding:10px 14px;border-radius:var(--radius);font-size:14px;font-weight:700;background:var(--site-action);color:var(--site-action-ink);text-decoration:none;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--site-ink) 14%,transparent)}
.site-action:hover{text-decoration:underline}
.hero-photo{height:230px;background-position:50% 45%}
.product-row{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-top:22px;scroll-margin-top:24px}
.product-row>div{min-width:0}
.product-row .photo{height:88px}
.product-row p{font-size:13px;margin-top:8px}
.site-footer{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-top:18px;font-size:13px}
.website[data-layout=editorial] .hero-photo{order:-1;height:245px}
.website[data-layout=editorial] .site-hero{grid-template-columns:minmax(0,.9fr) minmax(0,1fr)}
.website[data-layout=catalogue] .site-hero{display:block}
.website[data-layout=catalogue] .hero-photo{display:none}
.website[data-layout=catalogue] .hero-copy{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr);gap:0 24px;align-items:start}
.website[data-layout=catalogue] .hero-copy h4{grid-row:span 2}
.website[data-layout=catalogue] .hero-copy p{margin-top:0}
.website[data-layout=catalogue] .site-action{justify-self:start;margin-top:16px}
.website[data-layout=catalogue] .product-row .photo{height:160px}
.website[data-layout=poster] .site-hero{display:block;background:var(--brand-tint);color:var(--brand-ink);padding:26px;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--brand-ink) 12%,transparent)}
.website[data-layout=poster] .hero-copy h4{color:var(--brand-ink);font-size:clamp(30px,4vw,52px);max-width:15ch}
.website[data-layout=poster] .hero-copy p{color:var(--brand-ink);max-width:52ch}
.website[data-layout=poster] .site-action{background:var(--brand-action);color:var(--brand-action-ink);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--brand-ink) 18%,transparent)}
.website[data-layout=poster] .hero-photo{display:none}
.website[data-layout=poster] .product-row .photo{height:128px}
.website[data-layout=trade] .site-hero{display:block}
.website[data-layout=trade] .hero-copy h4{font-size:clamp(25px,2.8vw,36px);max-width:24ch}
.website[data-layout=trade] .hero-photo{height:175px;margin-top:18px;background-position:50% 40%}
.website[data-layout=trade] .product-row .photo{height:142px}
.card-title{margin-top:24px}
.card-pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;margin-top:14px;align-items:stretch}
.card-figure{min-width:0;margin:0;display:flex;flex-direction:column}
.card-figure figcaption{margin-top:8px;font-size:13px;color:var(--muted-foreground)}
.card-face{min-width:0;width:100%;flex:1;aspect-ratio:1.75;min-height:176px;padding:22px;font-family:var(--reading);display:flex;flex-direction:column;justify-content:space-between;gap:14px}
.card-front{background:var(--brand-ink);color:var(--brand-paper);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--brand-paper) 16%,transparent)}
.card-brand{max-width:100%}
.card-front .full-logo{width:100%;max-width:280px}
.card-front .short-logo{width:84px;color:var(--brand-tint)}
.card-trade{display:flex;flex-direction:column;gap:3px;font-size:13px;line-height:1.45}
.card-front[data-card=initials] .card-brand{flex:1;display:grid;place-items:center}
.card-front[data-card=light]{background:var(--brand-paper);color:var(--brand-ink);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--brand-ink) 14%,transparent)}
.card-front[data-card=accent]{background:var(--brand-paper);color:var(--brand-ink);border-left:14px solid var(--brand-action);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--brand-ink) 14%,transparent)}
.card-front[data-card=centred]{background:var(--brand-ink);color:var(--brand-paper);justify-content:center;align-items:center;text-align:center;gap:16px}
.card-front[data-card=centred] .card-brand{width:100%;display:flex;justify-content:center}
.card-front[data-card=centred] .full-logo{max-width:250px}
.card-front[data-card=centred] .card-trade{align-items:center;text-align:center}
.card-back{background:var(--brand-tint);color:var(--brand-ink);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--brand-ink) 12%,transparent)}
.card-back-body{min-width:0}
.card-back h4{font-family:var(--display);font-size:17px;margin-bottom:10px;font-weight:var(--display-weight);line-height:1.2}
.card-back p{font-size:13px;line-height:1.55;overflow-wrap:anywhere}
.card-back .short-logo{width:42px;align-self:flex-end}
.sample-section{margin-top:64px;scroll-margin-top:24px}
.section-intro{margin-top:12px;max-width:60ch;color:var(--muted-foreground)}
.lettering-list{display:grid;gap:14px;margin-top:24px}
.lettering-row{display:grid;grid-template-columns:minmax(190px,240px) minmax(0,1fr) 92px auto;gap:24px;align-items:center;padding:22px 24px;background:var(--card);border-radius:var(--radius)}
.lettering-row h3{font-size:18px}
.lettering-face{font-size:13px;font-weight:600;margin-top:6px;color:var(--foreground)}
.lettering-note{font-size:13px;margin-top:4px;line-height:1.45;color:var(--muted-foreground)}
.lettering-name,.lettering-full{min-width:0}
.lettering-full .full-logo{max-width:540px}
.logo-sizes{display:flex;flex-direction:column;gap:12px}
.logo-sizes>.short-logo{width:68px}
.micro-marks{display:flex;gap:12px;align-items:center}
.micro-marks>.logo:first-child{width:32px;height:32px}
.micro-marks>.logo:last-child{width:16px;height:16px}
.font-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin-top:24px}
.font-card{padding:24px;background:var(--card);min-width:0;border-radius:var(--radius)}
.font-card-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.font-card h3{font-size:16px}
.font-card .display-sample{font-size:36px}
.font-card .number-sample{font-size:19px}
.mix-controls{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;padding:24px;background:var(--card);margin-top:24px;border-radius:var(--radius)}
.mix-controls label{display:flex;flex-direction:column;gap:8px;font-size:14px}
.mix-controls select{width:100%;min-width:0}
.mix-preview{margin-top:24px}
.mix-preview .direction-grid{grid-template-columns:minmax(0,1.45fr) minmax(0,1fr);gap:24px;align-items:start}
.mix-left,.mix-right{min-width:0}
.mix-preview .website{margin-top:0}
.mix-preview .mono-proof{margin-top:16px}
.mix-preview .card-pair{grid-template-columns:1fr;gap:16px;margin-top:0}
.mix-preview .card-face{min-height:184px;aspect-ratio:1.95}
.mix-preview .applications{margin-top:16px}
.mix-preview .card-back .short-logo{width:44px}
.extra-applications{margin-top:32px}
.extra-title{font-size:18px;letter-spacing:-.02em}
.extra-intro{margin-top:8px;max-width:60ch;color:var(--muted-foreground)}
.extra-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin-top:16px;align-items:stretch}
.app-sample{min-width:0;margin:0;display:flex;flex-direction:column}
.app-sample figcaption{margin-top:8px;font-size:13px;color:var(--muted-foreground)}
.social-cover{grid-column:1/-1}
.social-banner{background:var(--brand-ink);color:var(--brand-paper);aspect-ratio:auto;min-height:148px;max-height:190px;display:flex;align-items:center;justify-content:space-between;gap:24px;padding:22px 28px;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--brand-paper) 16%,transparent)}
.social-copy{flex:1;min-width:0}
.social-copy .full-logo{width:min(100%,280px);color:var(--brand-paper)}
.social-line{margin-top:10px;font-family:var(--reading);font-size:14px;color:var(--brand-paper)}
.social-place{margin-top:2px;font-family:var(--reading);font-size:13px;color:var(--brand-tint)}
.social-banner>.short-logo{width:62px;color:var(--brand-tint)}
.shade-face{background:var(--brand-tint);color:var(--brand-ink);padding:24px 26px;min-height:248px;flex:1;display:flex;flex-direction:column;justify-content:space-between;gap:20px;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--brand-ink) 12%,transparent)}
.shade-top .full-logo{width:min(100%,240px);color:var(--brand-ink)}
.shade-body{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap}
.shade-title{font-family:var(--display);font-weight:var(--display-weight);font-size:clamp(24px,2.4vw,30px);line-height:1.1;letter-spacing:-.03em}
.shade-list{list-style:none;margin:10px 0 0;padding:0;display:flex;flex-direction:column;gap:4px;font-family:var(--reading);font-size:14px}
.shade-contact{font-size:13px;line-height:1.6;overflow-wrap:anywhere}
.envelope-face{background:var(--brand-paper);color:var(--brand-ink);border-left:14px solid var(--brand-action);padding:24px 26px;min-height:248px;flex:1;display:flex;flex-direction:column;justify-content:space-between;gap:20px;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--brand-ink) 12%,transparent)}
.envelope-top{display:flex;align-items:center;justify-content:space-between;gap:12px 16px;flex-wrap:wrap}
.envelope-top .full-logo{width:min(54%,200px);color:var(--brand-ink)}
.envelope-line{font-size:13px;font-weight:700}
.envelope-address{font-style:normal;font-size:13px;line-height:1.65;overflow-wrap:anywhere}
.mix-actions{display:flex;gap:12px;flex-wrap:wrap;margin-top:24px}
.mix-actions button{background:var(--primary);color:var(--primary-foreground)}
.mix-actions button:hover{background:var(--primary);color:var(--primary-foreground);outline:2px solid var(--ring);outline-offset:2px;box-shadow:none}
.selection-note{margin-top:18px;max-width:60ch}
.selection-text{display:block;width:100%;min-height:188px;margin-top:12px;background:var(--card);color:var(--foreground);padding:16px;border:0;resize:vertical;border-radius:var(--radius);font-size:14px}
.status{min-height:24px;margin-top:10px;font-size:14px;color:var(--muted-foreground)}
.footnote{margin-top:48px;max-width:60ch;font-size:14px;color:var(--muted-foreground)}
details{margin-top:24px;font-size:14px}
summary{cursor:pointer;min-height:44px}
details p{max-width:60ch;margin-top:12px}
details pre{white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.5 var(--font-sans);max-height:300px;overflow:auto;background:var(--card);padding:16px}
footer{padding-bottom:24px}
[data-theme=dark] .website{--site-ground:var(--brand-ink);--site-ink:var(--brand-paper);--site-action:var(--brand-tint);--site-action-ink:var(--brand-ink)}
[data-preview=phone] .website{width:min(100%,360px);margin-left:auto;margin-right:auto}
.website[data-phone=true]{padding:20px}
.website[data-phone=true] .site-header{gap:12px}
.website[data-phone=true] .site-header>.full-logo{width:62%}
.website[data-phone=true] .site-header a:last-child{display:none}
.website[data-phone=true] .site-hero{display:flex;flex-direction:column;align-items:stretch}
.website[data-phone=true] .hero-copy h4{font-size:clamp(24px,7vw,30px)}
.website[data-phone=true] .hero-photo{height:180px;order:0}
.website[data-phone=true][data-layout=catalogue] .hero-copy{display:block}
.website[data-phone=true][data-layout=catalogue] .hero-copy p{margin-top:14px}
.website[data-phone=true] .product-row .photo{height:82px}
.website[data-phone=true] .site-footer span:last-child{display:none}
@media(max-width:1100px){
  .overview{grid-template-columns:repeat(3,minmax(0,1fr))}
  .page{padding:22px}
  .direction-grid{grid-template-columns:minmax(0,.78fr) minmax(0,1.3fr);gap:20px}
  .identity-column .applications{grid-template-columns:68px minmax(0,1fr)}
  .paper-header{padding:14px}
  .website{padding:20px}
  .site-header{gap:12px}
  .hero-copy h4{font-size:32px}
  .site-hero{gap:18px}
  .hero-photo{height:210px}
  .card-face{padding:18px;min-height:180px;aspect-ratio:auto}
  .card-back h4{font-size:16px}
  .colour-strip{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
  .colour-strip i{height:28px}
  .logo-sheet,.type-specimen{padding:20px}
  .lettering-row{grid-template-columns:minmax(170px,210px) minmax(0,1fr) 82px auto;gap:18px}
  .mix-preview .direction-grid{grid-template-columns:minmax(0,1.25fr) minmax(0,1fr)}
}
@media(max-width:850px){
  .direction-grid,.mix-preview .direction-grid{grid-template-columns:1fr}
  .identity-column{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:0 20px}
  .identity-column>h3:first-child{grid-column:1/-1}
  .identity-column .logo-sheet{grid-column:1}
  .identity-column .colour-strip{grid-column:1;margin-top:14px;align-self:start}
  .identity-column .type-specimen{grid-column:2;grid-row:2/span 2;margin-top:14px}
  .identity-column .mono-proof{grid-column:1/-1;margin-top:16px}
  .identity-column .application-title{grid-column:1/-1;margin-top:20px}
  .identity-column .applications{grid-column:1/-1;grid-template-columns:80px minmax(0,1fr)}
  .paper-header .full-logo{max-width:260px}
  .paper-header{padding:18px}
  .direction-heading{gap:20px}
  .start-button{max-width:190px}
  .application-column{margin-top:8px}
  .overview{grid-template-columns:repeat(3,minmax(0,1fr))}
  .overview>a{min-height:142px}
  .lettering-row{grid-template-columns:minmax(0,1fr) auto;gap:16px 20px;align-items:start}
  .lettering-name{grid-column:1}
  .lettering-row .use-button{grid-column:2;justify-self:end}
  .lettering-full{grid-column:1;align-self:center}
  .logo-sizes{grid-column:2;justify-self:end}
  .mix-controls{grid-template-columns:repeat(2,minmax(0,1fr))}
  .mix-preview .card-pair{grid-template-columns:repeat(2,minmax(0,1fr));margin-top:0}
  .mix-preview .applications{grid-template-columns:80px minmax(0,1fr)}
  .mix-preview .card-face{aspect-ratio:1.7;min-height:190px}
  .extra-grid{grid-template-columns:1fr}
  .social-cover{grid-column:auto}
  .shade-face,.envelope-face{min-height:210px}
}
@media(max-width:600px){
  .page{padding:16px}
  .topbar{align-items:flex-start;gap:12px}
  .topbar>p{font-size:14px;max-width:120px}
  .top-actions{justify-content:flex-end}
  .top-actions button{font-size:13px;padding:10px 12px}
  .intro{padding:24px 0 22px}
  .intro>p{font-size:16px}
  h1{font-size:34px}
  .directions-bar{margin-top:28px}
  .directions-toolbar{flex-direction:column;align-items:stretch}
  .board-controls{width:100%}
  .board-controls button{flex:1;padding:10px 8px;font-size:13px}
  .overview{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
  .overview>a{min-height:136px;padding:14px;gap:12px}
  .overview .short-logo{width:48px}
  .overview-name{font-size:15px;overflow-wrap:anywhere}
  .overview-category{overflow-wrap:anywhere}
  .direction{margin-top:40px}
  .direction-summary{padding:14px 16px;gap:12px}
  .direction-summary>.short-logo{width:44px}
  .summary-text{min-width:120px}
  .direction-name{font-size:18px}
  .summary-meta{font-size:12px}
  .summary-swatches i{width:18px;height:18px}
  .direction-body{padding:12px 16px 20px}
  .direction-heading{display:block}
  .direction-heading p{font-size:15px}
  .start-button{max-width:none;margin-top:14px}
  .direction-grid{gap:22px}
  .identity-column{display:block}
  .identity-column .logo-sheet{min-height:142px;padding:18px}
  .identity-column .colour-strip{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
  .colour-strip span{font-size:13px}
  .colour-strip i{height:30px}
  .mono-proof{padding:14px 16px}
  .mono-proof .short-logo{width:40px}
  .type-specimen{margin-top:18px;padding:18px}
  .display-sample,.font-card .display-sample{font-size:clamp(22px,7vw,32px)}
  .font-card .number-sample{font-size:16px}
  .applications,.identity-column .applications,.mix-preview .applications{grid-template-columns:72px minmax(0,1fr)}
  .website{padding:16px}
  .site-header{gap:12px}
  .site-header>.full-logo{width:62%}
  .site-header a:last-child{display:none}
  .site-hero,.website[data-layout=editorial] .site-hero{display:flex;flex-direction:column;align-items:stretch;gap:18px}
  .hero-copy h4,.website[data-layout=trade] .hero-copy h4{font-size:clamp(24px,7.4vw,34px)}
  .website[data-layout=poster] .site-hero{padding:18px}
  .website[data-layout=poster] .hero-copy h4{font-size:clamp(22px,7vw,32px)}
  .hero-photo,.website[data-layout=editorial] .hero-photo{height:190px;order:0}
  .website[data-layout=catalogue] .hero-copy{display:block}
  .website[data-layout=catalogue] .hero-copy p{margin-top:14px}
  .website[data-layout=catalogue] .site-action{margin-top:18px}
  .website[data-layout=catalogue] .product-row .photo,.product-row .photo{height:88px}
  .product-row{gap:8px}
  .product-row p{font-size:13px}
  .site-footer{font-size:13px}
  .site-footer span:last-child{display:none}
  .card-pair,.mix-preview .card-pair{grid-template-columns:1fr}
  .card-face,.mix-preview .card-face{aspect-ratio:auto;min-height:176px;padding:20px}
  .card-back p,.card-trade{font-size:14px}
  .card-back h4{font-size:18px}
  .card-front .full-logo{max-width:none}
  .card-back .short-logo{width:44px}
  .lettering-row{grid-template-columns:minmax(0,1fr) 76px;padding:18px;gap:14px 16px}
  .lettering-name{grid-column:1/-1}
  .lettering-full{grid-column:1}
  .logo-sizes{grid-column:2;justify-self:end}
  .lettering-row .use-button{grid-column:1/-1;justify-self:start}
  .font-grid{grid-template-columns:1fr}
  .font-card{padding:18px}
  .mix-controls{grid-template-columns:1fr;padding:18px;gap:14px}
  .social-banner{min-height:136px;max-height:none;padding:16px;gap:14px}
  .social-copy .full-logo{width:100%}
  .social-banner>.short-logo{width:48px}
  .shade-face,.envelope-face{padding:18px;min-height:196px}
  .envelope-top .full-logo{width:62%}
  .selection-text{min-height:150px}
  .sample-section{margin-top:44px}
  .jump-links{gap:8px 18px}
  .footnote{margin-top:32px}
}
@media(max-width:360px){
  .applications,.identity-column .applications,.mix-preview .applications{grid-template-columns:56px minmax(0,1fr)}
  .paper-header{padding:12px}
  .avatar{padding:10px}
}
@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}*,*::before,*::after{transition:none!important;animation:none!important}}
`;

const categoryLinks = activeCategories
  .map((c) => `<a href="#category-${slug(c)}" data-jump-category="${escape(c)}">${escape(c)}</a>`)
  .join("");
const top = `<div class="topbar"><p>Kataria Syntex<br/>Brand studio</p><div class="top-actions"><button type="button" id="theme-toggle" aria-pressed="false">Dark view</button><button type="button" id="phone-toggle" aria-pressed="false">Phone websites</button></div></div><header class="intro"><h1>Choose the whole identity.</h1><p>Logos, fonts, colours, visiting cards and website styles in one file. Start with a complete direction, then try your own combinations below.</p><nav class="jump-links" aria-label="Study sections"><a href="#directions">All directions</a>${categoryLinks}<a href="#lettering">All logos</a><a href="#typography">All fonts</a><a href="#mix">Mix your own</a></nav></header>`;

let firstBoard = true;
const directionGroups = activeCategories
  .map((category) => {
    const group = orderedDirections.filter((d) => d.category === category);
    if (!group.length) return "";
    const boards = group
      .map((d) => {
        const open = firstBoard;
        firstBoard = false;
        return board(d, open);
      })
      .join("");
    const id = `category-${slug(category)}`;
    return `<section class="direction-group" data-category="${escape(category)}" aria-labelledby="${id}"><h3 class="category-heading" id="${id}">${escape(category)}</h3>${boards}</section>`;
  })
  .join("");

const categoriesIntro = `${formatList(activeCategories.map((c) => c.toLowerCase())).replace(/^\w/, (ch) => ch.toUpperCase())} options.`;
const filterButtons = [
  `<button type="button" class="filter-button" data-filter="all" aria-pressed="true">All</button>`,
  ...activeCategories.map(
    (c) => `<button type="button" class="filter-button" data-filter="${escape(c)}" aria-pressed="false">${escape(c)}</button>`,
  ),
].join("");
const directionsBar = `<div class="directions-bar"><div><h2 id="complete-directions-heading">Complete directions</h2><p class="directions-intro">${escape(categoriesIntro)} Open a direction to compare its logo, colours, fonts, website and visiting card.</p></div><div class="directions-toolbar"><div class="category-filters" role="group" aria-label="Filter directions by category">${filterButtons}</div><div class="board-controls"><button type="button" id="expand-all">Expand all</button><button type="button" id="collapse-all">Collapse all</button></div></div></div>`;

const overview = `<nav class="overview" id="directions" aria-label="Complete brand directions">${orderedDirections
  .map(
    (d) =>
      `<a href="#${escape(d.id)}" data-category="${escape(d.category)}" style="${paletteStyle(d.palette)}">${mark(d.logo, "short")}<span class="overview-text"><span class="overview-name">${escape(d.title)}</span><span class="overview-category">${escape(d.category)}</span></span><span class="overview-swatches" aria-hidden="true"><i style="background:var(--brand-action)"></i><i style="background:var(--brand-tint)"></i><i style="background:var(--brand-paper)"></i></span></a>`,
  )
  .join("")}</nav>`;
const directionsBlock = `<section class="directions-block" aria-labelledby="complete-directions-heading">${directionsBar}${overview}${directionGroups}</section>`;

const lettering = `<section class="sample-section" id="lettering"><h2>Full names and their KS.</h2><p class="section-intro">Each short form reuses the exact K and S from its full wordmark. Compare the detail, type style and 32px / 16px icon sizes.</p><div class="lettering-list">${Object.entries(logos)
  .map(
    ([key, logo]) =>
      `<div class="lettering-row"><div class="lettering-name"><h3>${escape(logo.name)}</h3>${logo.face ? `<p class="lettering-face">${escape(logo.face)}</p>` : ""}${logo.note ? `<p class="lettering-note">${escape(logo.note)}</p>` : ""}</div><div class="lettering-full">${mark(key)}</div><div class="logo-sizes">${mark(key, "short")}<div class="micro-marks">${mark(key, "short")}${mark(key, "short")}</div></div><button type="button" class="use-button" data-use-logo="${escape(key)}">Use in mixer</button></div>`,
  )
  .join("")}</div></section>`;

const typography = `<section class="sample-section" id="typography"><h2>Font pairings.</h2><p class="section-intro">The first font is for headings, the second for reading text. Logo lettering stays a separate choice.</p><div class="font-grid">${Object.entries(fonts)
  .map(
    ([key, font]) =>
      `<div class="font-card" style="${fontStyle(key)}"><div class="font-card-head"><h3>${escape(font.label)}</h3><button type="button" class="use-button" data-use-font="${escape(key)}">Use in mixer</button></div><p class="display-sample">Yarn, shade<br/>and quantity.</p><p class="body-sample">${escape(font.description)}</p><p class="number-sample">Aa Rg · 0123456789</p></div>`,
  )
  .join("")}</div></section>`;

const mix = `<section class="sample-section" id="mix"><h2>Mix your own.</h2><p class="section-intro">Change one part at a time. The website, card, one-colour print test, profile image, letterhead and extra samples update together.</p><div class="mix-controls"><label>Start with a direction<select id="mix-direction"><option value="custom">Custom mix</option>${options(
  Object.fromEntries(orderedDirections.map((d) => [d.id, d.title])),
  initial.id,
)}</select></label><label>Colour scheme<select id="mix-palette">${options(palettes, initial.palette)}</select></label><label>Logo lettering<select id="mix-logo">${options(logos, initial.logo)}</select></label><label>Heading and body fonts<select id="mix-font">${options(fonts, initial.font)}</select></label><label>Visiting-card front<select id="mix-card">${options(cards, initial.card)}</select></label><label>Website layout<select id="mix-layout">${options(layouts, initial.layout)}</select></label></div><div class="mix-preview" id="mix-preview" style="${style(initial)}"><div class="direction-grid"><div class="mix-left">${website(initial, "mixed")}${monoProof(initial)}${emailSignature(initial)}</div><div class="mix-right">${cardPair(initial)}${applications(initial)}</div></div>${extraApplications(initial)}</div><div class="mix-actions"><button type="button" id="copy-choices">Copy my choices</button><button type="button" data-download="full">Download full-name SVG</button><button type="button" data-download="short">Download KS SVG</button><button type="button" id="save-choices">Save choices as text</button></div><p class="selection-note">Your draft combination</p><textarea class="selection-text" id="selection-text" readonly aria-label="Draft combination summary"></textarea><p class="status" id="status" role="status" aria-live="polite"></p></section>`;

const footer = `<footer><p class="footnote">These are brand studies. Website mail links open an email draft; nothing is submitted here. Your choices stay in this page until you copy or save them. Logo choice, final lettering, card production details and physical colour proofs remain open.</p><details><summary>Sources and font licences</summary><p>The full-name and KS samples share vector letterforms. Embedded font families: ${escape(formatList(fontFamilyNames))}. The three product photographs are existing illustrative repository images, shown without recolouring. Card contacts come from the shared company details. This file embeds its images, font files, notices and vector artwork; it makes no runtime asset requests.</p>${uniqueNotices
  .map(([name, file]) => `<details><summary>${escape(name)}: SIL Open Font License</summary><pre>${escape(readFileSync(assetPath(file), "utf8"))}</pre></details>`)
  .join("")}</details></footer>`;

const data = { categories: activeCategories, palettes, fonts, logos, directions: orderedDirections, cards, layouts, logoData };
const js = `
const data = ${JSON.stringify(data).replaceAll("<", "\\u003c")};
const state = {...data.directions[0]};
const root = document.documentElement;
const status = document.getElementById('status');
const preview = document.getElementById('mix-preview');
const summary = document.getElementById('selection-text');
const filterButtons = [...document.querySelectorAll('.filter-button')];
const overviewLinks = [...document.querySelectorAll('.overview > a')];
const directionGroups = [...document.querySelectorAll('.direction-group')];
const boardDetails = [...document.querySelectorAll('details.direction')];

function report(message) { status.textContent = message; }
function applyPalette(element, key) {
  for (const name of ['ink', 'action', 'actionInk', 'tint', 'paper']) {
    const value = data.palettes[key][name];
    if (value) element.style.setProperty('--brand-' + name.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase()), value);
  }
}
function updateLogos(element, key) {
  for (const svg of element.querySelectorAll('svg.logo')) {
    const kind = svg.classList.contains('short-logo') ? 'short' : 'full';
    svg.setAttribute('viewBox', data.logoData[key][kind + 'Box']);
    svg.querySelector('use').setAttribute('href', '#' + kind + '-' + key);
    svg.setAttribute('aria-label', (kind === 'full' ? 'Kataria Syntex' : 'KS') + ', ' + data.logos[key].name);
  }
}
function describe() {
  const custom = document.getElementById('mix-direction').value === 'custom';
  return [
    'Kataria Syntex brand draft',
    'Colours: ' + data.palettes[state.palette].name,
    'Logo: ' + data.logos[state.logo].name,
    'Heading + body: ' + data.fonts[state.font].label,
    'Card: ' + data.cards[state.card],
    'Website: ' + data.layouts[state.layout],
    'Category: ' + (custom ? 'Custom mix' : state.category),
    'Not a final approval.',
  ].join('\\n');
}
function syncPhone() {
  const enabled = root.dataset.preview === 'phone';
  for (const site of document.querySelectorAll('.website')) site.dataset.phone = String(enabled);
}
function draw(message = 'Draft preview updated.') {
  applyPalette(preview, state.palette);
  const font = data.fonts[state.font];
  preview.style.setProperty('--display', '"' + font.display + '"');
  preview.style.setProperty('--reading', '"' + font.body + '"');
  preview.style.setProperty('--display-weight', font.weight);
  updateLogos(preview, state.logo);
  preview.querySelector('.website').dataset.layout = state.layout;
  const heroPhoto = preview.querySelector('.hero-photo');
  heroPhoto.dataset.photo = state.photo;
  heroPhoto.setAttribute('aria-label', 'Illustrative ' + state.photo + ' yarn');
  const front = preview.querySelector('.card-front');
  front.dataset.card = state.card;
  const svg = front.querySelector('svg');
  const kind = state.card === 'initials' ? 'short' : 'full';
  svg.classList.remove('short-logo', 'full-logo');
  svg.classList.add(kind + '-logo');
  svg.setAttribute('viewBox', data.logoData[state.logo][kind + 'Box']);
  svg.querySelector('use').setAttribute('href', '#' + kind + '-' + state.logo);
  svg.setAttribute('aria-label', (kind === 'full' ? 'Kataria Syntex' : 'KS') + ', ' + data.logos[state.logo].name);
  for (const field of ['palette', 'logo', 'font', 'card', 'layout']) document.getElementById('mix-' + field).value = state[field];
  summary.value = describe();
  report(message);
  syncPhone();
}
function chooseDirection(key) {
  const direction = data.directions.find(item => item.id === key);
  if (!direction) return;
  Object.assign(state, direction);
  document.getElementById('mix-direction').value = key;
  draw();
}
function scrollToMix(focusId) {
  document.getElementById('mix').scrollIntoView({
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
  });
  document.getElementById(focusId).focus({ preventScroll: true });
}
function applyCategoryFilter(category) {
  for (const button of filterButtons) button.setAttribute('aria-pressed', String(button.dataset.filter === category));
  for (const link of overviewLinks) link.hidden = category !== 'all' && link.dataset.category !== category;
  for (const group of directionGroups) group.hidden = category !== 'all' && group.dataset.category !== category;
}

document.getElementById('theme-toggle').addEventListener('click', event => {
  const dark = root.dataset.theme !== 'dark';
  root.dataset.theme = dark ? 'dark' : 'light';
  event.currentTarget.textContent = dark ? 'Light view' : 'Dark view';
  event.currentTarget.setAttribute('aria-pressed', String(dark));
});
document.getElementById('phone-toggle').addEventListener('click', event => {
  const phone = root.dataset.preview !== 'phone';
  root.dataset.preview = phone ? 'phone' : 'wide';
  event.currentTarget.textContent = phone ? 'Wide websites' : 'Phone websites';
  event.currentTarget.setAttribute('aria-pressed', String(phone));
  syncPhone();
});
for (const button of filterButtons) {
  button.addEventListener('click', () => applyCategoryFilter(button.dataset.filter));
}
for (const link of document.querySelectorAll('[data-jump-category]')) {
  link.addEventListener('click', () => applyCategoryFilter('all'));
}
for (const link of overviewLinks) {
  link.addEventListener('click', () => {
    const board = document.getElementById(link.hash.slice(1));
    if (board) board.open = true;
  });
}
document.getElementById('expand-all').addEventListener('click', () => boardDetails.forEach(board => { board.open = true; }));
document.getElementById('collapse-all').addEventListener('click', () => boardDetails.forEach(board => { board.open = false; }));
document.getElementById('mix-direction').addEventListener('change', event => chooseDirection(event.target.value));
for (const field of ['palette', 'logo', 'font', 'card', 'layout']) {
  document.getElementById('mix-' + field).addEventListener('change', event => {
    state[field] = event.target.value;
    document.getElementById('mix-direction').value = 'custom';
    draw();
  });
}
for (const button of document.querySelectorAll('[data-start]')) {
  button.addEventListener('click', () => {
    chooseDirection(button.dataset.start);
    scrollToMix('mix-direction');
  });
}
for (const button of document.querySelectorAll('[data-use-logo]')) {
  button.addEventListener('click', () => {
    state.logo = button.dataset.useLogo;
    document.getElementById('mix-direction').value = 'custom';
    draw('Logo set to ' + data.logos[state.logo].name + ' in the mixer.');
    scrollToMix('mix-logo');
  });
}
for (const button of document.querySelectorAll('[data-use-font]')) {
  button.addEventListener('click', () => {
    state.font = button.dataset.useFont;
    document.getElementById('mix-direction').value = 'custom';
    draw('Fonts set to ' + data.fonts[state.font].label + ' in the mixer.');
    scrollToMix('mix-font');
  });
}
document.getElementById('copy-choices').addEventListener('click', async () => {
  try {
    if (!navigator.clipboard) throw new Error('clipboard unavailable');
    await navigator.clipboard.writeText(summary.value);
    report('Choices copied. Paste them into our chat.');
  } catch {
    summary.focus();
    summary.select();
    report('Choices selected. Use your device’s Copy command.');
  }
});
function download(content, type, name) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
for (const button of document.querySelectorAll('[data-download]')) {
  button.addEventListener('click', () => {
    const kind = button.dataset.download;
    const source = data.logoData[state.logo][kind];
    const colour = data.palettes[state.palette].ink;
    const artwork = source.replace('<svg', '<svg style="color:' + colour + '"');
    download(artwork, 'image/svg+xml', 'kataria-syntex-' + state.logo + '-' + (kind === 'full' ? 'wordmark' : 'ks') + '.svg');
    report('SVG exported in the current ink colour.');
  });
}
document.getElementById('save-choices').addEventListener('click', () => {
  download(summary.value, 'text/plain;charset=utf-8', 'kataria-syntex-brand-choices.txt');
  report('Choices saved as a text file.');
});
draw('Starting example only. Nothing has been chosen or saved.');
`;

const html = `<!doctype html><html lang="en" data-theme="light" data-preview="wide"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><meta name="color-scheme" content="light dark"/><title>Kataria Syntex | Complete brand studio</title><style>${css}</style></head><body><svg class="definitions" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><defs>${definitions}</defs></svg><main class="page">${top}${directionsBlock}${lettering}${typography}${mix}${footer}</main><script>${js}</script></body></html>`;
writeFileSync(target, html);
console.log(
  JSON.stringify({
    file: target,
    bytes: Buffer.byteLength(html),
    sources: { themes: themesPath, type: typePath },
    categories: activeCategories,
    directions: orderedDirections.length,
    palettes: Object.keys(palettes).length,
    logos: Object.keys(logos).length,
    fontPairings: Object.keys(fonts).length,
    fontFaces: fontAssets.length,
    images: Object.keys(photos).length,
  }),
);
