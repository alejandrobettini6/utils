import { abrir, ejecutar } from "./uso.js";

abrir("articulos-twitter");

const { PDFDocument } = globalThis.PDFLib;
const form = document.querySelector("#form");
const linkInput = document.querySelector("#link");
const fetchBtn = document.querySelector("#fetch");
const statusEl = document.querySelector("#status");
const result = document.querySelector("#result");
const authorEl = document.querySelector("#author");
const datesEl = document.querySelector("#post-dates");
const titleEl = document.querySelector("#title");
const preview = document.querySelector("#article-preview");
const downloadBtn = document.querySelector("#download");
const dock = document.querySelector("#download-dock");
const stickyDownloadBtn = document.querySelector("#sticky-download");
const closeDockBtn = document.querySelector("#close-dock");
const progressBox = document.querySelector("#download-progress");
const progressTrack = document.querySelector("#progress-track");
const progressFill = document.querySelector("#progress-fill");
const progressLabel = document.querySelector("#progress-label");
const state = { article: null, dockDismissed: false };
const HOSTS = new Set(["x.com", "www.x.com", "mobile.x.com", "twitter.com", "www.twitter.com", "mobile.twitter.com"]);

const downloadObserver = new IntersectionObserver(() => updateDockVisibility(), { threshold: 0 });
downloadObserver.observe(downloadBtn);

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  result.hidden = true;
  progressBox.hidden = true;
  datesEl.textContent = "";
  state.article = null;
  state.dockDismissed = false;
  dock.hidden = true;
  const parsed = parseLink(linkInput.value);
  if (!parsed) {
    setStatus("Pegá un link válido de X a un artículo o tuit largo.", "error");
    return;
  }
  if (parsed.isThread) {
    setStatus("Todavía no se pueden descargar threads. Pegá el link de un artículo o de un tuit largo individual.", "error");
    return;
  }

  fetchBtn.disabled = true;
  setStatus("Buscando el texto…");
  try {
    const found = await fetchPost(parsed.id);
    if (found.network) {
      setStatus("No se pudo consultar X. Revisá la conexión y probá de nuevo.", "error");
      return;
    }
    if (found.isThread) {
      setStatus("Este link pertenece a un thread. Todavía no se pueden descargar threads.", "error");
      return;
    }
    if (!found.post) {
      setStatus("No se encontró esa publicación. Puede ser privada, estar borrada o no estar disponible.", "error");
      return;
    }
    if (!found.post.text.trim()) {
      setStatus("X no devolvió el texto completo de esta publicación.", "error");
      return;
    }

    state.article = found.post;
    authorEl.textContent = found.post.author;
    datesEl.textContent = `Publicado: ${found.post.originalDate}`;
    titleEl.textContent = found.post.title;
    titleEl.hidden = !found.post.title;
    preview.textContent = found.post.text;
    result.hidden = false;
    updateDockVisibility();
    setStatus("Texto listo para descargar.", "ok");
    ejecutar("articulos-twitter");
  } catch {
    setStatus("No se pudo preparar el texto. Probá de nuevo con el link de la publicación.", "error");
  } finally {
    fetchBtn.disabled = false;
  }
});

downloadBtn.addEventListener("click", downloadPdf);
stickyDownloadBtn.addEventListener("click", downloadPdf);
closeDockBtn.addEventListener("click", () => {
  state.dockDismissed = true;
  updateDockVisibility();
});

function parseLink(raw) {
  let input = raw.trim();
  if (!/^https?:\/\//i.test(input)) input = `https://${input}`;
  let url;
  try { url = new URL(input); } catch { return null; }
  if (!HOSTS.has(url.hostname.toLowerCase())) return null;
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts[0] === "i" && parts[1] === "article" && /^\d+$/.test(parts[2] || "")) {
    return { id: parts[2], isThread: false, articleId: true };
  }
  if (parts.some((part) => ["thread", "threads"].includes(part.toLowerCase()))) return { isThread: true };
  const at = parts.findIndex((part) => ["status", "statuses"].includes(part.toLowerCase()));
  if (at < 0 || !/^\d+$/.test(parts[at + 1] || "")) return null;
  return { id: parts[at + 1], isThread: false };
}

