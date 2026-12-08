# Despliegue en cPanel: Majlis Tickets

La carpeta que se sube por FTP es `dist/tickets-app/`. No se sube `node_modules`, el código fuente ni un archivo `.env` de prueba.

## Preparación local

Desde la carpeta del proyecto:

```powershell
npm run build:cpanel
```

Esto crea `dist/tickets-app/` con `app.js`, las páginas, recursos, la plantilla PDF y los datos de prueba.

## Subida

1. Conectar con FTPS usando el usuario personal de cPanel.
2. Subir el contenido de `dist/tickets-app/` a `tickets-app/` del servidor.
3. Crear en esa misma carpeta el archivo privado `tickets-app/.env`. No debe quedar dentro de `public_html`.
4. Reiniciar creando o actualizando `tickets-app/tmp/restart.txt`.

## `.env` de producción

Copiar los valores privados existentes, sin publicarlos, y cambiar estas líneas:

```env
APP_BASE_URL=https://majlis.es/tickets
USE_DATABASE=true
DB_HOST=localhost
DB_NAME=palahmrj_tickets
DB_USER=palahmrj_tickets
ZOHO_REDIRECT_URI=https://majlis.es/tickets/oauth/zoho/callback
```

Mantener también `DB_PASSWORD`, las claves de Stripe, los tokens de Zoho, `SCANNER_ACCESS_TOKEN` y `ADMIN_ACCESS_TOKEN`.

## Base de datos

Antes de activar `USE_DATABASE=true`, importar `cpanel/database.sql` en la base `palahmrj_tickets` con phpMyAdmin. Incluye las tablas de eventos, invitaciones, tickets y eventos de webhook.

## Comprobaciones después de subir

- `https://majlis.es/tickets/health` debe devolver `{"status":"ok"}`.
- Abrir `https://majlis.es/tickets/admin.html` y comprobar las invitaciones de Zoho.
- En Stripe, configurar el webhook `https://majlis.es/tickets/api/stripe/webhook` y colocar su signing secret en `STRIPE_WEBHOOK_SECRET`.
- Consultar `tickets-app/stderr.log` si cPanel devuelve un error.

La aplicación acepta tanto peticiones que cPanel reenvíe como `/api/...` como las que conserven `/tickets/api/...`.
