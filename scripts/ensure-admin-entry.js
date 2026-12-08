"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const envPath = path.join(path.resolve(__dirname, ".."), ".env");
const current = fs.readFileSync(envPath, "utf8");
let updated = current;
if (!/^ADMIN_LOGIN_PATH=/m.test(updated)) updated = `${updated.replace(/\s*$/, "")}\nADMIN_LOGIN_PATH=organizacion/acceso-${crypto.randomBytes(12).toString("base64url")}\n`;
if (!/^ZOHO_SYNC_TOKEN=/m.test(updated)) updated = `${updated.replace(/\s*$/, "")}\nZOHO_SYNC_TOKEN=${crypto.randomBytes(32).toString("base64url")}\n`;
if (!/^CRM_REVIEW_ACCESS_TOKEN=/m.test(updated)) updated = `${updated.replace(/\s*$/, "")}\nCRM_REVIEW_ACCESS_TOKEN=${crypto.randomBytes(24).toString("base64url")}\n`;
if (updated !== current) fs.writeFileSync(envPath, updated);
console.log("Acceso privado y token de automatización preparados.");