async function fetchPost(id) {
  let network = false;
  for (const path of ["i/status", "status"]) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    const response = await fetch(`https://api.fxtwitter.com/${path}/${encodeURIComponent(id)}`, {
      referrerPolicy: "no-referrer",
      signal: controller.signal,
    }).catch(() => null).finally(() => clearTimeout(timeout));
    if (!response) { network = true; continue; }
    if (!response.ok) continue;
    const body = await response.json().catch(() => null);
    if (!body) continue;
    const tweet = body.tweet || body.status || body;
    if (!tweet || body.code && body.code !== 200) continue;
    const thread = tweet.thread || body.thread;
    if (Array.isArray(thread) && thread.filter(Boolean).length > 1) return { network: false, post: null, isThread: true };
    const article = tweet.article || body.article || null;
    const title = cleanText(article?.title || article?.metadata?.title || "");
    const articleText = article ? contentText(article.content ?? article.blocks ?? article.text) : "";
    const text = cleanText(articleText || tweet.text || tweet.raw_text?.text || body.text || "");
    const user = tweet.author || body.author || {};
    const name = cleanText(user.name || user.display_name || tweet.user_name || "");
    const handle = cleanText(user.screen_name || user.username || tweet.user_screen_name || "");
    const author = [name, handle ? `@${handle.replace(/^@/, "")}` : ""].filter(Boolean).join(" · ") || "Autor de X";
    const shownTitle = title || (article ? "Artículo de X" : "");
    if (text) {
      const originalDate = formatPostDate(tweet.created_at || tweet.createdAt || tweet.date || body.created_at || body.date, id);
      return { network: false, isThread: false, post: { author, title: shownTitle, text, originalDate } };
    }
  }
  const vxController = new AbortController();
  const vxTimeout = setTimeout(() => vxController.abort(), 12_000);
  const vxResponse = await fetch(`https://api.vxtwitter.com/Twitter/status/${encodeURIComponent(id)}`, {
    referrerPolicy: "no-referrer",
    signal: vxController.signal,
  }).catch(() => null).finally(() => clearTimeout(vxTimeout));
  if (!vxResponse) network = true;
  if (vxResponse?.ok) {
    const body = await vxResponse.json().catch(() => null);
    if (Array.isArray(body?.thread) && body.thread.filter(Boolean).length > 1) {
      return { network: false, post: null, isThread: true };
    }
    const text = cleanText(body?.text || "");
    if (text) {
      const name = cleanText(body.user_name || "");
      const handle = cleanText(body.user_screen_name || "");
      const author = [name, handle ? `@${handle.replace(/^@/, "")}` : ""].filter(Boolean).join(" · ") || "Autor de X";
      const originalDate = formatPostDate(body.date || body.created_at, id);
      return { network: false, isThread: false, post: { author, title: "", text, originalDate } };
    }
  }
  return { network, post: null };
}

function contentText(value) {
  if (!value) return "";
  if (typeof value === "string") {
    const parsed = value.trim().startsWith("{") || value.trim().startsWith("[") ? safeJson(value) : null;
    return parsed ? contentText(parsed) : value;
  }
  if (Array.isArray(value)) return value.map(contentText).filter(Boolean).join("\n\n");
  if (typeof value !== "object") return "";
  if (typeof value.text === "string") return value.text;
  if (typeof value.text === "object" && value.text) {
    const nestedText = contentText(value.text);
    if (nestedText) return nestedText;
  }
  const parts = ["content", "blocks", "children", "paragraphs", "items", "runs", "elements"]
    .map((key) => value[key] ? contentText(value[key]) : "").filter(Boolean);
  return parts.join("\n\n");
}

function safeJson(text) {
  try { return JSON.parse(text); } catch { return null; }
}

function cleanText(value) {
  return String(value || "").replace(/\r\n?/g, "\n").trim();
}

