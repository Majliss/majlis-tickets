"use strict";

const fs = require("fs");
const path = require("path");
const dotenv = require("dotenv");

const root = path.resolve(__dirname, "..");
const source = path.join(root, ".env");
const destination = path.join(root, "dist", "tickets-app", ".env");
const values = dotenv.parse(fs.readFileSync(source));

for (const key of ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "SCANNER_ACCESS_TOKEN", "ADMIN_ACCESS_TOKEN", "ZOHO_CLIENT_ID", "ZOHO_CLIENT_SECRET", "ZOHO_REFRESH_TOKEN", "DB_PASSWORD"]) {
  if (!values[key]) throw new Error(`Falta ${key} en .env.`);
}

values.APP_BASE_URL = "https://majlis.es/tickets";
values.ZOHO_REDIRECT_URI = "https://majlis.es/tickets/oauth/zoho/callback";
values.USE_DATABASE = "true";
delete values.PORT;
delete values.FTP_PASSWORD;

const output = Object.entries(values).map(([key, value]) => `${key}=${JSON.stringify(value)}`).join("\n") + "\n";
fs.writeFileSync(destination, output, { mode: 0o600 });
console.log(".env de producción preparado sin mostrar claves.");
