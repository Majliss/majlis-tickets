# Traspaso del proyecto — Tickets Majlis

Este documento permite a otra IA continuar el trabajo sin necesitar leer la conversación original. Describe el estado real del proyecto a 1 de diciembre de 2026. **No contiene secretos.** Las credenciales solo viven en el `.env` local/servidor y en los servicios correspondientes.

## Objetivo

Majlis organiza eventos por invitación. La plataforma debe crear enlaces privados de aportación/pago mediante Stripe, emitir una entrada con QR solo tras el pago confirmado, reflejar el ciclo en Zoho CRM y permitir a organización consultar y validar asistentes.

El proyecto actual está desplegado en:

- App pública: `https://majlis.es/tickets/`
- La raíz sin token o una URL pública debe redirigir a `https://majlis.es/`.
- CRM: Zoho CRM.
- Pagos: Stripe.
- Hosting: cPanel/Passenger + MySQL de Majlis.

## Evento activo

- Campaña Zoho: **Segunda mesa en Madrid**.
- Fecha: sábado 26 de diciembre, 10:00–13:30.
- Lugar: Talent Garden Madrid (zona Atocha).
- Aportación: 30,99 €.
- Aforo configurado: 175 plazas.
- Reserva temporal antes de Stripe: 10 minutos.
- Las invitaciones no caducan automáticamente. Permanecen válidas mientras el evento siga abierto y haya plazas.
- No es una venta pública: la aportación se presenta como apoyo/donación a la organización. No se emiten facturas; el criterio actual es recibo/confirmación de Stripe.

## Flujo acordado

1. Organización añade un **Contacto** a la campaña de Zoho del evento.
2. Un cron de cPanel ejecuta la sincronización cada 5 minutos.
3. La app busca todas las campañas con `Status = Inscripciones abiertas` y, para cada contacto de ellas que no tenga Inscripción, crea una **Inscripción / Oportunidad (Potential)** en Zoho:
   - relacionada con el Contacto y `Campaign_Source`;
   - `Stage = Invitado`;
   - enlace privado en `Next_Step`;
   - registro local de invitación asociado.
4. La cadencia de Zoho envía los correos al quedar la Inscripción en `Invitado` y tener `Next_Step`. Esa parte la gestiona Mohammed Makhfi/Gabinete, no la app.
5. La persona abre su URL única, confirma/corrige datos y pulsa para aportar/pagar.
6. Antes de crear la sesión de Stripe, la app bloquea el evento y comprueba aforo: pagos confirmados + reservas activas de 10 min. Si está lleno, no se llega a Stripe.
7. Stripe Checkout procesa el pago. **El webhook**, nunca el redirect del navegador, confirma el pago.
8. El webhook actualiza la Inscripción en Zoho a `Pagado`, fecha, método Tarjeta y estado de pago Pagado; emite código/QR/entrada. La cadencia deja de enviar recordatorios al salir de `Invitado`.
9. Después del pago, la página privada permite descargar PDF, QR PNG y calendario. El enlace puede seguir utilizándose tras pagar para volver a descargar la entrada.
10. En puerta, el escáner valida el QR y actualiza a `Asistió`. Tras cerrar el evento, los que sigan en Pagado se marcan `No asistió`.
11. Si rechaza expresamente: `Rechazado` + `Dijo que no`. No se rechaza automáticamente por el paso del tiempo.

Fases finales permitidas en CRM: `Invitado → Pagado → Asistió / No asistió`, o `Rechazado`.

## Integraciones y responsabilidades

### Zoho CRM

- La campaña es el evento: no usar el antiguo campo/lista `Evento_Majlis` como fuente principal.
- La app soporta **todas** las campañas abiertas, no solamente la Segunda Mesa.
- La sincronización está paginada, preparada para 500+ contactos.
- El cron desplegado llama a `POST /tickets/api/zoho/sync-invitations` con `ZOHO_SYNC_TOKEN`.
- Script desplegado: `tickets-app/scripts/zoho-sync-cron.sh`.
- Evidencia operativa: se verificó una ejecución correcta el 28 de noviembre de 2026. Si deja de crear inscripciones, comprobar primero el cron, el timestamp `tickets-app/tmp/zoho-sync-cron-last-success.txt`, logs de Passenger y permisos/tokens Zoho.
- Los temas/preguntas de la Segunda Mesa están configurados específicamente para su ID de campaña. Las campañas futuras sí crean enlaces, pero requerirán configurar sus propios datos/evento/preguntas antes de abrirlas.

