"use strict";

const { build } = require("esbuild");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const output = path.join(root, "dist", "tickets-app");

fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });

async function main() {
  await build({
    entryPoints: [path.join(root, "server.js")], outfile: path.join(output, "app.js"),
    bundle: true, platform: "node", target: "node20", format: "cjs", legalComments: "none"
  });
  for (const file of ["index.html", "admin.html", "admin-login.html", "review.html", "review-access.html", "scanner.html"]) fs.copyFileSync(path.join(root, file), path.join(output, file));
  fs.copyFileSync(path.join(root, "cpanel", "database.sql"), path.join(output, "database.sql"));
  for (const directory of ["assets", "data"]) fs.cpSync(path.join(root, directory), path.join(output, directory), { recursive: true });
  fs.cpSync(path.join(root, "node_modules", "pdfkit", "js", "standard-fonts"), path.join(output, "standard-fonts"), { recursive: true });
  fs.writeFileSync(path.join(output, ".env.example"), fs.readFileSync(path.join(root, ".env.example")));
  console.log(`Paquete listo en ${output}`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
