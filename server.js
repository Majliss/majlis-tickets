"use strict";

/*
 * Servidor de Tickets Majlis.
 * Las claves se leen únicamente desde variables de entorno:
 *   STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET y APP_BASE_URL.
 * Nunca deben añadirse a HTML, JS del navegador ni al repositorio.
 */
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const Module = require("module");
const path = require("path");
const querystring = require("querystring");
const dotenv = require("dotenv");
const mysql = require("mysql2/promise");
const PDFDocument = require("pdfkit");
const QRCode = require("qrcode");
const { createTicketPdf } = require("./ticket-r1");

const root = __dirname;
// pdfkit carga estas métricas de fuentes de forma dinámica. Al empaquetar con
// esbuild se pierde su mapa de imports, así que las resolvemos desde la app.
const resolveModuleFilename = Module._resolveFilename;
Module._resolveFilename = function(request, parent, isMain, options) {
  if (typeof request === "string" && request.startsWith("#standard-fonts/")) {
    return path.join(root, "standard-fonts", `${request.slice("#standard-fonts/".length)}.cjs`);
  }
  return resolveModuleFilename.call(this, request, parent, isMain, options);
};
const envPath = path.join(root, ".env");
// En cPanel pueden existir variables vacías heredadas de la aplicación.
// Solo las claves Stripe deben venir siempre del .env privado; el resto
// (especialmente MySQL) permanece gestionado por cPanel.
const loadedEnv = dotenv.config({ path: envPath, quiet: true });
for (const name of ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "STRIPE_TEST_SECRET_KEY", "STRIPE_TEST_WEBHOOK_SECRET"]) {
  if (loadedEnv.parsed?.[name]) process.env[name] = loadedEnv.parsed[name];
}
const invitationsPath = path.join(root, "data", "invitations.json");
// Single clean master used by the official PDF and the browser ticket preview.
const ticketTemplatePath = path.join(root, "data", "ticket-template-clean.png");
const port = Number(process.env.PORT || 8080);
const stripeSecret = process.env.STRIPE_SECRET_KEY;
const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
const stripeTestSecret = process.env.STRIPE_TEST_SECRET_KEY || "";
const stripeTestWebhookSecret = process.env.STRIPE_TEST_WEBHOOK_SECRET || "";
const scannerSecret = process.env.SCANNER_ACCESS_TOKEN;
const adminSecret = process.env.ADMIN_ACCESS_TOKEN;
const reviewSecret = process.env.CRM_REVIEW_ACCESS_TOKEN;
const appBaseUrl = (process.env.APP_BASE_URL || `http://127.0.0.1:${port}`).replace(/\/$/, "");
const appBasePath = new URL(appBaseUrl).pathname.replace(/\/$/, "");
const adminLoginPath = process.env.ADMIN_LOGIN_PATH ? `/${String(process.env.ADMIN_LOGIN_PATH).replace(/^\/+|\/+$/g, "")}` : "";
const zohoClientId = process.env.ZOHO_CLIENT_ID;
const zohoClientSecret = process.env.ZOHO_CLIENT_SECRET;
const zohoRedirectUri = process.env.ZOHO_REDIRECT_URI || `${appBaseUrl}/oauth/zoho/callback`;
let zohoRefreshToken = process.env.ZOHO_REFRESH_TOKEN || "";
const zohoSyncSecret = process.env.ZOHO_SYNC_TOKEN;
let zohoCachedAccessToken = "";
let zohoAccessTokenExpiresAt = 0;
// El CRM histórico de Majlis usa el módulo estándar de Oportunidades, mostrado como “Inscripciones”.
const zohoModuleApiName = process.env.ZOHO_REGISTRATION_MODULE || "Potentials";
const databaseEnabled = process.env.USE_DATABASE === "true";
const database = databaseEnabled ? mysql.createPool({
  host: process.env.DB_HOST, database: process.env.DB_NAME, user: process.env.DB_USER, password: process.env.DB_PASSWORD,
  waitForConnections: true, connectionLimit: 5, timezone: "Z", multipleStatements: true
}) : null;
const DEFAULT_SEAT_RESERVATION_MINUTES = 10;
// La columna histórica expires_at de MySQL aún es NOT NULL. La plataforma ya
// no usa caducidad de invitaciones, por lo que se guarda este valor técnico
// lejano únicamente por compatibilidad con ese esquema antiguo.
const NO_INVITATION_EXPIRY = "9999-12-31T23:59:59.000Z";
const mimeTypes = { ".css": "text/css; charset=utf-8", ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8", ".json": "application/json; charset=utf-8", ".md": "text/plain; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png" };
const secondTableEvent = {
  slug: "segunda-mesa-madrid-2026", name: "Segunda mesa de Majlis", edition: "Segunda mesa", city: "Madrid",
  date: "26 de diciembre de 2026", time: "10:00 - 13:30", venue: "Talent Garden Madrid",
  address: "C. de Juan de Mariana, 15, Arganzuela, 28045 Madrid", priceCents: 3099,
  topics: ["El futuro de la vivienda y la construcción", "Innovación en salud", "Oportunidades derivadas de la revolución agéntica", "Industria, transición energética, sostenibilidad y movilidad del futuro", "Negocio con el Golfo y el norte de África", "El mercado halal como oportunidad", "Finanzas e inversión ética", "Emprender y hacer crecer una empresa", "Trabajar en el sector público", "Impacto social y tercer sector", "Filantropía y fundaciones de la comunidad", "La imagen de la comunidad en los medios"]
};
const secondTableCampaignId = "1008272000000977001";
const secondTableLocation = "Talent Garden Madrid, C. de Juan de Mariana, 15, Arganzuela, 28045 Madrid";

function localInvitations() { return JSON.parse(fs.readFileSync(invitationsPath, "utf8")); }
function writeLocalInvitations(value) { fs.writeFileSync(invitationsPath, `${JSON.stringify(value, null, 2)}\n`); }
function dateKey(value) {
  if (!value) return "";
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  const text = String(value), iso = text.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
  if (iso) return iso;
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString().slice(0, 10);
}
function spanishDate(value) { const key = dateKey(value); const date = key ? new Date(`${key}T12:00:00Z`) : null; return !date || Number.isNaN(date.getTime()) ? String(value || "") : date.toLocaleDateString("es-ES", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }); }
function databaseTime(value) { if (!value) return ""; const date = value instanceof Date ? value : new Date(value); return Number.isNaN(date.getTime()) ? "" : `${String(date.getUTCHours()).padStart(2, "0")}:${String(date.getUTCMinutes()).padStart(2, "0")}`; }
function splitLocation(venueValue, addressValue) {
  const venue = String(venueValue || "").trim();
  const address = String(addressValue || "").trim();
  // Zoho guarda a veces "Nombre, calle, código postal, ciudad" en Lugar. La
  // entrada tiene campos separados y no debe imprimir el bloque dos veces.
  if (venue.includes(",") && (!address || address === venue)) {
    const [name, ...addressParts] = venue.split(",");
    return { venue: name.trim(), address: addressParts.join(",").trim() };
  }
  return { venue, address: address.replace(new RegExp(`^${venue.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")},?\\s*`, "i"), "") || venue };
}
function ticketAddress(address) { return String(address || "").replace(/,?\s*\d{5}\s+[^,]+$/i, "").trim(); }
function campaignEvent(campaign) {
  const start = campaign.Start_Date || "";
  const time = String(campaign.Hora || "").trim() || "Por confirmar";
  // La dirección de la Segunda Mesa se mantiene como dato operativo de la
  // plataforma hasta que el CRM quede actualizado. Evita que una sincronización
  // vuelva a publicar una ubicación anterior en entradas ya emitidas.
  const location = campaign.id === secondTableCampaignId
    ? secondTableLocation
    : (String(campaign.Lugar || "").trim() || String(campaign.Ciudad || "").trim() || "Por confirmar");
  const { venue, address } = splitLocation(location, location);
  return { slug: `campaign-${campaign.id}`, name: campaign.Campaign_Name, edition: campaign.Campaign_Name, city: campaign.Ciudad || "", date: spanishDate(start), startsAt: start, time, venue, address, priceCents: Math.round(Number(campaign.Precio_reserva || 0) * 100), capacity: Number(campaign.Aforo || 0), topics: campaign.id === "1008272000000977001" ? secondTableEvent.topics : [] };
}
function eventFromDatabase(row) {
  const { venue, address } = splitLocation(row.venue, row.address);
  const event = { slug: row.event_slug, name: row.event_name, edition: row.edition, city: row.city, date: spanishDate(row.starts_at), time: databaseTime(row.starts_at), venue, address, priceCents: row.price_cents, capacity: Number(row.event_capacity || 0), topics: typeof row.topics === "string" ? JSON.parse(row.topics) : row.topics };
  // También se aplica al leer entradas ya emitidas: el PDF se genera bajo
  // demanda y debe mostrar la ubicación corregida aunque el registro antiguo
  // de eventos aún no haya sido actualizado por el cron de Zoho.
  if (event.slug === `campaign-${secondTableCampaignId}`) {
    const corrected = splitLocation(secondTableLocation, secondTableLocation);
    event.venue = corrected.venue;
    event.address = corrected.address;
  }
  return event;
}
function invitationFromDatabase(row) {
  const ticket = row.ticket_code ? { code: row.ticket_code, qrToken: row.qr_token, status: row.ticket_status, issuedAt: row.paid_at?.toISOString?.() || row.paid_at, checkedInAt: row.checked_in_at?.toISOString?.() || row.checked_in_at } : null;
  return {
    token: row.invitation_token, number: row.invitation_number, source: row.source, testMode: Boolean(row.test_mode), status: row.status,
    firstName: row.first_name, lastName: row.last_name, email: row.email, phone: row.phone,
    topicPreferences: typeof row.topic_preferences === "string" ? JSON.parse(row.topic_preferences || "[]") : (row.topic_preferences || []),
    otherTopics: row.other_topics || "", expectations: row.expectations || "", photoVideoConsent: row.photo_video_consent === null ? null : Boolean(row.photo_video_consent),
    photoVideoConsentAt: row.photo_video_consent_at?.toISOString?.() || row.photo_video_consent_at,
    allergies: row.allergies || "",
    stripeSessionId: row.stripe_checkout_session_id, stripeCheckoutUrl: row.stripe_checkout_url,
    checkoutExpiresAt: row.stripe_checkout_expires_at?.toISOString?.() || row.stripe_checkout_expires_at,
    seatReservationExpiresAt: row.seat_reservation_expires_at?.toISOString?.() || row.seat_reservation_expires_at,
    checkoutAttempt: Number(row.checkout_attempt || 0),
    paidAt: row.paid_at?.toISOString?.() || row.paid_at, zohoInvitationId: row.zoho_record_id, ticket, event: eventFromDatabase(row)
  };
}
async function readInvitations() {
  if (!database) return localInvitations();
  const [rows] = await database.query(`SELECT i.*, e.slug AS event_slug, e.name AS event_name, e.edition, e.city, e.starts_at, e.ends_at, e.venue, e.address, e.price_cents, e.payment_deadline_days, e.capacity AS event_capacity, e.topics FROM invitations i JOIN events e ON e.id = i.event_id ORDER BY i.invitation_number`);
  return rows.map(invitationFromDatabase);
}
async function writeInvitations(value) {
  if (!database) { writeLocalInvitations(value); return; }
  const connection = await database.getConnection();
  try {
    await connection.beginTransaction();
    for (const invitation of value) {
      const event = invitation.event;
      const start = `${String(event.startsAt || event.date || "2026-12-26").match(/^\d{4}-\d{2}-\d{2}$/)?.[0] || "2026-12-26"} ${String(event.time || "10:00").match(/\d{1,2}:\d{2}/)?.[0] || "10:00"}:00`;
      await connection.query(`INSERT INTO events (slug, name, edition, city, starts_at, ends_at, venue, address, price_cents, payment_deadline_days, topics, capacity) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE name=VALUES(name), edition=VALUES(edition), city=VALUES(city), venue=VALUES(venue), address=VALUES(address), price_cents=VALUES(price_cents), topics=VALUES(topics)`, [event.slug, event.name, event.edition || event.name, event.city || "", start, start, event.venue || "Por confirmar", event.address || event.venue || "Por confirmar", event.priceCents || 0, 0, JSON.stringify(event.topics || []), event.capacity || 0]);
      const [events] = await connection.query("SELECT id FROM events WHERE slug = ? LIMIT 1", [invitation.event.slug]);
      if (!events[0]) throw new Error(`No existe el evento ${invitation.event.slug} en MySQL.`);
      const ticket = invitation.ticket || {};
      await connection.query(`INSERT INTO invitations (event_id, invitation_token, source, status, invitation_number, first_name, last_name, email, phone, topic_preferences, other_topics, expectations, photo_video_consent, photo_video_consent_at, allergies, expires_at, stripe_checkout_session_id, stripe_checkout_url, stripe_checkout_expires_at, seat_reservation_expires_at, checkout_attempt, paid_at, ticket_code, qr_token, ticket_status, checked_in_at, zoho_record_id, test_mode)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE status=VALUES(status), first_name=VALUES(first_name), last_name=VALUES(last_name), email=VALUES(email), phone=VALUES(phone), topic_preferences=VALUES(topic_preferences), other_topics=VALUES(other_topics), expectations=VALUES(expectations), photo_video_consent=VALUES(photo_video_consent), photo_video_consent_at=VALUES(photo_video_consent_at), allergies=VALUES(allergies), expires_at=VALUES(expires_at), stripe_checkout_session_id=VALUES(stripe_checkout_session_id), stripe_checkout_url=VALUES(stripe_checkout_url), stripe_checkout_expires_at=VALUES(stripe_checkout_expires_at), paid_at=VALUES(paid_at), ticket_code=VALUES(ticket_code), qr_token=VALUES(qr_token), ticket_status=VALUES(ticket_status), checked_in_at=VALUES(checked_in_at), zoho_record_id=VALUES(zoho_record_id), test_mode=VALUES(test_mode)`,
      [events[0].id, invitation.token, invitation.source || "organizer", invitation.status, invitation.number, invitation.firstName, invitation.lastName, invitation.email, invitation.phone || "", JSON.stringify(invitation.topicPreferences || []), invitation.otherTopics || null, invitation.expectations || null, invitation.photoVideoConsent === null || invitation.photoVideoConsent === undefined ? null : Number(invitation.photoVideoConsent), invitation.photoVideoConsentAt || null, invitation.allergies || null, invitation.expiresAt || NO_INVITATION_EXPIRY, invitation.stripeSessionId || null, invitation.stripeCheckoutUrl || null, invitation.checkoutExpiresAt || null, invitation.seatReservationExpiresAt || null, invitation.checkoutAttempt || 0, invitation.paidAt || null, ticket.code || null, ticket.qrToken || null, ticket.status || null, ticket.checkedInAt || null, invitation.zohoInvitationId || null, Number(Boolean(invitation.testMode))]);
    }
    await connection.commit();
  } catch (databaseError) { await connection.rollback(); throw databaseError; }
  finally { connection.release(); }
}
async function writeInvitation(invitation) {
  // Las acciones concurrentes (cron, webhook, checkout y escáner) no deben
  // regrabar una copia completa y antigua de todas las invitaciones. En MySQL
  // persistimos únicamente el registro que cambió.
  if (database) return writeInvitations([invitation]);
  const current = localInvitations();
  const position = current.findIndex((item) => item.token === invitation.token);
  if (position >= 0) current[position] = invitation;
  else current.push(invitation);
  writeLocalInvitations(current);
}
async function installDatabaseSchema() {
  if (!database) throw new Error("MySQL no está activado en esta aplicación.");
  const [tables] = await database.query("SHOW TABLES LIKE 'invitations'");
  if (tables.length) throw new Error("Las tablas de tickets ya existen.");
  const schemaPath = path.join(root, "database.sql");
  if (!fs.existsSync(schemaPath)) throw new Error("No se encontró el esquema de MySQL en el servidor.");
  await database.query(fs.readFileSync(schemaPath, "utf8"));
}
async function addTestModeColumn() {
  if (!database) throw new Error("MySQL no está activado en esta aplicación.");
  const [columns] = await database.query("SHOW COLUMNS FROM invitations LIKE 'test_mode'");
  if (!columns.length) await database.query("ALTER TABLE invitations ADD COLUMN test_mode TINYINT(1) NOT NULL DEFAULT 0 AFTER source");
}
async function enableCapacityControl() {
  if (!database) return;
  const [eventMinutesColumn] = await database.query("SHOW COLUMNS FROM events LIKE 'seat_reservation_minutes'");
  if (!eventMinutesColumn.length) await database.query(`ALTER TABLE events ADD COLUMN seat_reservation_minutes TINYINT UNSIGNED NOT NULL DEFAULT ${DEFAULT_SEAT_RESERVATION_MINUTES} AFTER capacity`);
  const [reservationColumn] = await database.query("SHOW COLUMNS FROM invitations LIKE 'seat_reservation_expires_at'");
  if (!reservationColumn.length) await database.query("ALTER TABLE invitations ADD COLUMN seat_reservation_expires_at DATETIME NULL AFTER stripe_checkout_expires_at, ADD KEY idx_invitations_seat_reservation (event_id, seat_reservation_expires_at)");
  const [attemptColumn] = await database.query("SHOW COLUMNS FROM invitations LIKE 'checkout_attempt'");
  if (!attemptColumn.length) await database.query("ALTER TABLE invitations ADD COLUMN checkout_attempt INT UNSIGNED NOT NULL DEFAULT 0 AFTER seat_reservation_expires_at");
}
function reservationDeadline(minutes) { return new Date(Date.now() + minutes * 60 * 1000).toISOString(); }
async function reserveSeat(invitation) {
  if (invitation.testMode) return { expiresAt: reservationDeadline(DEFAULT_SEAT_RESERVATION_MINUTES), attempt: (invitation.checkoutAttempt || 0) + 1, capacity: null };
  if (!database) {
    const invitations = localInvitations(), now = Date.now();
    const sameEvent = invitations.filter((item) => item.event?.slug === invitation.event.slug && !item.testMode);
    const paid = sameEvent.filter((item) => item.status === "paid").length;
    const held = sameEvent.filter((item) => ["checkout_pending", "checkout_created"].includes(item.status) && item.seatReservationExpiresAt && new Date(item.seatReservationExpiresAt).getTime() > now).length;
    const capacity = Number(invitation.event.capacity || 0);
    if (capacity > 0 && paid + held >= capacity) throw new Error("Las plazas para este encuentro ya están cubiertas.");
    return { expiresAt: reservationDeadline(DEFAULT_SEAT_RESERVATION_MINUTES), attempt: (invitation.checkoutAttempt || 0) + 1, capacity };
  }
  await enableCapacityControl();
  const connection = await database.getConnection();
  try {
    await connection.beginTransaction();
    const [eventRows] = await connection.query("SELECT id, capacity, seat_reservation_minutes FROM events WHERE slug = ? FOR UPDATE", [invitation.event.slug]);
    if (!eventRows.length) throw new Error("No se encontró la configuración del evento.");
    const event = eventRows[0], capacity = Number(event.capacity || 0), reservationMinutes = Number(event.seat_reservation_minutes || DEFAULT_SEAT_RESERVATION_MINUTES);
    const [usageRows] = await connection.query("SELECT COUNT(*) AS used FROM invitations WHERE event_id = ? AND test_mode = 0 AND (status = 'paid' OR (status IN ('checkout_pending','checkout_created') AND seat_reservation_expires_at > UTC_TIMESTAMP()))", [event.id]);
    if (capacity > 0 && Number(usageRows[0].used) >= capacity) throw new Error("Las plazas para este encuentro ya están cubiertas.");
    const expiresAt = reservationDeadline(reservationMinutes);
    await connection.query("UPDATE invitations SET seat_reservation_expires_at = ?, checkout_attempt = checkout_attempt + 1 WHERE invitation_token = ?", [expiresAt.slice(0, 19).replace("T", " "), invitation.token]);
    const [invitationRows] = await connection.query("SELECT checkout_attempt FROM invitations WHERE invitation_token = ?", [invitation.token]);
    await connection.commit();
    return { expiresAt, attempt: Number(invitationRows[0]?.checkout_attempt || 1), capacity, reservationMinutes };
  } catch (seatError) { await connection.rollback(); throw seatError; }
  finally { connection.release(); }
}
async function expireStripeCheckout(invitation) {
  if (!invitation.stripeSessionId) return;
  const apiKey = invitation.testMode || invitation.source === "stripe_test" ? stripeTestSecret : stripeSecret;
  if (!apiKey) throw new Error("Stripe no está configurado para esta invitación.");
  const response = await fetch(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(invitation.stripeSessionId)}/expire`, { method: "POST", headers: { Authorization: `Basic ${Buffer.from(`${apiKey}:`).toString("base64")}` } });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error?.message || "No se pudo cerrar el pago anterior.");
  }
}
async function clearSeatReservation(invitation) {
  if (!database) return;
  await database.query("UPDATE invitations SET seat_reservation_expires_at = NULL WHERE invitation_token = ?", [invitation.token]);
}
async function releaseExpiredSeatReservations() {
  if (!database) return 0;
  await enableCapacityControl();
  const [rows] = await database.query("SELECT i.invitation_token, i.stripe_checkout_session_id, i.test_mode, i.source FROM invitations i WHERE i.status = 'checkout_created' AND i.paid_at IS NULL AND i.seat_reservation_expires_at IS NOT NULL AND i.seat_reservation_expires_at <= UTC_TIMESTAMP()");
  let released = 0;
  for (const row of rows) {
    const invitation = { token: row.invitation_token, stripeSessionId: row.stripe_checkout_session_id, testMode: Boolean(row.test_mode), source: row.source };
    try {
      await expireStripeCheckout(invitation);
      await database.query("UPDATE invitations SET status = 'invited', stripe_checkout_session_id = NULL, stripe_checkout_url = NULL, stripe_checkout_expires_at = NULL, seat_reservation_expires_at = NULL WHERE invitation_token = ? AND paid_at IS NULL", [invitation.token]);
      released += 1;
    } catch (releaseError) { console.error(`No se pudo liberar una reserva vencida (${invitation.token.slice(0, 8)}…):`, releaseError.message); }
  }
  return released;
}
async function capacitySummary() {
  if (!database) return [];
  await enableCapacityControl();
  const [rows] = await database.query(`SELECT e.slug, e.name, e.capacity, e.seat_reservation_minutes, COUNT(CASE WHEN i.test_mode = 0 AND i.status = 'paid' THEN 1 END) AS paid, COUNT(CASE WHEN i.test_mode = 0 AND i.status IN ('checkout_pending','checkout_created') AND i.seat_reservation_expires_at > UTC_TIMESTAMP() THEN 1 END) AS reserved FROM events e LEFT JOIN invitations i ON i.event_id = e.id GROUP BY e.id ORDER BY e.starts_at DESC`);
  return rows.map((row) => ({ slug: row.slug, name: row.name, capacity: Number(row.capacity), paid: Number(row.paid), reserved: Number(row.reserved), available: Math.max(0, Number(row.capacity) - Number(row.paid) - Number(row.reserved)), reservationMinutes: Number(row.seat_reservation_minutes || DEFAULT_SEAT_RESERVATION_MINUTES) }));
}
async function updateCapacitySettings(slug, capacity, reservationMinutes) {
  if (!database) throw new Error("El control de aforo necesita MySQL activo.");
  await enableCapacityControl();
  const [result] = await database.query("UPDATE events SET capacity = ?, seat_reservation_minutes = ? WHERE slug = ?", [capacity, reservationMinutes, slug]);
  if (!result.affectedRows) throw new Error("No se encontró el evento.");
  return (await capacitySummary()).find((event) => event.slug === slug);
}
async function removeInternalTestEvent(slug) {
  if (!database) throw new Error("La eliminación de eventos necesita MySQL activo.");
  const connection = await database.getConnection();
  try {
    await connection.beginTransaction();
    const [events] = await connection.query("SELECT id, name FROM events WHERE slug = ? FOR UPDATE", [slug]);
    if (!events.length) throw new Error("No se encontró el evento.");
    const event = events[0];
    const [invitations] = await connection.query("SELECT COUNT(*) AS total, SUM(CASE WHEN paid_at IS NOT NULL AND test_mode = 0 THEN 1 ELSE 0 END) AS real_paid FROM invitations WHERE event_id = ? FOR UPDATE", [event.id]);
    if (Number(invitations[0].real_paid || 0) > 0) throw new Error("Este evento tiene una aportación real confirmada y no se puede borrar desde aquí.");
    await connection.query("DELETE FROM invitations WHERE event_id = ?", [event.id]);
    await connection.query("DELETE FROM events WHERE id = ?", [event.id]);
    await connection.commit();
    return { deleted: event.name, invitations: Number(invitations[0].total || 0) };
  } catch (deleteError) { await connection.rollback(); throw deleteError; }
  finally { connection.release(); }
}
async function internalTestEventDetails() {
  if (!database) throw new Error("La consulta necesita MySQL activo.");
  const [rows] = await database.query(`SELECT e.name AS event_name, i.first_name, i.last_name, i.email, i.status, i.paid_at, i.ticket_code, i.zoho_record_id
    FROM events e LEFT JOIN invitations i ON i.event_id = e.id
    WHERE e.slug = 'segunda-mesa-madrid-2026' ORDER BY i.created_at ASC`);
  return rows.map((row) => ({ event: row.event_name, firstName: row.first_name || "", lastName: row.last_name || "", email: row.email || "", status: row.status || "", paidAt: row.paid_at?.toISOString?.() || row.paid_at || null, ticketCode: row.ticket_code || null, linkedToZoho: Boolean(row.zoho_record_id) }));
}
function persistEnvValue(key, value) {
  const line = `${key}=${value}`;
  const current = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf8") : "";
  const expression = new RegExp(`^${key}=.*$`, "m");
  fs.writeFileSync(envPath, (expression.test(current) ? current.replace(expression, line) : `${current.replace(/\s*$/, "")}\n${line}\n`));
}
function json(res, code, data) { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); res.end(JSON.stringify(data)); }
function error(res, code, message) { json(res, code, { error: message }); }
function scannerAccessIsValid(req) {
  const supplied = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!scannerSecret || !supplied) return false;
  const expected = Buffer.from(scannerSecret);
  const received = Buffer.from(supplied);
  return expected.length === received.length && crypto.timingSafeEqual(expected, received);
}
function signedAdminSession(expiresAt) {
  const signature = crypto.createHmac("sha256", adminSecret || "").update(`majlis-admin:${expiresAt}`).digest("hex");
  return `${expiresAt}.${signature}`;
}
function signedReviewSession(expiresAt) {
  const signature = crypto.createHmac("sha256", reviewSecret || "").update(`majlis-review:${expiresAt}`).digest("hex");
  return `${expiresAt}.${signature}`;
}
function signedCookieIsValid(req, name, signer, secret) {
  if (!secret) return false;
  const cookie = String(req.headers.cookie || "").split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  if (!cookie) return false;
  const value = decodeURIComponent(cookie.slice(name.length + 1)), [expiresAt, signature] = value.split(".");
  if (!expiresAt || !signature || Number(expiresAt) < Date.now()) return false;
  const expected = signer(expiresAt).split(".")[1], expectedBuffer = Buffer.from(expected), receivedBuffer = Buffer.from(signature);
  return expectedBuffer.length === receivedBuffer.length && crypto.timingSafeEqual(expectedBuffer, receivedBuffer);
}
function adminSessionIsValid(req) {
  return signedCookieIsValid(req, "majlis_admin_session", signedAdminSession, adminSecret);
}
function reviewSessionIsValid(req) { return signedCookieIsValid(req, "majlis_review_session", signedReviewSession, reviewSecret); }
function reviewAccessIsValid(req) { return adminSessionIsValid(req) && reviewSessionIsValid(req); }
function adminAccessIsValid(req) {
  const supplied = String(req.headers["x-admin-token"] || "");
  if (adminSessionIsValid(req)) return true;
  if (!adminSecret || !supplied) return false;
  const expected = Buffer.from(adminSecret), received = Buffer.from(supplied);
  return expected.length === received.length && crypto.timingSafeEqual(expected, received);
}
function zohoSyncAccessIsValid(req) {
  const supplied = String(req.headers["x-zoho-sync-token"] || "");
  if (!zohoSyncSecret || !supplied) return false;
  const expected = Buffer.from(zohoSyncSecret), received = Buffer.from(supplied);
  return expected.length === received.length && crypto.timingSafeEqual(expected, received);
}
function publicInvitation(invitation) {
  return {
    token: invitation.token, number: invitation.number, status: invitation.status, firstName: invitation.firstName,
    lastName: invitation.lastName, email: invitation.email || "", phone: invitation.phone || "", topicPreferences: invitation.topicPreferences || [], otherTopics: invitation.otherTopics || "", expectations: invitation.expectations || "", photoVideoConsent: typeof invitation.photoVideoConsent === "boolean" ? invitation.photoVideoConsent : null, allergies: invitation.allergies || "",
    event: invitation.event, testMode: Boolean(invitation.testMode),
    ticket: invitation.ticket ? { code: invitation.ticket.code, status: invitation.ticket.status, issuedAt: invitation.ticket.issuedAt } : null
  };
}
function getRawBody(req) {
  return new Promise((resolve, reject) => { const parts = []; req.on("data", (part) => parts.push(part)); req.on("end", () => resolve(Buffer.concat(parts))); req.on("error", reject); });
}
function stripeSignatureIsValid(payload, header) {
  const signingSecrets = [webhookSecret, stripeTestWebhookSecret].filter(Boolean);
  if (!signingSecrets.length || !header) return false;
  const values = Object.fromEntries(header.split(",").map((part) => part.split("=")).filter((pair) => pair.length === 2));
  if (!values.t || !values.v1 || Math.abs(Math.floor(Date.now() / 1000) - Number(values.t)) > 300) return false;
  return signingSecrets.some((secret) => {
    const expected = crypto.createHmac("sha256", secret).update(`${values.t}.${payload.toString("utf8")}`).digest("hex");
    const expectedBuffer = Buffer.from(expected), receivedBuffer = Buffer.from(values.v1);
    return expectedBuffer.length === receivedBuffer.length && crypto.timingSafeEqual(expectedBuffer, receivedBuffer);
  });
}
async function createStripeCheckout(invitation) {
  const usesStripeTest = invitation.testMode || invitation.source === "stripe_test";
  const apiKey = usesStripeTest ? stripeTestSecret : stripeSecret;
  if (!apiKey) throw new Error(usesStripeTest ? "Stripe de pruebas aún no está configurado en este servidor." : "Stripe aún no está configurado en este servidor.");
  // La sesión de Stripe sí caduca en 24 horas. Eso solo libera su reserva de
  // aforo: la invitación personal continúa válida y puede abrir otra sesión.
  const expiresAt = Math.floor(Date.now() / 1000) + 86400;
  const body = querystring.stringify({
    mode: "payment", "success_url": `${appBaseUrl}/?payment=success&token=${encodeURIComponent(invitation.token)}&session_id={CHECKOUT_SESSION_ID}`,
    "cancel_url": `${appBaseUrl}/?payment=cancelled&token=${encodeURIComponent(invitation.token)}`,
    "allowed_payment_method_types[0]": "card",
    "line_items[0][price_data][currency]": "eur",
    "line_items[0][price_data][product_data][name]": `Aportación de participación · ${invitation.event.name}`,
    "line_items[0][price_data][product_data][description]": `Aportación para apoyar la organización de ${invitation.event.edition}. No se emite factura.`,
    "line_items[0][price_data][unit_amount]": invitation.event.priceCents,
    "line_items[0][quantity]": 1,
    "customer_email": invitation.email,
    "invoice_creation[enabled]": "false",
    "payment_intent_data[description]": `Aportación de participación · ${invitation.event.name}`,
    "expires_at": expiresAt,
    "metadata[invitation_token]": invitation.token,
    "metadata[event_slug]": invitation.event.slug,
    "metadata[environment]": usesStripeTest ? "test" : "live",
    "metadata[contribution_type]": "participation_contribution",
    "payment_intent_data[metadata][invitation_token]": invitation.token,
    "payment_intent_data[metadata][event_slug]": invitation.event.slug
  });
  const response = await fetch("https://api.stripe.com/v1/checkout/sessions", { method: "POST", headers: { Authorization: `Basic ${Buffer.from(`${apiKey}:`).toString("base64")}`, "Content-Type": "application/x-www-form-urlencoded", "Idempotency-Key": `majlis-${usesStripeTest ? "test" : "live"}-checkout-${invitation.token}-${invitation.checkoutAttempt || 1}` }, body });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message || "Stripe no pudo crear la sesión de pago.");
  return data;
}
async function finalizePaidInvitation(invitations, invitation, paidAt = new Date().toISOString()) {
  const alreadyIssued = invitation.status === "paid" && Boolean(invitation.ticket);
  invitation.status = "paid";
  invitation.paidAt = invitation.paidAt || paidAt;
  invitation.seatReservationExpiresAt = null;
  issueTicket(invitation);
  await writeInvitation(invitation);
  await clearSeatReservation(invitation);
  if (invitation.zohoInvitationId) {
    try {
      await updateZohoInvitation(invitation.zohoInvitationId, { Stage: "Pagado", Estado_pago: "Pagado", Metodo_pago: "Tarjeta", Fecha_pago: String(invitation.paidAt).slice(0, 10) });
    } catch (zohoError) {
      console.error("Pago confirmado, pero no se pudo actualizar Zoho:", zohoError.message);
    }
  }
  return !alreadyIssued;
}
function manualTicketApproval(registration) {
  const stage = String(registration.Stage || "").trim();
  const paymentStatus = String(registration.Estado_pago || "").trim();
  const paymentMethod = String(registration.Metodo_pago || "").trim();
  if (stage !== "Pagado") return "";
  if (paymentStatus === "Exento") return "exempt";
  if (paymentStatus === "Pagado" && paymentMethod === "Efectivo") return "cash";
  return "";
}
function contactNameParts(contact, fallbackName) {
  const firstName = String(contact?.First_Name || "").trim();
  const lastName = String(contact?.Last_Name || "").trim();
  if (firstName || lastName) return { firstName, lastName };
  const parts = String(fallbackName || "").trim().split(/\s+/).filter(Boolean);
  return { firstName: parts.shift() || "Asistente", lastName: parts.join(" ") };
}
async function readZohoCampaign(campaignId) {
  const fields = "id,Campaign_Name,Status,Start_Date,End_Date,Hora,Ciudad,Lugar,Aforo,Precio_reserva";
  const data = await zohoRequest("GET", `Campaigns/${encodeURIComponent(campaignId)}?fields=${encodeURIComponent(fields)}`);
  return data.data?.[0] || null;
}
async function finalizeManualTicket(invitation, paidAt) {
  const alreadyIssued = invitation.status === "paid" && Boolean(invitation.ticket);
  invitation.status = "paid";
  invitation.paidAt = invitation.paidAt || paidAt || new Date().toISOString();
  invitation.seatReservationExpiresAt = null;
  issueTicket(invitation);
  await writeInvitation(invitation);
  await clearSeatReservation(invitation);
  return !alreadyIssued;
}
async function issueApprovedManualTicket(registrationId) {
  const fields = "id,Deal_Name,Contact_Name,Campaign_Source,Stage,Estado_pago,Metodo_pago,Fecha_pago,Amount,Next_Step";
  const data = await zohoRequest("GET", `${zohoModuleApiName}/${encodeURIComponent(registrationId)}?fields=${encodeURIComponent(fields)}`);
  const registration = data.data?.[0];
  if (!registration) throw new Error("No se encontró la inscripción en Zoho.");
  const approval = manualTicketApproval(registration);
  if (!approval) throw new Error("Solo se puede emitir una entrada manual si Zoho indica Fase «Pagado» y el pago es «Efectivo» o «Exento».");
  if (!registration.Campaign_Source?.id) throw new Error("La inscripción debe estar vinculada a una campaña/evento antes de emitir la entrada.");
  const campaign = await readZohoCampaign(registration.Campaign_Source.id);
  if (!campaign) throw new Error("No se encontró la campaña vinculada en Zoho.");
  const contact = registration.Contact_Name?.id ? await readZohoContact(registration.Contact_Name.id) : null;
  const name = contactNameParts(contact, registration.Contact_Name?.name || registration.Deal_Name);
  const invitations = await readInvitations();
  let invitation = invitations.find((item) => String(item.zohoInvitationId) === String(registration.id));
  if (!invitation) {
    invitation = {
      zohoInvitationId: registration.id,
      zohoContactId: registration.Contact_Name?.id || "",
      token: crypto.randomBytes(32).toString("base64url"),
      number: Math.max(0, ...invitations.map((item) => Number(item.number) || 0)) + 1,
      source: "organizer",
      status: "checkout_pending",
      firstName: name.firstName,
      lastName: name.lastName,
      email: contact?.Email || "",
      phone: contact?.Phone || contact?.Mobile || "",
      event: campaignEvent(campaign),
      createdAt: new Date().toISOString()
    };
    await writeInvitation(invitation);
    try {
      const reservation = await reserveSeat(invitation);
      invitation.seatReservationExpiresAt = reservation.expiresAt;
      await writeInvitation(invitation);
    } catch (capacityError) {
      invitation.status = "invited";
      invitation.seatReservationExpiresAt = null;
      await writeInvitation(invitation);
      throw capacityError;
    }
  }
  const paidAt = registration.Fecha_pago ? `${String(registration.Fecha_pago).slice(0, 10)}T12:00:00.000Z` : new Date().toISOString();
  const issued = await finalizeManualTicket(invitation, paidAt);
  const invitationUrl = `${appBaseUrl}/?token=${encodeURIComponent(invitation.token)}`;
  if (registration.Next_Step !== invitationUrl) await updateZohoInvitation(registration.id, { Next_Step: invitationUrl });
  return { issued, approval, invitationUrl, ticketCode: invitation.ticket.code, registrationId: registration.id };
}
async function reconcilePaidStripeSessions() {
  // Stripe reintenta sus webhooks, pero esta comprobación adicional cada cinco
  // minutos evita que un reinicio puntual del servidor deje un pago confirmado
  // sin QR/PDF. Solo procesa sesiones que Stripe ya marca como pagadas.
  if (!stripeSecret) return 0;
  const invitations = await readInvitations();
  let reconciled = 0, startingAfter = "";
  for (let page = 0; page < 10; page += 1) {
    const query = new URLSearchParams({ limit: "100" });
    if (startingAfter) query.set("starting_after", startingAfter);
    const response = await fetch(`https://api.stripe.com/v1/checkout/sessions?${query}`, { headers: { Authorization: `Basic ${Buffer.from(`${stripeSecret}:`).toString("base64")}` } });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message || "Stripe no pudo comprobar los pagos confirmados.");
    for (const session of data.data || []) {
      if (session.payment_status !== "paid") continue;
      const token = session.metadata?.invitation_token;
      const invitation = token && invitations.find((item) => item.token === token && !item.testMode);
      if (!invitation || (invitation.status === "paid" && invitation.ticket)) continue;
      if (await finalizePaidInvitation(invitations, invitation, new Date().toISOString())) reconciled += 1;
    }
    if (!data.has_more || !(data.data || []).length) break;
    startingAfter = data.data[data.data.length - 1].id;
  }
  return reconciled;
}
async function zohoAccessToken() {
  if (!zohoClientId || !zohoClientSecret || !zohoRefreshToken) throw new Error("Zoho aún no está conectado en este servidor.");
  if (zohoCachedAccessToken && Date.now() < zohoAccessTokenExpiresAt) return zohoCachedAccessToken;
  const body = querystring.stringify({ refresh_token: zohoRefreshToken, client_id: zohoClientId, client_secret: zohoClientSecret, grant_type: "refresh_token" });
  const response = await fetch("https://accounts.zoho.eu/oauth/v2/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
  const data = await response.json();
  if (!response.ok || !data.access_token) throw new Error(data.error || "No se pudo autenticar con Zoho.");
  zohoCachedAccessToken = data.access_token;
  // Margen de un minuto antes de que Zoho lo considere vencido.
  zohoAccessTokenExpiresAt = Date.now() + Math.max(60, Number(data.expires_in_sec || data.expires_in || 3600) - 60) * 1000;
  return zohoCachedAccessToken;
}
async function readZohoInvitations() {
  const fields = "id,Contact_Name,Campaign_Source,Stage,Evento_Majlis,Estado_de_invitaci_n,Next_Step,Estado_pago,Created_Time";
  const registrations = await zohoAll(`${zohoModuleApiName}?fields=${encodeURIComponent(fields)}`);
  const appInvitationsByZohoId = new Map((await readInvitations()).filter((invitation) => invitation.zohoInvitationId).map((invitation) => [String(invitation.zohoInvitationId), invitation]));
  // Las inscripciones nuevas se relacionan con Campaign_Source; Evento_Majlis
  // queda solo para registros históricos. El panel debe mostrar ambos.
  return registrations.filter((item) => item.Campaign_Source || item.Evento_Majlis).map((item) => {
    const invitation = appInvitationsByZohoId.get(String(item.id));
    const accessStatus = invitation?.ticket?.status === "used" || item.Stage === "Asistió" ? "Validada" : invitation?.ticket ? "Pendiente de validar" : item.Stage === "No asistió" ? "No asistió" : "Sin entrada";
    return {
    number: item.id, firstName: item.Contact_Name?.name || "Sin contacto vinculado", lastName: "", email: "",
    status: item.Stage || item.Estado_de_invitaci_n || "Preparar invitación", event: item.Campaign_Source?.name || item.Evento_Majlis || "Sin evento",
    invitationUrl: item.Next_Step || "", ticketCode: invitation?.ticket?.code || null, accessStatus, paymentStatus: item.Estado_pago || "", createdAt: item.Created_Time || null
  }; });
}
async function zohoRequest(method, pathname, body) {
  const accessToken = await zohoAccessToken();
  const response = await fetch(`https://www.zohoapis.eu/crm/v8/${pathname}`, {
    method,
    headers: { Authorization: `Zoho-oauthtoken ${accessToken}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  if (response.status === 204) return {};
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || data.code || "Zoho no pudo completar la operación.");
  return data;
}
async function zohoAll(pathname) {
  // Zoho devuelve como máximo 200 registros por petición. Las campañas pueden
  // tener más invitados, así que recorremos todas las páginas antes de crear
  // inscripciones para no dejar contactos fuera.
  const records = [];
  for (let page = 1; page <= 50; page += 1) {
    const separator = pathname.includes("?") ? "&" : "?";
    const data = await zohoRequest("GET", `${pathname}${separator}page=${page}&per_page=200`);
    records.push(...(data.data || []));
    if (!data.info?.more_records) break;
  }
  return records;
}
function eventForZohoValue(value) {
  // Por ahora existe un único evento. Este punto centraliza el mapeo al añadir futuras ediciones.
  if (!value || /segunda mesa/i.test(value)) return { ...secondTableEvent };
  throw new Error(`El evento “${value}” todavía no está configurado en tickets.`);
}
async function readZohoContact(contactId) {
  const data = await zohoRequest("GET", `Contacts/${encodeURIComponent(contactId)}?fields=${encodeURIComponent("First_Name,Last_Name,Email,Phone,Mobile,Perfil_LinkedIn,Sector,Title")}`);
  return data.data?.[0] || null;
}
async function searchZohoContacts(search) {
  const fields = "id,First_Name,Last_Name,Full_Name,Email,Phone,Mobile,Perfil_LinkedIn,Sector,Title";
  const path = search ? `Contacts/search?word=${encodeURIComponent(search)}&fields=${encodeURIComponent(fields)}&per_page=25` : `Contacts?fields=${encodeURIComponent(fields)}&per_page=25`;
  const data = await zohoRequest("GET", path);
  return (data.data || []).map((contact) => ({ id: contact.id, name: contact.Full_Name || `${contact.First_Name || ""} ${contact.Last_Name || ""}`.trim(), email: contact.Email || "", phone: contact.Phone || contact.Mobile || "", linkedin: contact.Perfil_LinkedIn || "", sector: contact.Sector || "", title: contact.Title || "" }));
}
async function readZohoLead(leadId) {
  const data = await zohoRequest("GET", `Leads/${encodeURIComponent(leadId)}?fields=${encodeURIComponent("First_Name,Last_Name,Email,Phone,Mobile,Perfil_LinkedIn,Industry")}`);
  return data.data?.[0] || null;
}
async function ensureContactFromLead(leadId) {
  const lead = await readZohoLead(leadId);
  if (!lead?.Email) throw new Error("El posible cliente no tiene correo electrónico.");
  const found = await zohoRequest("GET", `Contacts/search?email=${encodeURIComponent(lead.Email)}`);
  if (found.data?.[0]) return found.data[0].id;
  const created = await zohoRequest("POST", "Contacts", { data: [{ First_Name: lead.First_Name || "", Last_Name: lead.Last_Name || "Sin apellidos", Email: lead.Email, Phone: lead.Phone || "", Mobile: lead.Mobile || "" }] });
  const id = created.data?.[0]?.details?.id;
  if (!id) throw new Error(created.data?.[0]?.message || "Zoho no pudo crear el contacto.");
  return id;
}
async function invitationCandidates() {
  const leadFields = "id,First_Name,Last_Name,Full_Name,Email,Phone,Mobile,Perfil_LinkedIn,Industry";
  const [leadsData, registrationsData] = await Promise.all([
    zohoRequest("GET", `Leads?fields=${encodeURIComponent(leadFields)}&per_page=200`),
    zohoRequest("GET", `${zohoModuleApiName}?fields=${encodeURIComponent("Contact_Name,Stage")}&per_page=200`)
  ]);
  const leads = (leadsData.data || []).filter((lead) => lead.Email).map((lead) => ({ key: `lead:${lead.id}`, id: lead.id, type: "lead", source: "Registro web", name: lead.Full_Name || `${lead.First_Name || ""} ${lead.Last_Name || ""}`.trim(), email: lead.Email || "", phone: lead.Phone || lead.Mobile || "", linkedin: lead.Perfil_LinkedIn || "", sector: lead.Industry || "" }));
  const pastRegistrations = (registrationsData.data || []).filter((item) => ["Asistió", "No asistió"].includes(item.Stage) && item.Contact_Name?.id);
  // No usamos una lista genérica de Contacts: Zoho la pagina y podría ocultar a
  // asistentes antiguos. Leemos exactamente los contactos vinculados a las inscripciones.
  const contactIds = [...new Set(pastRegistrations.map((item) => item.Contact_Name.id))];
  const contactById = new Map();
  for (let cursor = 0; cursor < contactIds.length; cursor += 8) {
    const group = contactIds.slice(cursor, cursor + 8);
    const contacts = await Promise.all(group.map(async (id) => {
      try { return await readZohoContact(id); } catch { return null; }
    }));
    contacts.filter(Boolean).forEach((contact) => contactById.set(contact.id, contact));
  }
  const past = pastRegistrations.map((item) => {
    const contact = contactById.get(item.Contact_Name.id);
    return contact?.Email ? { key: `contact:${contact.id}`, id: contact.id, type: "contact", source: `Primer evento · ${item.Stage}`, name: contact.Full_Name || item.Contact_Name.name || "", email: contact.Email, phone: contact.Phone || contact.Mobile || "", linkedin: contact.Perfil_LinkedIn || "", sector: contact.Sector || "" } : null;
  }).filter(Boolean);
  const unique = new Map();
  for (const candidate of [...leads, ...past]) if (!unique.has(candidate.email.toLowerCase())) unique.set(candidate.email.toLowerCase(), candidate);
  return Array.from(unique.values()).sort((a, b) => a.name.localeCompare(b.name, "es"));
}
async function registrationDetail(registrationId) {
  const fields = "id,Deal_Name,Contact_Name,Evento_Majlis,Estado_de_invitaci_n,Next_Step,Estado_pago,Metodo_pago,Fecha_pago,Amount,Stage,Mesa,Rol,Description,Created_Time";
  const data = await zohoRequest("GET", `${zohoModuleApiName}/${encodeURIComponent(registrationId)}?fields=${encodeURIComponent(fields)}`);
  const registration = data.data?.[0];
  if (!registration) return null;
  const contact = registration.Contact_Name?.id ? await readZohoContact(registration.Contact_Name.id) : null;
  const invitations = await readInvitations();
  const invitation = invitations.find((item) => item.zohoInvitationId === registrationId);
  return {
    id: registration.id, name: registration.Deal_Name || registration.Contact_Name?.name || "Inscripción", event: registration.Evento_Majlis || "",
    invitationStatus: registration.Estado_de_invitaci_n || "", paymentStatus: registration.Estado_pago || "", paymentMethod: registration.Metodo_pago || "",
    paidAt: registration.Fecha_pago || "", amount: registration.Amount ?? null, attendance: registration.Stage || "", table: registration.Mesa || "", role: registration.Rol || "",
    invitationUrl: registration.Next_Step || "", responses: registration.Description || "", createdAt: registration.Created_Time || "",
    contact: contact ? { name: contact.Full_Name || `${contact.First_Name || ""} ${contact.Last_Name || ""}`.trim(), email: contact.Email || "", phone: contact.Phone || "", linkedin: contact.Perfil_LinkedIn || "", sector: contact.Sector || "", title: contact.Title || "" } : null,
    ticket: invitation?.ticket ? { code: invitation.ticket.code, status: invitation.ticket.status, checkedInAt: invitation.ticket.checkedInAt || null, qrUrl: `${appBaseUrl}/api/invitations/${encodeURIComponent(invitation.token)}/ticket-qr.png` } : null
  };
}
async function prepareInvitationFromContact(contactId) {
  const contact = await readZohoContact(contactId);
  if (!contact?.Email) throw new Error("El contacto necesita un correo electrónico antes de invitarlo.");
  const current = await zohoRequest("GET", `${zohoModuleApiName}?fields=${encodeURIComponent("id,Contact_Name,Evento_Majlis,Estado_de_invitaci_n")}&per_page=200`);
  const existing = (current.data || []).find((item) => item.Contact_Name?.id === contactId && item.Evento_Majlis === "Segunda Mesa · Madrid · 26/12/2026");
  if (existing) return { id: existing.id, result: "existing" };
  const name = contact.Full_Name || `${contact.First_Name || ""} ${contact.Last_Name || ""}`.trim() || "Inscripción";
  const created = await zohoRequest("POST", zohoModuleApiName, { data: [{ Deal_Name: `Segunda Mesa · ${name}`, Contact_Name: { id: contactId }, Evento_Majlis: "Segunda Mesa · Madrid · 26/12/2026", Estado_de_invitaci_n: "Preparar invitación", Estado_pago: "Pendiente", Amount: secondTableEvent.priceCents / 100, Closing_Date: "2026-12-26", Rol: "Asistente" }] });
  const id = created.data?.[0]?.details?.id;
  if (!id) throw new Error(created.data?.[0]?.message || "Zoho no pudo crear la inscripción.");
  const results = await syncZohoInvitations();
  return { id, result: results.find((item) => item.id === id)?.result || "prepared" };
}
async function prepareInvitationCandidate(candidate) {
  const contactId = candidate.type === "lead" ? await ensureContactFromLead(candidate.id) : candidate.id;
  return prepareInvitationFromContact(contactId);
}
async function deleteUnpaidInvitations(zohoIds) {
  const requested = new Set((zohoIds || []).map(String));
  const invitations = await readInvitations();
  const targets = invitations.filter((invitation) => requested.has(String(invitation.zohoInvitationId)));
  if (!targets.length) throw new Error("No se han encontrado esas inscripciones.");
  const protectedRecords = targets.filter((invitation) => invitation.paidAt || invitation.ticket);
  if (protectedRecords.length) throw new Error("No se puede borrar una inscripción pagada o con entrada emitida.");
  const deleted = [];
  for (const invitation of targets) {
    await zohoRequest("DELETE", `${zohoModuleApiName}/${encodeURIComponent(invitation.zohoInvitationId)}`);
    deleted.push(invitation);
  }
  if (database) {
    await database.query(`DELETE FROM invitations WHERE zoho_record_id IN (${deleted.map(() => "?").join(",")})`, deleted.map((invitation) => invitation.zohoInvitationId));
  } else {
    writeLocalInvitations(invitations.filter((invitation) => !deleted.includes(invitation)));
  }
  return { deleted: deleted.map((invitation) => invitation.zohoInvitationId) };
}
async function resetStripeTestInvitations() {
  // Test records are never linked to Zoho and can safely be discarded for a
  // fresh internal demo. Production invitations and paid real tickets remain untouched.
  const invitations = await readInvitations();
  const tests = invitations.filter((invitation) => invitation.testMode === true);
  if (database) {
    await database.query("DELETE FROM invitations WHERE test_mode = 1");
  } else if (tests.length) {
    writeLocalInvitations(invitations.filter((invitation) => !invitation.testMode));
  }
  return { deleted: tests.length };
}
async function updateZohoInvitation(id, fields) {
  const data = await zohoRequest("PUT", `${zohoModuleApiName}/${encodeURIComponent(id)}`, { data: [fields] });
  const result = data.data?.[0];
  if (result && result.status !== "success") throw new Error(result.message || "Zoho no pudo actualizar la invitación.");
}
async function updateZohoContact(id, fields) {
  const data = await zohoRequest("PUT", `Contacts/${encodeURIComponent(id)}`, { data: [fields] });
  const result = data.data?.[0];
  if (result && result.status !== "success") throw new Error(result.message || "Zoho no pudo actualizar el contacto.");
}
function crmRegistrationDescription(invitation) {
  const consent = invitation.photoVideoConsent === true ? "Sí" : invitation.photoVideoConsent === false ? "No" : "Sin indicar";
  return [
    "Inscripción gestionada automáticamente por Majlis Tickets.",
    `Temas (orden): ${(invitation.topicPreferences || []).join(" | ") || "Sin indicar"}`,
    `Otros temas: ${invitation.otherTopics || "Sin indicar"}`,
    `Expectativas: ${invitation.expectations || "Sin indicar"}`,
    `Consentimiento de foto y vídeo: ${consent}`,
    `Alergias o intolerancias: ${invitation.allergies || "Sin indicar"}`
  ].join("\n");
}
async function syncZohoInvitations() {
  const campaignFields = "id,Campaign_Name,Status,Start_Date,End_Date,Hora,Ciudad,Lugar,Aforo,Precio_reserva";
  const registrationFields = "id,Contact_Name,Campaign_Source,Stage,Next_Step";
  const [campaignsData, registrations] = await Promise.all([
    zohoAll(`Campaigns?fields=${encodeURIComponent(campaignFields)}`),
    zohoAll(`${zohoModuleApiName}?fields=${encodeURIComponent(registrationFields)}`)
  ]);
  const campaigns = campaignsData.filter((campaign) => campaign.Status === "Inscripciones abiertas");
  const invitations = await readInvitations();
  const synced = [];
  for (const campaign of campaigns) {
    const event = campaignEvent(campaign);
    const members = await zohoAll(`Campaigns/${encodeURIComponent(campaign.id)}/Contacts?fields=${encodeURIComponent("id,First_Name,Last_Name,Full_Name,Email,Phone,Mobile")}`);
    for (const member of members) {
      const contact = member.Email ? member : await readZohoContact(member.id);
      if (!contact?.Email) { synced.push({ campaign: campaign.id, contact: member.id, result: "skipped", reason: "El contacto no tiene correo." }); continue; }
      let registration = registrations.find((item) => item.Campaign_Source?.id === campaign.id && item.Contact_Name?.id === contact.id);
      if (!registration) {
        const name = contact.Full_Name || `${contact.First_Name || ""} ${contact.Last_Name || ""}`.trim() || "Contacto";
        const created = await zohoRequest("POST", zohoModuleApiName, { data: [{ Deal_Name: `${campaign.Campaign_Name} · ${name}`, Contact_Name: { id: contact.id }, Campaign_Source: { id: campaign.id }, Stage: "Invitado", Estado_pago: "Pendiente", Amount: event.priceCents / 100, Closing_Date: campaign.Start_Date }] });
        const id = created.data?.[0]?.details?.id;
        if (!id) throw new Error(created.data?.[0]?.message || "Zoho no pudo crear la inscripción.");
        registration = { id, Contact_Name: { id: contact.id }, Campaign_Source: { id: campaign.id }, Stage: "Invitado" };
        registrations.push(registration);
      }
      const existing = invitations.find((invitation) => invitation.zohoInvitationId === registration.id);
      if (existing) {
        // Las invitaciones creadas antes de eliminar el plazo de 5 días se
        // reactivan una sola vez. Así sus enlaces antiguos vuelven a servir y
        // Zoho no conserva una fase Rechazado causada solo por el calendario.
        if (existing.status === "expired") {
          existing.status = "invited";
          existing.expiresAt = null;
          await writeInvitation(existing);
          await updateZohoInvitation(registration.id, { Stage: "Invitado", Next_Step: `${appBaseUrl}/?token=${encodeURIComponent(existing.token)}`, Estado_pago: "Pendiente", Reason_For_Loss__s: null });
          synced.push({ campaign: campaign.id, id: registration.id, result: "restored_without_deadline" });
        } else {
          synced.push({ campaign: campaign.id, id: registration.id, result: "existing" });
        }
        continue;
      }
      const token = crypto.randomBytes(32).toString("base64url"), now = new Date();
      const invitation = { zohoInvitationId: registration.id, zohoContactId: contact.id, token, number: Math.max(0, ...invitations.map((entry) => Number(entry.number) || 0)) + 1, source: "priority_crm", status: "invited", firstName: contact.First_Name || "", lastName: contact.Last_Name || "", email: contact.Email, phone: contact.Phone || contact.Mobile || "", event, createdAt: now.toISOString() };
      invitations.push(invitation); await writeInvitation(invitation);
      await updateZohoInvitation(registration.id, { Stage: "Invitado", Next_Step: `${appBaseUrl}/?token=${encodeURIComponent(token)}`, Estado_pago: "Pendiente", Amount: event.priceCents / 100 });
      synced.push({ campaign: campaign.id, id: registration.id, result: "created" });
    }
  }
  const closedCampaigns = campaignsData.filter((campaign) => campaign.Status === "Celebrado");
  for (const campaign of closedCampaigns) {
    const slug = `campaign-${campaign.id}`;
    for (const invitation of invitations.filter((item) => item.event.slug === slug && item.paidAt && !item.ticket?.checkedInAt && item.status === "paid")) {
      invitation.status = "cancelled";
      await writeInvitation(invitation);
      if (invitation.zohoInvitationId) await updateZohoInvitation(invitation.zohoInvitationId, { Stage: "No asistió" });
      synced.push({ id: invitation.zohoInvitationId, result: "no_show" });
    }
  }
  try {
    const reconciled = await reconcilePaidStripeSessions();
    if (reconciled) synced.push({ result: "stripe_payments_reconciled", count: reconciled });
  } catch (reconciliationError) {
    // No detenemos la creación de invitaciones por un problema temporal de la API de Stripe.
    console.error("No se pudieron reconciliar pagos de Stripe:", reconciliationError.message);
  }
  return synced;
}
async function createStripeTestInvitation({ soldOutDemo = false } = {}) {
  if (!stripeTestSecret || !stripeTestWebhookSecret) throw new Error("Falta configurar Stripe de pruebas en este servidor.");
  // Las demostraciones deben usar el evento real de campaña. Así no recrean el
  // antiguo evento interno (con aforo 0) ni aparecen como una edición adicional.
  let testEvent = secondTableEvent;
  if (database) {
    const [events] = await database.query(`SELECT slug AS event_slug, name AS event_name, edition, city, starts_at, ends_at, venue, address, price_cents, payment_deadline_days, capacity AS event_capacity, topics FROM events WHERE slug LIKE 'campaign-%' AND capacity > 0 ORDER BY starts_at DESC LIMIT 1`);
    if (!events.length) throw new Error("No hay ningún evento de campaña con aforo configurado para crear la demostración.");
    testEvent = eventFromDatabase(events[0]);
  }
  const invitations = await readInvitations();
  const now = new Date();
  const invitation = {
    token: crypto.randomBytes(32).toString("base64url"),
    number: Math.max(0, ...invitations.map((entry) => Number(entry.number) || 0)) + 1,
    source: "organizer",
    testMode: true,
    status: "invited",
    firstName: "Yazan",
    lastName: "Prueba",
    email: "hola@majlis.es",
    phone: "",
    event: testEvent,
    createdAt: now.toISOString()
  };
  invitations.push(invitation);
  await writeInvitations(invitations);
  return { invitation: publicInvitation(invitation), invitationUrl: `${appBaseUrl}/?token=${encodeURIComponent(invitation.token)}` };
}
async function createCapacityLoadTest() {
  if (!database || !stripeTestSecret || !stripeTestWebhookSecret) throw new Error("La prueba de aforo necesita MySQL y Stripe de pruebas configurados.");
  const invitations = await readInvitations();
  const now = new Date(), slug = `internal-capacity-test-${crypto.randomBytes(6).toString("hex")}`;
  const event = { ...secondTableEvent, slug, name: "Prueba interna de aforo", edition: "Prueba interna", capacity: 1 };
  const topics = event.topics.slice(0, 3);
  const makeInvitation = (number, firstName) => ({
    token: crypto.randomBytes(32).toString("base64url"), number, source: "stripe_test", testMode: false, status: "invited",
    firstName, lastName: "Aforo", email: `${firstName.toLowerCase()}.${slug}@example.invalid`, phone: "600000000",
    event, topicPreferences: topics, photoVideoConsent: true, otherTopics: "", expectations: "", allergies: "",
    createdAt: now.toISOString()
  });
  const firstNumber = Math.max(0, ...invitations.map((entry) => Number(entry.number) || 0)) + 1;
  const first = makeInvitation(firstNumber, "Primera");
  const second = makeInvitation(firstNumber + 1, "Segunda");
  invitations.push(first, second);
  await writeInvitations(invitations);
  return {
    slug,
    firstUrl: `${appBaseUrl}/?token=${encodeURIComponent(first.token)}`,
    secondUrl: `${appBaseUrl}/?token=${encodeURIComponent(second.token)}`
  };
}
function issueTicket(invitation) {
  if (invitation.ticket) return invitation.ticket;
  invitation.ticket = { code: `MJ-${crypto.randomBytes(3).toString("hex").toUpperCase()}-${String(invitation.number).padStart(4, "0")}`, qrToken: crypto.randomBytes(32).toString("hex"), status: "valid", issuedAt: new Date().toISOString() };
  return invitation.ticket;
}
function ticketQrValue(invitation) { return `MAJLIS:TICKET:${invitation.ticket.qrToken}`; }
async function qrPng(invitation, width) {
  return QRCode.toBuffer(ticketQrValue(invitation), { type: "png", width, margin: 1, errorCorrectionLevel: "M" });
}
function ticketDate(value) {
  const match = String(value || "").match(/(\d{1,2})\s+de\s+([a-záéíóúñ]+)\s+de\s+(\d{4})/i);
  if (!match) return value;
  const months = { enero: "ene", febrero: "feb", marzo: "mar", abril: "abr", mayo: "may", junio: "jun", julio: "jul", agosto: "ago", septiembre: "sep", octubre: "oct", noviembre: "nov", diciembre: "dic" };
  return `${match[1]} ${months[match[2].toLowerCase()] || match[2].slice(0, 3)} ${match[3]}`;
}
function checkInPayload(invitation, result) {
  return {
    result,
    attendee: `${invitation.firstName} ${invitation.lastName}`.trim(),
    ticketCode: invitation.ticket.code,
    event: invitation.event.name,
    checkedInAt: invitation.ticket.checkedInAt || null
  };
}
async function sendTicketPdf(res, invitation, inline = false) {
  const ticket = invitation.ticket;
  const event = invitation.event;
  const fileName = `entrada-majlis-${ticket.code}.pdf`;
  res.writeHead(200, { "Content-Type": "application/pdf", "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${fileName}"`, "Cache-Control": "private, no-store" });
  const date = ticketDate(event.date);
  const time = String(event.time || "").split(/\s*[-–]\s*/)[0];
  const city = event.city || "Madrid";
  const pdf = await createTicketPdf({
    root,
    ticket: { number: invitation.number, code: ticket.code },
    attendee: `${invitation.firstName} ${invitation.lastName}`.trim(),
    qrValue: ticketQrValue(invitation),
    event: { edition: "Segunda mesa", prefix: "Mesa de", city, date, time, venue: event.venue.replace(/\s+Madrid$/i, ""), address: ticketAddress(event.address) }
  });
  res.end(pdf);
}

// En Passenger el proceso puede reiniciarse, por eso también se ejecuta al sincronizar
// con Zoho. Este intervalo mantiene las reservas de 10 minutos cerradas puntualmente.
if (database) setInterval(() => { releaseExpiredSeatReservations().catch((error) => console.error("No se pudieron liberar reservas vencidas:", error.message)); }, 60 * 1000).unref();

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const requestHost = String(req.headers.host || "").replace(/:\d+$/, "").toLowerCase();
    if (requestHost === "www.majlis.es") {
      res.writeHead(308, { Location: `https://majlis.es${url.pathname}${url.search}` });
      res.end();
      return;
    }
    // Passenger puede conservar /tickets en req.url o quitarlo. Aceptamos ambos formatos.
    const routePath = appBasePath && (url.pathname === appBasePath || url.pathname.startsWith(`${appBasePath}/`)) ? (url.pathname.slice(appBasePath.length) || "/") : url.pathname;
    const invitationMatch = routePath.match(/^\/api\/invitations\/([^/]+)$/);
    const checkoutMatch = routePath.match(/^\/api\/invitations\/([^/]+)\/checkout$/);
    const ticketPdfMatch = routePath.match(/^\/api\/invitations\/([^/]+)\/ticket\.pdf$/);
    const ticketQrMatch = routePath.match(/^\/api\/invitations\/([^/]+)\/ticket-qr\.png$/);
    const adminInvitationMatch = routePath.match(/^\/api\/admin\/invitations\/([^/]+)$/);
    const manualTicketMatch = routePath.match(/^\/api\/admin\/invitations\/([^/]+)\/issue-manual-ticket$/);

    if (req.method === "POST" && routePath === "/api/stripe/webhook") {
      const rawBody = await getRawBody(req);
      if (!stripeSignatureIsValid(rawBody, req.headers["stripe-signature"])) return error(res, 400, "Firma de Stripe no válida.");
      const event = JSON.parse(rawBody.toString("utf8"));
      if (event.type === "checkout.session.completed" && event.data?.object?.payment_status === "paid") {
        const invitations = await readInvitations();
        const invitation = invitations.find((item) => item.stripeSessionId === event.data.object.id || item.token === event.data.object.metadata?.invitation_token);
        if (invitation) await finalizePaidInvitation(invitations, invitation);
      }
      res.writeHead(200); res.end("ok"); return;
    }

    if (req.method === "GET" && routePath === "/health") {
      return json(res, 200, { status: "ok" });
    }
    if (req.method === "GET" && routePath === "/oauth/zoho/start") {
      if (!zohoClientId || !zohoClientSecret) return error(res, 503, "Faltan ZOHO_CLIENT_ID o ZOHO_CLIENT_SECRET en .env.");
      const authorize = new URL("https://accounts.zoho.eu/oauth/v2/auth");
      authorize.searchParams.set("scope", "ZohoCRM.modules.ALL,ZohoCRM.settings.ALL,offline_access");
      authorize.searchParams.set("client_id", zohoClientId);
      authorize.searchParams.set("response_type", "code");
      authorize.searchParams.set("access_type", "offline");
      authorize.searchParams.set("prompt", "consent");
      authorize.searchParams.set("redirect_uri", zohoRedirectUri);
      res.writeHead(302, { Location: authorize.toString() }); res.end(); return;
    }
    if (req.method === "GET" && routePath === "/oauth/zoho/callback") {
      const code = url.searchParams.get("code");
      if (!code) return error(res, 400, "Zoho no devolvió un código de autorización.");
      const body = querystring.stringify({ grant_type: "authorization_code", client_id: zohoClientId, client_secret: zohoClientSecret, redirect_uri: zohoRedirectUri, code });
      const tokenResponse = await fetch("https://accounts.zoho.eu/oauth/v2/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
      const token = await tokenResponse.json();
      if (!tokenResponse.ok || !token.refresh_token) return error(res, 400, token.error || "Zoho no entregó un refresh token.");
      zohoRefreshToken = token.refresh_token;
      persistEnvValue("ZOHO_REFRESH_TOKEN", zohoRefreshToken);
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      res.end("<h1>Zoho conectado</h1><p>Vuelve a Codex: el token se ha recibido correctamente. No cierres esta pestaña hasta que confirmemos la configuración.</p>");
      return;
    }
    if (req.method === "GET" && routePath === "/api/admin/invitations") {
      if (!adminAccessIsValid(req)) return error(res, 401, "Acceso de organización no autorizado.");
      const invitations = await readZohoInvitations();
      return json(res, 200, { invitations });
    }
    if (req.method === "GET" && routePath === "/api/admin/capacity") {
      if (!adminAccessIsValid(req)) return error(res, 401, "Acceso de organización no autorizado.");
      await releaseExpiredSeatReservations();
      return json(res, 200, { events: await capacitySummary() });
    }
    if (req.method === "POST" && routePath === "/api/admin/capacity") {
      if (!adminAccessIsValid(req)) return error(res, 401, "Acceso de organización no autorizado.");
      const body = JSON.parse((await getRawBody(req)).toString("utf8") || "{}"), capacity = Number(body.capacity), reservationMinutes = Number(body.reservationMinutes);
      if (typeof body.slug !== "string" || !body.slug || !Number.isInteger(capacity) || capacity < 1 || capacity > 5000) return error(res, 400, "Indica un aforo válido entre 1 y 5.000 plazas.");
      if (!Number.isInteger(reservationMinutes) || reservationMinutes < 5 || reservationMinutes > 30) return error(res, 400, "El tiempo de reserva debe estar entre 5 y 30 minutos.");
      return json(res, 200, { event: await updateCapacitySettings(body.slug, capacity, reservationMinutes) });
    }
    if (req.method === "POST" && routePath === "/api/admin/remove-internal-test-event") {
      if (!adminAccessIsValid(req)) return error(res, 401, "Acceso de organización no autorizado.");
      const body = JSON.parse((await getRawBody(req)).toString("utf8") || "{}");
      if (body.slug !== "segunda-mesa-madrid-2026" && !String(body.slug || "").startsWith("internal-capacity-test-")) return error(res, 400, "Solo se puede eliminar un evento interno de pruebas.");
      return json(res, 200, await removeInternalTestEvent(body.slug));
    }
    if (req.method === "GET" && routePath === "/api/admin/internal-test-event-details") {
      if (!adminAccessIsValid(req)) return error(res, 401, "Acceso de organización no autorizado.");
      return json(res, 200, { invitations: await internalTestEventDetails() });
    }
    if (req.method === "POST" && routePath === "/api/admin/enable-capacity-control") {
      if (!adminAccessIsValid(req)) return error(res, 401, "Acceso de organización no autorizado.");
      await enableCapacityControl();
      return json(res, 200, { status: "ready" });
    }
    if (req.method === "POST" && routePath === "/api/admin/create-stripe-test-invitation") {
      if (!adminAccessIsValid(req)) return error(res, 401, "Acceso de organización no autorizado.");
      return json(res, 201, await createStripeTestInvitation());
    }
    if (req.method === "POST" && routePath === "/api/admin/create-capacity-load-test") {
      if (!adminAccessIsValid(req)) return error(res, 401, "Acceso de organización no autorizado.");
      return json(res, 201, await createCapacityLoadTest());
    }
    if (req.method === "POST" && routePath === "/api/admin/reset-stripe-test-invitations") {
      if (!adminAccessIsValid(req)) return error(res, 401, "Acceso de organización no autorizado.");
      return json(res, 200, await resetStripeTestInvitations());
    }
    if (req.method === "GET" && routePath === "/api/admin/contacts") {
      if (!reviewAccessIsValid(req)) return error(res, 401, "Acceso CRM no autorizado.");
      return json(res, 200, { contacts: await searchZohoContacts(String(url.searchParams.get("q") || "").trim()) });
    }
    if (req.method === "GET" && routePath === "/api/admin/candidates") {
      if (!reviewAccessIsValid(req)) return error(res, 401, "Acceso CRM no autorizado.");
      return json(res, 200, { candidates: await invitationCandidates() });
    }
    if (manualTicketMatch && req.method === "POST") {
      if (!reviewAccessIsValid(req)) return error(res, 401, "Acceso CRM no autorizado.");
      return json(res, 200, await issueApprovedManualTicket(decodeURIComponent(manualTicketMatch[1])));
    }
    if (adminInvitationMatch && req.method === "GET") {
      if (!reviewAccessIsValid(req)) return error(res, 401, "Acceso CRM no autorizado.");
      const detail = await registrationDetail(adminInvitationMatch[1]);
      if (!detail) return error(res, 404, "Inscripción no encontrada.");
      return json(res, 200, detail);
    }
    if (req.method === "POST" && routePath === "/api/admin/prepare-invitation") {
      if (!reviewAccessIsValid(req)) return error(res, 401, "Acceso CRM no autorizado.");
      const body = JSON.parse((await getRawBody(req)).toString("utf8") || "{}");
      if (typeof body.contactId !== "string" || !body.contactId) return error(res, 400, "Selecciona un contacto del CRM.");
      return json(res, 201, await prepareInvitationFromContact(body.contactId));
    }
    if (req.method === "POST" && routePath === "/api/admin/prepare-invitations") {
      if (!reviewAccessIsValid(req)) return error(res, 401, "Acceso CRM no autorizado.");
      const body = JSON.parse((await getRawBody(req)).toString("utf8") || "{}"), candidates = Array.isArray(body.candidates) ? body.candidates.slice(0, 200) : [];
      if (!candidates.length) return error(res, 400, "Selecciona al menos una persona.");
      const results = [];
      for (const candidate of candidates) {
        try { results.push({ key: candidate.key, ...(await prepareInvitationCandidate(candidate)) }); }
        catch (candidateError) { results.push({ key: candidate.key, result: "error", error: candidateError.message }); }
      }
      return json(res, 201, { results });
    }
    if (req.method === "POST" && routePath === "/api/admin/delete-invitations") {
      if (!reviewAccessIsValid(req)) return error(res, 401, "Acceso CRM no autorizado.");
      const body = JSON.parse((await getRawBody(req)).toString("utf8") || "{}");
      const ids = Array.isArray(body.ids) ? body.ids.slice(0, 50) : [];
      if (!ids.length) return error(res, 400, "Selecciona al menos una inscripción.");
      return json(res, 200, await deleteUnpaidInvitations(ids));
    }
    if (req.method === "POST" && routePath === "/api/admin/session") {
      const body = JSON.parse((await getRawBody(req)).toString("utf8") || "{}");
      const supplied = String(body.token || "");
      if (!adminSecret || !supplied) return error(res, 401, "Acceso de organización no autorizado.");
      const expected = Buffer.from(adminSecret), received = Buffer.from(supplied);
      if (expected.length !== received.length || !crypto.timingSafeEqual(expected, received)) return error(res, 401, "Código incorrecto.");
      const expiresAt = Date.now() + 12 * 60 * 60 * 1000;
      const secure = appBaseUrl.startsWith("https://") ? "; Secure" : "";
      const sessionPath = appBasePath || "/";
      res.writeHead(204, { "Set-Cookie": `majlis_admin_session=${encodeURIComponent(signedAdminSession(expiresAt))}; Path=${sessionPath}; HttpOnly; SameSite=Strict${secure}; Max-Age=43200`, "Cache-Control": "no-store" });
      res.end();
      return;
    }
    if (req.method === "POST" && routePath === "/api/review/session") {
      if (!adminSessionIsValid(req)) return error(res, 401, "Acceso de organización no autorizado.");
      const body = JSON.parse((await getRawBody(req)).toString("utf8") || "{}"), supplied = String(body.token || "");
      if (!reviewSecret || !supplied) return error(res, 401, "Acceso CRM no autorizado.");
      const expected = Buffer.from(reviewSecret), received = Buffer.from(supplied);
      if (expected.length !== received.length || !crypto.timingSafeEqual(expected, received)) return error(res, 401, "Código CRM incorrecto.");
      const expiresAt = Date.now() + 4 * 60 * 60 * 1000, secure = appBaseUrl.startsWith("https://") ? "; Secure" : "", sessionPath = appBasePath || "/";
      res.writeHead(204, { "Set-Cookie": `majlis_review_session=${encodeURIComponent(signedReviewSession(expiresAt))}; Path=${sessionPath}; HttpOnly; SameSite=Strict${secure}; Max-Age=14400`, "Cache-Control": "no-store" });
      res.end(); return;
    }
    if (req.method === "POST" && routePath === "/api/admin/sync-invitations") {
      if (!adminAccessIsValid(req)) return error(res, 401, "Acceso de organización no autorizado.");
      await releaseExpiredSeatReservations();
      const results = await syncZohoInvitations();
      return json(res, 200, { results });
    }
    if (req.method === "POST" && routePath === "/api/zoho/sync-invitations") {
      if (!zohoSyncAccessIsValid(req)) return error(res, 401, "Webhook de Zoho no autorizado.");
      await releaseExpiredSeatReservations();
      const results = await syncZohoInvitations();
      return json(res, 200, { results });
    }
    if (req.method === "POST" && routePath === "/api/admin/install-schema") {
      if (!adminAccessIsValid(req)) return error(res, 401, "Acceso de organización no autorizado.");
      await installDatabaseSchema();
      return json(res, 201, { status: "installed" });
    }
    if (req.method === "POST" && routePath === "/api/admin/add-test-mode-column") {
      if (!adminAccessIsValid(req)) return error(res, 401, "Acceso de organización no autorizado.");
      await addTestModeColumn();
      return json(res, 200, { status: "ready" });
    }

    if (req.method === "POST" && routePath === "/api/check-in") {
      if (!scannerSecret) return error(res, 503, "El escáner aún no está configurado.");
      if (!scannerAccessIsValid(req)) return error(res, 401, "Acceso de organización no autorizado.");
      const submitted = JSON.parse((await getRawBody(req)).toString("utf8") || "{}");
      const qrValue = typeof submitted.qr === "string" ? submitted.qr.trim() : "";
      const qrToken = qrValue.replace(/^MAJLIS:TICKET:/, "");
      if (!qrToken) return error(res, 400, "Escanea un código QR válido.");
      const invitations = await readInvitations();
      const invitation = invitations.find((item) => item.ticket?.qrToken === qrToken);
      if (!invitation || invitation.status !== "paid" || !invitation.ticket) return error(res, 404, "Entrada no encontrada.");
      if (invitation.ticket.status === "used") return json(res, 409, checkInPayload(invitation, "already_used"));
      if (invitation.ticket.status !== "valid") return error(res, 410, "Esta entrada no es válida.");
      invitation.ticket.status = "used";
      invitation.ticket.checkedInAt = new Date().toISOString();
      await writeInvitation(invitation);
      if (invitation.zohoInvitationId) {
        try { await updateZohoInvitation(invitation.zohoInvitationId, { Stage: "Asistió" }); }
        catch (zohoError) { console.error("Entrada validada, pero no se pudo actualizar Zoho:", zohoError.message); }
      }
      return json(res, 200, checkInPayload(invitation, "admitted"));
    }

    // La página de pago no existe como página pública: sin token volvemos a la portada.
    if ((req.method === "GET" || req.method === "HEAD") && (routePath === "/" || routePath === "/index.html") && !url.searchParams.get("token")) {
      res.writeHead(302, { Location: "https://majlis.es/", "Cache-Control": "no-store" });
      res.end();
      return;
    }
    if ((req.method === "GET" || req.method === "HEAD") && routePath === "/admin.html" && !adminSessionIsValid(req)) {
      res.writeHead(302, { Location: "https://majlis.es/", "Cache-Control": "no-store" });
      res.end();
      return;
    }
    if ((req.method === "GET" || req.method === "HEAD") && routePath === "/review.html" && !reviewAccessIsValid(req)) {
      res.writeHead(302, { Location: "https://majlis.es/", "Cache-Control": "no-store" });
      res.end();
      return;
    }
    if ((req.method === "GET" || req.method === "HEAD") && routePath === "/review-access.html") {
      if (!adminSessionIsValid(req)) { res.writeHead(302, { Location: "https://majlis.es/", "Cache-Control": "no-store" }); res.end(); return; }
      if (reviewSessionIsValid(req)) { res.writeHead(302, { Location: `${appBaseUrl}/review.html`, "Cache-Control": "no-store" }); res.end(); return; }
      const reviewLogin = fs.readFileSync(path.join(root, "review-access.html"), "utf8");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }); res.end(req.method === "HEAD" ? undefined : reviewLogin); return;
    }
    if ((req.method === "GET" || req.method === "HEAD") && routePath === "/admin-login.html") {
      res.writeHead(302, { Location: "https://majlis.es/", "Cache-Control": "no-store" });
      res.end();
      return;
    }
    if ((req.method === "GET" || req.method === "HEAD") && adminLoginPath && routePath === adminLoginPath) {
      if (adminSessionIsValid(req)) { res.writeHead(302, { Location: `${appBaseUrl}/admin.html`, "Cache-Control": "no-store" }); res.end(); return; }
      const loginPage = fs.readFileSync(path.join(root, "admin-login.html"), "utf8").replace("<head>", `<head><base href="${appBasePath || "/"}/">`);
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      res.end(req.method === "HEAD" ? undefined : loginPage);
      return;
    }

    if (invitationMatch && req.method === "GET") {
      const invitation = (await readInvitations()).find((item) => item.token === invitationMatch[1]);
      if (!invitation) return error(res, 404, "Invitación no encontrada.");
      return json(res, 200, publicInvitation(invitation));
    }

    if ((ticketPdfMatch || ticketQrMatch) && req.method === "GET") {
      const token = (ticketPdfMatch || ticketQrMatch)[1];
      const invitation = (await readInvitations()).find((item) => item.token === token);
      if (!invitation) return error(res, 404, "Invitación no encontrada.");
      if (invitation.status !== "paid" || !invitation.ticket) return error(res, 409, "La entrada estará disponible cuando Stripe confirme la aportación.");
      if (ticketQrMatch) {
        const image = await qrPng(invitation, 1000);
        res.writeHead(200, { "Content-Type": "image/png", "Content-Disposition": `attachment; filename="qr-majlis-${invitation.ticket.code}.png"`, "Cache-Control": "private, no-store" });
        res.end(image);
        return;
      }
      await sendTicketPdf(res, invitation, url.searchParams.get("preview") === "1");
      return;
    }

    if (checkoutMatch && req.method === "POST") {
      await releaseExpiredSeatReservations();
      const invitations = await readInvitations();
      const invitation = invitations.find((item) => item.token === checkoutMatch[1]);
      if (!invitation) return error(res, 404, "Invitación no encontrada.");
      if (invitation.status === "paid") return error(res, 409, "Esta invitación ya se ha pagado.");
      if (invitation.status === "checkout_created" && invitation.stripeCheckoutUrl && invitation.seatReservationExpiresAt && new Date(invitation.seatReservationExpiresAt).getTime() > Date.now()) return json(res, 200, { checkoutUrl: invitation.stripeCheckoutUrl });
      if (invitation.status === "checkout_created" && invitation.stripeSessionId) {
        await expireStripeCheckout(invitation);
        invitation.status = "invited";
        invitation.stripeSessionId = null;
        invitation.stripeCheckoutUrl = null;
        invitation.checkoutExpiresAt = null;
        invitation.seatReservationExpiresAt = null;
        await writeInvitation(invitation);
        await clearSeatReservation(invitation);
      }
      if (invitation.status === "checkout_pending" && new Date(invitation.checkoutPendingAt).getTime() > Date.now() - 5 * 60 * 1000) return error(res, 409, "Estamos abriendo tu pago seguro. Espera un momento y vuelve a intentarlo.");
      const submitted = JSON.parse((await getRawBody(req)).toString("utf8") || "{}");
      if (typeof submitted.firstName !== "string" || typeof submitted.lastName !== "string" || !submitted.firstName.trim() || !submitted.lastName.trim()) return error(res, 400, "Indica tu nombre y apellidos.");
      if (typeof submitted.email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(submitted.email.trim())) return error(res, 400, "Indica un correo electrónico válido.");
      if (typeof submitted.phone !== "string" || submitted.phone.trim().replace(/[^0-9]/g, "").length < 7) return error(res, 400, "Indica un teléfono válido.");
      const topics = Array.isArray(invitation.event.topics) ? invitation.event.topics : [];
      const preferences = Array.isArray(submitted.topicPreferences) ? submitted.topicPreferences : [];
      if (topics.length && (preferences.length !== 3 || preferences.some((topic) => typeof topic !== "string" || !topics.includes(topic)) || new Set(preferences).size !== 3)) return error(res, 400, "Elige tres temas distintos y ordenados por preferencia.");
      if (typeof submitted.photoVideoConsent !== "boolean") return error(res, 400, "Indica tu preferencia sobre foto y vídeo.");
      invitation.firstName = submitted.firstName.trim().slice(0, 80);
      invitation.lastName = submitted.lastName.trim().slice(0, 120);
      invitation.email = submitted.email.trim().slice(0, 254).toLowerCase();
      invitation.phone = submitted.phone.trim().slice(0, 40);
      invitation.topicPreferences = topics.length ? preferences : [];
      invitation.otherTopics = typeof submitted.otherTopics === "string" ? submitted.otherTopics.trim().slice(0, 1000) : "";
      invitation.expectations = typeof submitted.expectations === "string" ? submitted.expectations.trim().slice(0, 1000) : "";
      invitation.photoVideoConsent = submitted.photoVideoConsent;
      invitation.photoVideoConsentAt = new Date().toISOString();
      invitation.allergies = typeof submitted.allergies === "string" ? submitted.allergies.trim().slice(0, 500) : "";
      let reservation;
      try {
        reservation = await reserveSeat(invitation);
      } catch (reservationError) {
        if (/plazas para este encuentro ya están cubiertas/i.test(reservationError.message)) return error(res, 409, reservationError.message);
        throw reservationError;
      }
      invitation.seatReservationExpiresAt = reservation.expiresAt;
      invitation.checkoutAttempt = reservation.attempt;
      invitation.status = "checkout_pending";
      invitation.checkoutPendingAt = new Date().toISOString();
      await writeInvitation(invitation);
      try {
        const checkout = await createStripeCheckout(invitation);
        invitation.stripeSessionId = checkout.id;
        invitation.stripeCheckoutUrl = checkout.url;
        invitation.checkoutExpiresAt = new Date(checkout.expires_at * 1000).toISOString();
        invitation.status = "checkout_created";
        delete invitation.checkoutPendingAt;
        await writeInvitation(invitation);
        if (invitation.zohoInvitationId) {
          try {
            if (invitation.zohoContactId) await updateZohoContact(invitation.zohoContactId, { First_Name: invitation.firstName, Last_Name: invitation.lastName, Email: invitation.email, Phone: invitation.phone });
            await updateZohoInvitation(invitation.zohoInvitationId, { Description: crmRegistrationDescription(invitation) });
          }
          catch (zohoError) { console.error("Checkout creado, pero no se pudo actualizar Zoho:", zohoError.message); }
        }
        return json(res, 200, { checkoutUrl: checkout.url });
      } catch (checkoutError) {
        invitation.status = "invited";
        invitation.seatReservationExpiresAt = null;
        delete invitation.checkoutPendingAt;
        await writeInvitation(invitation);
        await clearSeatReservation(invitation);
        throw checkoutError;
      }
    }

    if (req.method !== "GET" && req.method !== "HEAD") return error(res, 405, "Método no permitido.");
    const fileRequestPath = decodeURIComponent(routePath);
    const relative = fileRequestPath === "/" ? "index.html" : fileRequestPath.replace(/^\/+/, "");
    const target = path.resolve(root, relative);
    const publicFile = relative === "index.html" || relative === "admin.html" || relative === "review.html" || relative === "scanner.html" || relative === "data/ticket-template-clean.png" || relative.startsWith("assets/");
    if (!target.startsWith(root + path.sep) || !publicFile || relative.split("/").some((part) => part.startsWith("."))) return error(res, 403, "Acceso denegado.");
    fs.readFile(target, (readError, body) => {
      if (readError) { res.writeHead(readError.code === "ENOENT" ? 404 : 500); res.end("No encontrado"); return; }
      res.writeHead(200, { "Content-Type": mimeTypes[path.extname(target)] || "application/octet-stream", "Cache-Control": "no-store" });
      res.end(req.method === "HEAD" ? undefined : body);
    });
  } catch (caught) { console.error(caught); error(res, 500, caught.message || "Error interno."); }
}).listen(port, process.env.HOST || "127.0.0.1", () => console.log(`Tickets Majlis listening on ${appBaseUrl}`));
