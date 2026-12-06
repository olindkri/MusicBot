import { createCanvas, loadImage, GlobalFonts, Path2D } from "@napi-rs/canvas";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { formatDuration } from "../util/formatDuration.js";
import { MEDIA_ICONS } from "./mediaIcons.js";

// ---------------------------------------------------------------------------
// Renders the "now playing" card as a WebP buffer (keeps the transparent
// rounded corners at ~1/6 the size of PNG, so Discord's preview keeps up with
// the frequent re-uploads). The bot re-renders this on a
// short interval with the live player position, so the progress bar actually
// advances and reflects the true playback point (it freezes when paused). The
// requester chip and "next up" strip also update live as the queue changes.
//
// @napi-rs/canvas statically links Skia, so this needs no system libraries on
// alpine. It does need fonts registered explicitly (the image has none).
// ---------------------------------------------------------------------------

const FONT_DIR = fileURLToPath(new URL("../assets/fonts/", import.meta.url));
let fontsReady = false;
function ensureFonts() {
  if (fontsReady) return;
  GlobalFonts.registerFromPath(join(FONT_DIR, "Inter-Regular.otf"), "Inter");
  GlobalFonts.registerFromPath(join(FONT_DIR, "Inter-Medium.otf"), "Inter Medium");
  GlobalFonts.registerFromPath(join(FONT_DIR, "Inter-SemiBold.otf"), "Inter SemiBold");
  GlobalFonts.registerFromPath(join(FONT_DIR, "Inter-ExtraBold.otf"), "Inter ExtraBold");
  fontsReady = true;
}

// Generic remote image loader (artwork + avatars). The caller caches the
// returned image so per-tick re-renders never hit the network.
export async function fetchImage(url) {
  if (!url) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return await loadImage(buf);
  } catch {
    return null;
  }
}

function sourceStyle(name) {
  switch ((name || "").toLowerCase()) {
    case "youtube":     return { label: "YouTube",     accent: "#ff3b3b", dot: "#ff0000" };
    case "soundcloud":  return { label: "SoundCloud",  accent: "#ff7a29", dot: "#ff5500" };
    case "spotify":     return { label: "Spotify",     accent: "#1ed760", dot: "#1db954" };
    case "twitch":      return { label: "Twitch",      accent: "#a970ff", dot: "#9146ff" };
    case "bandcamp":    return { label: "Bandcamp",    accent: "#4ec3df", dot: "#1da0c3" };
    case "applemusic":  return { label: "Apple Music", accent: "#fc5c7d", dot: "#fa2d48" };
    case "deezer":      return { label: "Deezer",      accent: "#b57bff", dot: "#a238ff" };
    case "vkmusic":     return { label: "VK Music",    accent: "#5b8cff", dot: "#0077ff" };
    default:            return { label: name ? name[0].toUpperCase() + name.slice(1) : "Stream", accent: "#7c8cff", dot: "#5865f2" };
  }
}

function mixWhite(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  r = Math.round(r + (255 - r) * amt);
  g = Math.round(g + (255 - g) * amt);
  b = Math.round(b + (255 - b) * amt);
  return `rgb(${r},${g},${b})`;
}

function roundRect(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawCover(ctx, img, x, y, w, h) {
  const ir = img.width / img.height;
  const r = w / h;
  let dw, dh;
  if (ir > r) { dh = h; dw = h * ir; }
  else { dw = w; dh = w / ir; }
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

function ellipsize(ctx, text, maxW) {
  text = text || "";
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + "…").width > maxW) t = t.slice(0, -1);
  return t.replace(/\s+$/, "") + "…";
}