async function downloadPdf() {
  if (!state.article) return;
  downloadBtn.disabled = true;
  stickyDownloadBtn.disabled = true;
  progressBox.hidden = false;
  setProgress(0, "Preparando el PDF…");
  setStatus("Armando el PDF…");
  const downloadDate = formatPostDate(new Date(), "");
  try {
    const bytes = await createPdf({ ...state.article, downloadDate }, (percent, label) => setProgress(percent, label));
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = pdfName(state.article.title || state.article.author);
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    state.article.downloadDate = downloadDate;
    datesEl.textContent = `Publicado: ${state.article.originalDate} · Descargado: ${downloadDate}`;
    setStatus("PDF descargado.", "ok");
  } catch {
    setStatus("No se pudo armar el PDF en este navegador.", "error");
    progressBox.hidden = true;
  } finally {
    downloadBtn.disabled = false;
    stickyDownloadBtn.disabled = false;
  }
}

async function createPdf(article, onProgress) {
  const doc = await PDFDocument.create();
  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const margin = 72;
  const scale = 2;
  const bodySize = 12;
  const bodyLeading = bodySize * 1.65;
  const maxWidth = pageWidth - margin * 2;
  const title = article.title || "Publicación de X";
  const author = article.author;
  const body = article.text;
  await document.fonts.load("400 12px Nunito");
  await document.fonts.load("800 12px Nunito");
  await document.fonts.load("700 21.6px Fredoka");
  await document.fonts.ready;
  const measureCanvas = document.createElement("canvas");
  const measure = measureCanvas.getContext("2d");
  const pages = [[]];
  let y = 0;

  function newPage() {
    pages.push([]);
    y = pageHeight - margin;
  }

  function addLine(text, size, leading, bold = false, color = "#202027", weight = 400) {
    const font = bold
      ? `${size}px Fredoka, "Avenir Next", "Segoe UI", sans-serif`
      : `${weight} ${size}px Nunito, "Avenir Next", "Segoe UI", sans-serif`;
    measure.font = font;
    pages.at(-1).push({ text, y, font, color });
  }

  function ensureSpace(height) {
    if (y - height < margin + 24) newPage();
  }

  function drawWrapped(text, size, leading, bold = false, color = "#202027", weight = 400) {
    const font = bold
      ? `${size}px Fredoka, "Avenir Next", "Segoe UI", sans-serif`
      : `${weight} ${size}px Nunito, "Avenir Next", "Segoe UI", sans-serif`;
    measure.font = font;
    const paragraphs = String(text || "").split("\n");
    for (const paragraph of paragraphs) {
      if (!paragraph) {
        ensureSpace(leading);
        pages.at(-1).push({ text: "", y, font, color });
        y -= leading;
        continue;
      }
      const words = paragraph.split(/\s+/);
      let line = "";
      for (const word of words) {
        const candidate = line ? `${line} ${word}` : word;
        if (line && measure.measureText(candidate).width > maxWidth) {
          ensureSpace(leading);
          addLine(line, size, leading, bold, color, weight);
          measure.font = font;
          y -= leading;
          line = word;
        } else {
          line = candidate;
        }
      }
      if (line) {
        if (measure.measureText(line).width > maxWidth) {
          const pieces = splitLongWord(line, measure, maxWidth);
          for (const piece of pieces) {
            ensureSpace(leading);
            addLine(piece, size, leading, bold, color, weight);
            y -= leading;
          }
          continue;
        }
        ensureSpace(leading);
        addLine(line, size, leading, bold, color, weight);
        y -= leading;
      }
    }
  }

  y = pageHeight - margin;
  drawWrapped(title, 21.6, 28.8, true);
  y -= 4;
  drawWrapped(author, 12, 19.8, false, "#57575f", 800);
  y -= 15;
  drawWrapped(`Publicado: ${article.originalDate}\nDescargado: ${article.downloadDate}`, bodySize, bodyLeading, false, "#57575f");
  y -= bodyLeading;
  drawWrapped(body, bodySize, bodyLeading);
  onProgress?.(8, `Texto preparado. ${pages.length} página${pages.length === 1 ? "" : "s"} por armar…`);

  for (let index = 0; index < pages.length; index += 1) {
    const canvas = document.createElement("canvas");
    canvas.width = pageWidth * scale;
    canvas.height = pageHeight * scale;
    const ctx = canvas.getContext("2d");
    ctx.scale(scale, scale);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, pageWidth, pageHeight);
    ctx.fillStyle = "#66666d";
    ctx.font = '400 9px Nunito, "Avenir Next", "Segoe UI", sans-serif';
    ctx.textAlign = "center";
    const pageLabel = `${index + 1} / ${pages.length}`;
    ctx.fillText(pageLabel, pageWidth / 2, 36);
    ctx.textAlign = "left";
    for (const line of pages[index]) {
      if (!line.text) continue;
      ctx.font = line.font;
      ctx.fillStyle = line.color;
      ctx.fillText(line.text, margin, pageHeight - line.y);
    }
    ctx.fillStyle = "#73737a";
    ctx.font = '400 9px Nunito, "Avenir Next", "Segoe UI", sans-serif';
    ctx.textAlign = "center";
    ctx.fillText(pageLabel, pageWidth / 2, pageHeight - 36);
    const image = await doc.embedPng(await canvasBytes(canvas));
    const page = doc.addPage([pageWidth, pageHeight]);
    page.drawImage(image, { x: 0, y: 0, width: pageWidth, height: pageHeight });
    canvas.width = 0;
    canvas.height = 0;
    const percent = 8 + Math.round(86 * (index + 1) / pages.length);
    onProgress?.(percent, `Armando página ${index + 1} de ${pages.length} · ${percent}%`);
  }
  onProgress?.(95, "Guardando el PDF… 95%");
  const bytes = await doc.save();
  onProgress?.(100, "PDF listo para guardar · 100%");
  return bytes;
}

