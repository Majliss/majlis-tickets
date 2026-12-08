"use strict";

// Diseño R1 entregado por Majlis. Este módulo solo compone el PDF: el QR,
// pago y validación siguen siendo responsabilidad del servidor principal.
const fs = require("fs");
const path = require("path");
const PDFDocument = require("pdfkit");
const QRCode = require("qrcode");

const W = 390, H = 590;
const X0 = 15, Y0 = 15, CW = 360, CH = 560, R = 18;
const C = { page: "#161616", ink: "#0B0B0B", gold: "#C89F5A", white: "#FFFFFF", qr: "#F4F0E8" };

function createTicketPdf({ root, ticket, event, attendee, qrValue }) {
  const assets = path.join(root, "data", "ticket-r1");
  const font = (file) => path.join(assets, "fonts", file);
  const styles = {
    caps: { file: font("Inter-SemiBold.ttf"), size: 8.5, spacing: 1.445 },
    capsIt: { file: font("SourceSerif4_10pt-Italic.ttf"), size: 10.5, spacing: 0 },
    number: { file: font("SourceSerif4_20pt-Medium.ttf"), size: 19, spacing: 0 },
    prefix: { file: font("SourceSerif4_18pt-Regular.ttf"), size: 18, spacing: 0 },
    city: { file: font("SourceSerif4_60pt-MediumItalic.ttf"), size: 80, spacing: -2 },
    value: { file: font("Inter-Medium.ttf"), size: 15.5, spacing: 0 },
    address: { file: font("Inter-Regular.ttf"), size: 10.5, spacing: 0 },
    name: { file: font("SourceSerif4_20pt-Medium.ttf"), size: 20, spacing: 0 },
    code: { file: font("IBMPlexMono-Medium.ttf"), size: 10, spacing: 1.2 },
    motto: { file: font("SourceSerif4_14pt-Italic.ttf"), size: 14, spacing: 0 }
  };
  const doc = new PDFDocument({ size: [W, H], margin: 0, info: { Title: `Entrada ${event.city} - ${ticket.code}`, Author: "Majlis" } });
  const chunks = [];
  doc.on("data", (chunk) => chunks.push(chunk));
  const done = new Promise((resolve, reject) => { doc.on("end", () => resolve(Buffer.concat(chunks))); doc.on("error", reject); });
  const width = (style, text) => {
    doc.font(style.file).fontSize(style.size);
    return doc.widthOfString(text, { characterSpacing: style.spacing }) + (text.length ? style.spacing : 0);
  };
  const text = (style, value, x, baseline, color, opacity = 1) => doc.font(style.file).fontSize(style.size).fillColor(color, opacity).text(value, X0 + x, Y0 + baseline, { baseline: "alphabetic", lineBreak: false, characterSpacing: style.spacing });
  const right = (style, value, edge, baseline, color, opacity = 1) => text(style, value, edge - (width(style, value) - style.spacing), baseline, color, opacity);
  const label = ([spanish, english], x, baseline, align = "left") => {
    const caps = spanish.toUpperCase(), capsWidth = width(styles.caps, caps), italicWidth = width(styles.capsIt, english);
    const left = align === "right" ? x - italicWidth - 6 - capsWidth : x;
    text(styles.caps, caps, left, baseline, C.gold);
    text(styles.capsIt, english, left + capsWidth + 6, baseline, C.gold, 0.8);
  };
  const clipCard = () => doc.roundedRect(X0, Y0, CW, CH, R).clip();

  // Fondo, luz y textura.
  doc.rect(0, 0, W, H).fill(C.page);
  doc.save(); clipCard(); doc.rect(X0, Y0, CW, CH).fill(C.ink);
  doc.save();
  doc.translate(X0 + 0.12 * CW, Y0).scale(1, 0.7 / 1.3);
  const gradient = doc.radialGradient(0, 0, 0, 0, 0, 1.3 * CW);
  gradient.stop(0, C.white, 0.055).stop(0.6, C.white, 0).stop(1, C.white, 0);
  doc.rect(-0.12 * CW - 1, -1, CW + 2, CH * 1.3 / 0.7 + 2).fill(gradient);
  doc.restore();
  doc.image(path.join(assets, "grain.png"), X0, Y0, { width: CW, height: CH });
  doc.restore();
  doc.roundedRect(X0 + 0.5, Y0 + 0.5, CW - 1, CH - 1, R - 0.5).lineWidth(1).strokeColor(C.white, 0.09).stroke();

  // Logo SVG del paquete, conservado como vector en PDFKit.
  const svg = fs.readFileSync(path.join(assets, "logo", "majlis-logo-claro.svg"), "utf8");
  const [, viewBox] = svg.match(/viewBox="([^"]+)"/) || [];
  const [vx, vy, , vh] = viewBox.split(/\s+/).map(Number);
  const paths = [...svg.matchAll(/<path d="([^"]+)" fill="([^"]+)"/g)].map((match) => ({ d: match[1], fill: match[2] }));
  const dots = [...svg.matchAll(/<circle cx="([^"]+)" cy="([^"]+)" r="([^"]+)" fill="([^"]+)"/g)].map((match) => ({ cx: Number(match[1]), cy: Number(match[2]), r: Number(match[3]), fill: match[4] }));
  doc.save().translate(X0 + 18, Y0 + 24).scale(21 / vh).translate(-vx, -vy);
  paths.forEach((part) => doc.path(part.d).fillColor(part.fill).fill("even-odd"));
  dots.forEach((dot) => doc.circle(dot.cx, dot.cy, dot.r).fillColor(dot.fill).fill());
  doc.restore();

  label(["Entrada", "Ticket"], 342, 29, "right");
  right(styles.number, `Nº ${ticket.number}`, 342, 54, C.white);
  label([event.edition, "Second table"], 18, 180);
  text(styles.prefix, event.prefix, 18, 215, C.white);
  const cityStyle = width(styles.city, event.city) <= 324 ? styles.city : { ...styles.city, size: styles.city.size * 324 / width(styles.city, event.city), spacing: -2 };
  text(cityStyle, event.city, 18, 282, C.white);
  doc.moveTo(X0 + 18, Y0 + 318.5).lineTo(X0 + 342, Y0 + 318.5).lineWidth(1).strokeColor(C.white, 0.12).stroke();
  label(["Fecha", "Date"], 18, 343); text(styles.value, event.date, 18, 367, C.white);
  label(["Hora", "Time"], 128.96, 343); text(styles.value, event.time, 128.96, 367, C.white);
  label(["Lugar", "Venue"], 342, 343, "right"); right(styles.value, event.venue, 342, 367, C.white);
  right(styles.address, event.address, 342, 383.4, C.white, 0.52);

  doc.roundedRect(X0 + 18, Y0 + 398, 132, 132, 10).fillColor(C.qr, 1).fill();
  const matrix = QRCode.create(qrValue, { errorCorrectionLevel: "M" }).modules;
  const unit = 116 / matrix.size;
  for (let row = 0; row < matrix.size; row += 1) for (let column = 0; column < matrix.size;) {
    if (!matrix.get(row, column)) { column += 1; continue; }
    let end = column; while (end < matrix.size && matrix.get(row, end)) end += 1;
    doc.rect(X0 + 26 + column * unit, Y0 + 406 + row * unit, (end - column) * unit, unit);
    column = end;
  }
  doc.fillColor(C.ink, 1).fill();

  label(["Asistente", "Guest"], 166, 412);
  let nameStyle = styles.name, lines = [attendee];
  for (let size = 20; size >= 15; size -= 1) {
    nameStyle = { ...styles.name, size }; lines = []; let current = "";
    attendee.split(/\s+/).forEach((word) => { const candidate = current ? `${current} ${word}` : word; if (!current || width(nameStyle, candidate) <= 176) current = candidate; else { lines.push(current); current = word; } });
    lines.push(current); if (lines.length <= 2 && lines.every((line) => width(nameStyle, line) <= 176)) break;
  }
  const lineHeight = nameStyle.size * 1.15;
  lines.forEach((line, index) => text(nameStyle, line, 166, 441 + index * lineHeight, C.white));
  text(styles.code, ticket.code, 166, 463 + (lines.length - 1) * lineHeight, C.white, 0.52);
  text(styles.motto, "Siempre hay una silla libre.", 166, 524.5, C.gold);

  doc.save(); clipCard(); doc.circle(X0 + CW / 2, Y0, 13).fillColor(C.page).fill(); doc.circle(X0 + CW / 2, Y0, 12.5).lineWidth(1).strokeColor(C.white, 0.09).stroke(); doc.restore();
  doc.end();
  return done;
}

module.exports = { createTicketPdf };