// Draw a pill (source badge / paused tag). Returns its right edge x.
// - `logoPath`: a 24x24 SVG path (Simple Icons) drawn as the leading glyph.
// - `dotColor`: fallback leading dot when there's no logo.
// - `icon: "pause"`: a small two-bar pause glyph (Inter has no pause char).
function drawPill(ctx, x, y, h, { text, textColor, bg, border, dotColor, icon, logoPath, logoColor }) {
  ctx.font = `600 22px "Inter SemiBold"`;
  const padX = 16;
  const gap = 9;
  const LOGO = 22;
  const logoW = logoPath ? LOGO + gap : 0;
  const dotW = (!logoPath && dotColor) ? 12 + gap : 0;
  const iconW = icon === "pause" ? 12 + gap : 0;
  const textW = ctx.measureText(text).width;
  const w = padX * 2 + logoW + dotW + iconW + textW;
  roundRect(ctx, x, y, w, h, h / 2);
  ctx.fillStyle = bg;
  ctx.fill();
  if (border) { ctx.lineWidth = 1.5; ctx.strokeStyle = border; ctx.stroke(); }
  let cx = x + padX;
  const midY = y + h / 2;
  if (logoPath) {
    const p = new Path2D(logoPath);
    ctx.save();
    ctx.translate(cx, midY - LOGO / 2);
    ctx.scale(LOGO / 24, LOGO / 24);
    ctx.fillStyle = logoColor || textColor;
    ctx.fill(p);
    ctx.restore();
    cx += logoW;
  } else if (dotColor) {
    ctx.beginPath();
    ctx.arc(cx + 6, midY, 6, 0, Math.PI * 2);
    ctx.fillStyle = dotColor;
    ctx.fill();
    cx += dotW;
  }
  if (icon === "pause") {
    ctx.fillStyle = textColor;
    ctx.fillRect(cx, midY - 8, 4, 16);
    ctx.fillRect(cx + 8, midY - 8, 4, 16);
    cx += iconW;
  }
  ctx.textBaseline = "middle";
  ctx.fillStyle = textColor;
  ctx.fillText(text, cx, midY + 1);
  ctx.textBaseline = "alphabetic";
  return x + w;
}

// Circular avatar (or an initial-letter placeholder), clipped to a circle.
function drawAvatar(ctx, img, cx, cy, d, { name, accent }) {
  const r = d / 2;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  if (img) {
    ctx.drawImage(img, cx - r, cy - r, d, d);
  } else {
    ctx.fillStyle = accent;
    ctx.fillRect(cx - r, cy - r, d, d);
    ctx.fillStyle = "#ffffff";
    ctx.font = `800 ${Math.round(d * 0.5)}px "Inter ExtraBold"`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText((name || "?").trim().charAt(0).toUpperCase() || "?", cx, cy + 1);
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
  }
  ctx.restore();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = "rgba(255,255,255,0.22)";
  ctx.stroke();
}