function splitLongWord(word, measure, maxWidth) {
  const parts = [];
  let part = "";
  for (const character of Array.from(word)) {
    if (part && measure.measureText(part + character).width > maxWidth) {
      parts.push(part);
      part = character;
    } else part += character;
  }
  if (part) parts.push(part);
  return parts;
}

function canvasBytes(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(async (blob) => {
      if (!blob) return reject(new Error("No se pudo preparar la página del PDF."));
      resolve(await blob.arrayBuffer());
    }, "image/png");
  });
}

function pdfSafe(value) {
  return String(value || "").replace(/[\u{10000}-\u{10FFFF}]/gu, "□").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
}

function pdfName(value) {
  const safe = pdfSafe(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
  return `${safe || "publicacion-x"}.pdf`;
}

function setStatus(text, kind) {
  statusEl.textContent = text;
  statusEl.hidden = !text;
  statusEl.className = `status${kind ? ` is-${kind}` : ""}`;
}

function setProgress(percent, text) {
  const value = Math.max(0, Math.min(100, Math.round(percent)));
  progressFill.style.width = `${value}%`;
  progressTrack.setAttribute("aria-valuenow", String(value));
  progressLabel.textContent = text;
}

function updateDockVisibility() {
  const rect = downloadBtn.getBoundingClientRect();
  const inlineVisible = !result.hidden && rect.bottom > 0 && rect.top < window.innerHeight && rect.right > 0 && rect.left < window.innerWidth;
  dock.hidden = !state.article || inlineVisible || state.dockDismissed;
}

function formatPostDate(value, id) {
  let date = value instanceof Date ? value : null;
  if (!date && /^\d+$/.test(String(value || ""))) {
    const numeric = Number(value);
    date = new Date(numeric < 100_000_000_000 ? numeric * 1000 : numeric);
  } else if (!date && value) {
    date = new Date(value);
  }
  if ((!date || Number.isNaN(date.getTime())) && /^\d+$/.test(String(id || ""))) {
    try {
      date = new Date(Number((BigInt(id) >> 22n) + 1288834974657n));
    } catch {
      date = null;
    }
  }
  if (!date || Number.isNaN(date.getTime())) return "No disponible";
  return new Intl.DateTimeFormat("es-AR", { dateStyle: "long", timeStyle: "short" }).format(date);
}