### Stripe

- El webhook productivo es: `https://majlis.es/tickets/api/stripe/webhook`.
- Debe mantener cuerpo raw para verificar la firma de Stripe.
- Las claves de Stripe y el signing secret van exclusivamente en `.env` del servidor.
- No confiar en `success_url` para emitir entradas: solo el webhook de pago confirmado puede hacerlo.

### Correo

- La app no manda actualmente campañas de invitación: Zoho/Gabinete lo hace mediante cadencias.
- La cadencia prevista: invitación inicial, recordatorio día 1 y último aviso día 4. Al terminar los recordatorios, el enlace sigue válido.
- El correo/entrada posterior al pago debe coordinarse con la cadencia/plantilla de Zoho. No duplicar envíos desde la app sin decidirlo con Mohammed.

## Panel de organización

Archivos principales: `admin.html`, `review.html`, `review-access.html`, `scanner.html`.

- El panel general muestra datos mínimos (privacidad) y se abre con su clave de organización.
- Tiene filtro de evento, estado y búsqueda por nombre/apellidos.
- `Ver ficha` despliega la ficha bajo el registro.
- Los datos completos de CRM exigen una segunda autorización distinta desde `review-access.html`; la sesión se guarda en cookie.
- La tabla muestra acceso: Sin entrada / Pendiente de validar / Validada / No asistió.
- El escáner QR se usa el día del evento y marca la asistencia.

Nunca publicar estas claves, URLs con token ni capturas donde aparezcan.

## Diseño de la entrada

El diseño vigente es el paquete R1 «pase negro» recibido de Majlis.

- Generador: `ticket-r1.js`.
- Recursos: `data/ticket-r1/` (tipografías, logo, textura).
- El PDF se genera dinámicamente al descargar, por tanto una entrada ya pagada recibe el diseño/correcciones actuales al volver a descargarla.
- Tras pago, la web previsualiza el **PDF oficial** en un iframe (`assets/tickets.js`) para evitar que una maqueta HTML difiera de la descarga.
- El QR usa el payload interno `MAJLIS:TICKET:<qrToken>`. No sustituirlo por una URL: el escáner actual depende de dicho formato.
- El 29 de noviembre se corrigió la opacidad del fondo QR: fondo crema opaco y módulos negros opacos para mejor lectura. Si se edita el PDF, mantener contraste alto y zona despejada.

## Código y estructura

Ruta local de trabajo:

`C:\Users\YonkiPC\Documents\Codex\2026-11-19\fam\outputs\tickets-majlis`

Archivos relevantes:

- `server.js`: API, Stripe, MySQL, Zoho, invitaciones, aforo, QR y validación.
- `ticket-r1.js`: composición del PDF oficial.
- `assets/tickets.js` y `assets/tickets.css`: experiencia de invitación/pago/confirmación.
- `admin.html`: panel general.
- `scripts/zoho-sync-cron.sh`: llamada autenticada al sync.
- `.env.example`: lista de variables; no usar valores reales en repositorio.
- `docs/`: documentación histórica; algunas piezas antiguas ya no reflejan el despliegue actual.

Build de cPanel:

```powershell
npm run build:cpanel
```

No subir `node_modules`. El build genera un `app.js` empaquetado con esbuild.

## Despliegue actual

El hosting es cPanel y se accede por Web Disk/WebDAV o FTPS. La app Node no es pública directamente:

- App/Passenger: `tickets-app/app.js`.
- Estáticos públicos: `public_html/tickets/`.
- Restart de Passenger: actualizar `tickets-app/tmp/restart.txt` y esperar una petición.
- Logs de errores: `tickets-app/stderr.log`.
- MySQL está en el mismo servidor; host `localhost`. Las variables `DB_*` ya existen/van en `.env`.

Para desplegar manualmente una modificación:

1. Ejecutar `npm run build:cpanel` localmente.
2. Subir `dist/tickets-app/app.js` a `tickets-app/app.js`.
3. Subir los estáticos modificados a `tickets-app/assets/` y/o `public_html/tickets/` según corresponda.
4. Si cambian scripts, subirlos a `tickets-app/scripts/`.
5. Actualizar `tickets-app/tmp/restart.txt`.
6. Probar una URL pública sin token (debe ir a Majlis), una invitación de prueba y los logs, sin exponer tokens.

## Seguridad que no se debe romper

- La ruta pública `/tickets/`, `/tickets/index.html` o URL sin token no debe mostrar formularios ni errores técnicos: redirige a `https://majlis.es/`.
- Una invitación es personal y de un solo pago; tras pago no debe permitir una nueva sesión Stripe.
- El control real de pago lo hace el webhook firmado, no el navegador.
- El aforo se reserva transaccionalmente antes de Stripe y expira a los 10 minutos; no depender solo de un contador mostrado en UI.
- Mantener tokens largos, no predecibles y nunca listarlos desde la API.
- No subir `.env`, bases de datos, logs, PDFs reales ni secretos a Git/carpeta pública.
- Para el acceso FTP, usar el nombre de servidor que indicó hosting (certificado de `*.web-hosting.com`), no necesariamente `majlis.es`, para evitar alerta de certificado.

## Pendiente importante: numeración de entradas

**No está resuelto todavía.** Actualmente `invitation.number` se asigna al crear una invitación y se calcula a partir del máximo global existente. Por eso puede aparecer, por ejemplo, `Nº 310` aunque el aforo del evento sea 175.

El comportamiento deseado es:

- asignar el número solo al confirmar el pago mediante webhook;
- numeración correlativa **por evento**, empezando en 1;
- primera aportación confirmada = Nº 1; máximo 175 según aforo;
- usar una transacción/lock de MySQL para evitar duplicados cuando dos pagos llegan a la vez;
- aprovechar la restricción existente `unique_event_number (event_id, invitation_number)`;
- revisar/renumerar cuidadosamente los registros reales ya pagados antes de activarlo.

No afirmar que esta parte está implementada hasta probar dos pagos/concurrencia y una campaña independiente.

## Datos de prueba y limpieza

- Se borraron las invitaciones de prueba Stripe y el evento de aforo cero usado para la prueba.
- Se eliminó la invitación de prueba de Yazan de la Segunda Mesa y su pertenencia a esa campaña, conservando historial del primer evento.
- Puede quedar en Zoho un contacto de prueba llamado `Prueba Correos M2 (no usar)`, creado para comprobar la cadencia; Mohammed puede eliminarlo.
- Antes de demostraciones, crear una invitación de prueba deliberada y borrarla al acabar. No modificar ni borrar contactos/inscripciones reales sin identificar primero campaña, contacto, estado de pago y relación de CRM.

## Cómo retomar una incidencia

1. Identificar si es UI, app, Stripe, Zoho, cron, MySQL o despliegue.
2. Leer primero `server.js` y el endpoint implicado; verificar el estado actual en Zoho/MySQL de forma no destructiva.
3. En pagos, reproducir solo con claves y datos de prueba aislados.
4. En cambios de diseño del ticket, generar PDF y comprobar visualmente antes de desplegar.
5. Tras desplegar, probar rutas sin token, invitación no pagada, paid page y panel según proceda.
6. Comunicar siempre lo que está hecho y lo que sigue pendiente; no prometer automatizaciones de Zoho/correo sin verificar el dato real.

## Decisiones de producto ya tomadas

- No Apple/Google Wallet por ahora, para evitar cuentas/costes: PDF, QR y calendario son las alternativas.
- No reembolsos automatizados por ahora.
- El enlace no se debe reenviar, pero no se solicita doble verificación por email: una vez pagado se consume para nuevo pago y queda ligado a la entrada.
- Organización también debería aportar/pagar según decisión de Mohammed; no hay excepción automática en la app.
- Las preguntas del evento pueden cambiar, pero nombre, apellidos, email y teléfono son datos básicos previstos. Para la Segunda Mesa: tres preferencias de temas sin repetir, otros temas opcional, expectativas opcional, consentimiento de foto/vídeo y alergias/intolerancias opcional.