export async function renderNowPlayingCard(info, {
  positionMs = 0,
  paused = false,
  art = null,
  botName = "DJSmön",
  requesterName = null,
  requesterAvatar = null,
  nextTitle = null,
  queueCount = 0,
  repeatMode = "off",
  mascot = null,
} = {}) {
  ensureFonts();

  const W = 1000, H = 450, RAD = 28;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  const src = sourceStyle(info?.sourceName);

  roundRect(ctx, 0, 0, W, H, RAD);
  ctx.clip();

  // ---- Background: blurred artwork, or an accent-tinted gradient fallback ----
  if (art) {
    ctx.save();
    ctx.filter = "blur(26px)";
    drawCover(ctx, art, -60, -60, W + 120, H + 120);
    ctx.restore();
  } else {
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, "#22252f");
    g.addColorStop(1, "#0f1117");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    const rg = ctx.createRadialGradient(W * 0.82, H * 0.2, 20, W * 0.82, H * 0.2, W * 0.6);
    rg.addColorStop(0, src.accent + "55");
    rg.addColorStop(1, "#00000000");
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, W, H);
  }

  // Dark scrim so text stays readable over any artwork.
  const scrim = ctx.createLinearGradient(0, 0, W, 0);
  scrim.addColorStop(0, "rgba(9,9,14,0.94)");
  scrim.addColorStop(0.45, "rgba(9,9,14,0.80)");
  scrim.addColorStop(1, "rgba(9,9,14,0.42)");
  ctx.fillStyle = scrim;
  ctx.fillRect(0, 0, W, H);
  const vscrim = ctx.createLinearGradient(0, H * 0.4, 0, H);
  vscrim.addColorStop(0, "rgba(0,0,0,0)");
  vscrim.addColorStop(1, "rgba(0,0,0,0.42)");
  ctx.fillStyle = vscrim;
  ctx.fillRect(0, 0, W, H);

  // ---- Cover thumbnail ----
  const COVER = 300, CX = 52, CY = 75, CR = 20;
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.55)";
  ctx.shadowBlur = 26;
  ctx.shadowOffsetY = 10;
  roundRect(ctx, CX, CY, COVER, COVER, CR);
  ctx.fillStyle = "#000";
  ctx.fill();
  ctx.restore();
  ctx.save();
  roundRect(ctx, CX, CY, COVER, COVER, CR);
  ctx.clip();
  if (art) {
    drawCover(ctx, art, CX, CY, COVER, COVER);
  } else {
    ctx.fillStyle = "#1b1e27";
    ctx.fillRect(CX, CY, COVER, COVER);
    ctx.fillStyle = src.accent;
    ctx.font = `800 120px "Inter ExtraBold"`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("♪", CX + COVER / 2, CY + COVER / 2 + 6);
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
  }
  if (paused) {
    // Fade the cover and overlay a pause glyph until playback resumes.
    ctx.fillStyle = "rgba(0,0,0,0.55)";
    ctx.fillRect(CX, CY, COVER, COVER);
    const ccx = CX + COVER / 2, ccy = CY + COVER / 2;
    ctx.beginPath();
    ctx.arc(ccx, ccy, 58, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(0,0,0,0.40)";
    ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.96)";
    const bw = 16, bh = 56, gap = 16;
    roundRect(ctx, ccx - gap / 2 - bw, ccy - bh / 2, bw, bh, 5);
    ctx.fill();
    roundRect(ctx, ccx + gap / 2, ccy - bh / 2, bw, bh, 5);
    ctx.fill();
  }
  ctx.restore();
  roundRect(ctx, CX + 0.75, CY + 0.75, COVER - 1.5, COVER - 1.5, CR);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = "rgba(255,255,255,0.14)";
  ctx.stroke();

  // ---- Right column geometry ----
  // Right gutter (64px) is intentionally larger than the left (52px) so the
  // text/times/avatar aren't crowded against the border.
  const colX = CX + COVER + 44;   // 396
  const colRight = W - 64;        // 936
  const colW = colRight - colX;   // 540

  // ---- Requester chip (top-right): "REQUESTED BY" + name, with avatar ----
  if (requesterName) {
    const AV = 50;
    const avCx = colRight - AV / 2;
    const avCy = CY + AV / 2;
    drawAvatar(ctx, requesterAvatar, avCx, avCy, AV, { name: requesterName, accent: src.accent });
    const textRight = colRight - AV - 14;
    ctx.textAlign = "right";
    ctx.font = `600 13px "Inter SemiBold"`;
    ctx.fillStyle = "rgba(255,255,255,0.52)";
    ctx.fillText("REQUESTED BY", textRight, CY + 17);
    ctx.font = `600 24px "Inter SemiBold"`;
    ctx.fillStyle = "rgba(255,255,255,0.94)";
    const nameMax = colW - AV - 14 - 150; // keep clear of the source pill
    ctx.fillText(ellipsize(ctx, requesterName, Math.max(90, nameMax)), textRight, CY + 46);
    ctx.textAlign = "left";
  }

  // ---- Source indicator: just the brand logo (no pill/text), top-left ----
  const pillY = CY + 2, pillH = 38;
  const srcKey = (info?.sourceName || "").toLowerCase();
  const srcCenterY = pillY + pillH / 2;
  const logo = MEDIA_ICONS[srcKey];
  if (logo) {
    const ICON = 34;
    const p = new Path2D(logo);
    ctx.save();
    ctx.translate(colX, srcCenterY - ICON / 2);
    ctx.scale(ICON / 24, ICON / 24);
    ctx.fillStyle = src.accent;
    ctx.fill(p);
    ctx.restore();
  } else {
    // Unknown source with no bundled logo: fall back to a labelled pill.
    drawPill(ctx, colX, pillY, pillH, {
      text: src.label,
      textColor: "#ffffff",
      bg: "rgba(255,255,255,0.12)",
      border: "rgba(255,255,255,0.20)",
      dotColor: src.dot,
    });
  }

  // ---- Title / artist ----
  ctx.font = `800 48px "Inter ExtraBold"`;
  ctx.fillStyle = "#ffffff";
  ctx.fillText(ellipsize(ctx, info?.title || "Unknown title", colW), colX, 190);

  ctx.font = `600 27px "Inter SemiBold"`;
  ctx.fillStyle = "rgba(216,219,232,0.92)";
  ctx.fillText(ellipsize(ctx, info?.author || "Unknown artist", colW), colX, 228);

  // ---- Progress bar ----
  const barY = 280, barH = 12, barR = barH / 2;
  const dur = Number(info?.duration) || 0;
  const isLive = info?.isStream || !dur;
  const ratio = isLive ? 1 : Math.max(0, Math.min(1, positionMs / dur));
  const fillW = Math.max(barH, colW * ratio);

  roundRect(ctx, colX, barY, colW, barH, barR);
  ctx.fillStyle = "rgba(255,255,255,0.22)";
  ctx.fill();

  const fillGrad = ctx.createLinearGradient(colX, 0, colX + colW, 0);
  fillGrad.addColorStop(0, mixWhite(src.accent, 0.45));
  fillGrad.addColorStop(1, src.accent);
  ctx.save();
  roundRect(ctx, colX, barY, fillW, barH, barR);
  ctx.clip();
  ctx.fillStyle = fillGrad;
  ctx.fillRect(colX, barY, fillW, barH);
  ctx.restore();

  if (!isLive) {
    const knobX = colX + fillW;
    ctx.save();
    ctx.shadowColor = src.accent;
    ctx.shadowBlur = 16;
    ctx.beginPath();
    ctx.arc(knobX, barY + barH / 2, 13, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.restore();
  }

  // ---- Times ----
  ctx.font = `500 23px "Inter Medium"`;
  ctx.fillStyle = "rgba(203,206,218,0.92)";
  ctx.fillText(formatDuration(positionMs), colX, 324);
  ctx.textAlign = "right";
  if (isLive) {
    ctx.fillStyle = "#ff5252";
    ctx.fillText("● LIVE", colRight, 324);
  } else {
    ctx.fillText(formatDuration(dur), colRight, 324);
  }
  ctx.textAlign = "left";

  // ---- Bottom strip: divider + "NEXT UP" + wordmark ----
  const stripY = 398;
  ctx.strokeStyle = "rgba(255,255,255,0.09)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(CX, stripY);
  ctx.lineTo(colRight, stripY);
  ctx.stroke();

  const baseY = 428;

  // Wordmark, right-aligned at the column edge.
  ctx.font = `600 18px "Inter SemiBold"`;
  ctx.textAlign = "right";
  ctx.fillStyle = "rgba(255,255,255,0.42)";
  const mark = (botName || "DJSmön").toUpperCase();
  ctx.fillText(mark, colRight, baseY);
  const markW = ctx.measureText(mark).width;
  let leftEdge = colRight - markW; // left edge of the right-hand cluster so far

  // Mascot: a rotating silly-face "floating head" just left of the wordmark,
  // clear of the end-time above. Drawn after the divider so it stands in front
  // of it. Width follows the sprite's aspect; it overhangs the card's bottom
  // edge slightly (clipped) - only the faded-out neck sits down there.
  const MASCOT_H = 150, OVERHANG = 8;
  if (mascot) {
    const mw = Math.round(MASCOT_H * (mascot.width / mascot.height));
    const mx = leftEdge - mw; // the sprite's transparent side margin is the gap
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.45)";
    ctx.shadowBlur = 14;
    ctx.drawImage(mascot, mx, H + OVERHANG - MASCOT_H, mw, MASCOT_H);
    ctx.restore();
    leftEdge = mx + Math.round(mw * 0.1); // visible content starts ~10% in
  }

  // Loop indicator (left of the mascot / wordmark) when repeat is on.
  let rightReserved = (colRight - leftEdge) + (mascot ? 6 : 24);
  if (repeatMode && repeatMode !== "off") {
    ctx.font = `600 14px "Inter SemiBold"`;
    ctx.fillStyle = src.accent;
    const loopText = repeatMode === "track" ? "LOOP · TRACK" : "LOOP · QUEUE";
    ctx.fillText(loopText, colRight - rightReserved, baseY - 1);
    rightReserved += ctx.measureText(loopText).width + 22;
  }
  ctx.textAlign = "left";

  // Next-up (left), truncated to the space before the loop tag / wordmark.
  if (nextTitle) {
    let x = CX;
    ctx.font = `600 14px "Inter SemiBold"`;
    ctx.fillStyle = src.accent;
    const label = "NEXT UP";
    ctx.fillText(label, x, baseY - 1);
    x += ctx.measureText(label).width + 14;

    const extra = queueCount > 1 ? `   +${queueCount - 1} more` : "";
    ctx.font = `500 22px "Inter Medium"`;
    const extraW = extra ? ctx.measureText(extra).width : 0;
    const avail = colRight - rightReserved - x - extraW;
    ctx.fillStyle = "rgba(232,233,240,0.95)";
    ctx.fillText(ellipsize(ctx, nextTitle, Math.max(60, avail)), x, baseY);
    if (extra) {
      const titleW = ctx.measureText(ellipsize(ctx, nextTitle, Math.max(60, avail))).width;
      ctx.fillStyle = "rgba(255,255,255,0.42)";
      ctx.fillText(extra, x + titleW, baseY);
    }
  } else {
    ctx.font = `500 20px "Inter Medium"`;
    ctx.fillStyle = "rgba(255,255,255,0.34)";
    ctx.fillText("Queue is empty — add more with /play", CX, baseY);
  }

  // Encoded off the main thread; quality 90 is visually identical here.
  return canvas.encode("webp", 90);
}
