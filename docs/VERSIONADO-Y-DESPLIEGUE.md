# Versionado y despliegue de Majlis Tickets

## Regla principal

La rama `main` representa exactamente la última versión publicada en producción. Nunca se modifica producción para después intentar recordar qué cambió: todo cambio nace en Git y se despliega desde una versión identificable.

## Ramas

- `main`: producción.
- `feat/nombre-corto`: funcionalidad nueva.
- `fix/nombre-corto`: corrección urgente o de un error.
- `chore/nombre-corto`: mantenimiento sin cambio funcional.

Una rama se integra en `main` solo después de probarla y de que una segunda persona la revise.

## Versiones

Se etiqueta cada publicación estable:

- `v1.0.0`: base inicial.
- `v1.1.0`: funcionalidad compatible nueva.
- `v1.1.1`: corrección sin funcionalidad nueva.
- `v2.0.0`: cambio incompatible o rediseño relevante del flujo.

Antes de publicar, actualizar `CHANGELOG.md` y crear una etiqueta anotada con la versión.

## Entornos

| Entorno | Datos | Stripe | Zoho | Uso |
| --- | --- | --- | --- | --- |
| Local | Datos ficticios | Test | No conectado o campaña de prueba | Desarrollo |
| Pruebas | Base MySQL independiente | Test | Campaña de prueba | Validación de equipo |
| Producción | Datos reales | Live | CRM real | Invitados reales |

No reutilizar base de datos, claves ni campañas entre pruebas y producción.

## Secretos y datos personales

- `.env` nunca se sube a Git ni se envía por chat.
- Solo `.env.example` documenta los nombres de variables necesarias.
- No versionar `data/invitations.json`, PDFs emitidos, QR de asistentes, exportaciones de Zoho ni copias de MySQL con datos reales.
- Revocar y sustituir de inmediato cualquier clave que se haya compartido accidentalmente.

## Base de datos

Todo cambio de MySQL se añade como una migración nueva en `migrations/`, por ejemplo `20261208_add_partner_fields.sql`. No editar una migración ya aplicada. Antes de ejecutar una migración en producción: copia de seguridad de MySQL, prueba en entorno de pruebas y registro en el changelog.

## Despliegue en cPanel

1. Confirmar que la rama a publicar es `main` y está limpia.
2. Etiquetar la versión y anotar el cambio en `CHANGELOG.md`.
3. Ejecutar `npm ci` y `npm run build:cpanel` localmente.
4. Probar el paquete generado con datos de prueba.
5. Hacer copia de seguridad de la base MySQL y de `tickets-app/app.js` en el servidor.
6. Subir únicamente el paquete generado a `tickets-app/`; mantener el `.env` existente del servidor.
7. Aplicar, si corresponde, la migración previamente validada.
8. Reiniciar Passenger actualizando `tickets-app/tmp/restart.txt`.
9. Comprobar `/tickets/health`, el acceso de una invitación de prueba y el registro de errores.
10. Si falla, volver a la etiqueta anterior y restaurar la copia de seguridad de base de datos solo si la migración lo exige.

## Prohibido

- Editar `app.js` de producción como fuente principal.
- Subir `node_modules`, `.env`, exportaciones de CRM o PDFs de asistentes.
- Cambiar columnas de MySQL manualmente y sin migración.
- Probar pagos reales con invitados reales.
