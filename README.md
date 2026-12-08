# Tickets Majlis

Prototipo visual inicial para `tickets.majlis.es`. Incluye la página privada de invitación y un primer diseño de panel de organización.

## Estado

Incluye una primera integración de servidor para Stripe Checkout: crea sesiones de pago individuales y solo emite la entrada después de recibir `checkout.session.completed` con pago confirmado mediante webhook. Tras la confirmación, permite descargar el PDF de la entrada, descargar su QR en PNG y añadir el evento al calendario. La invitación recoge nombre, apellidos, correo, teléfono, tres preferencias de tema, intereses adicionales, expectativas, consentimiento de foto/vídeo y alergias; los temas se configuran por edición. Aún faltan la autenticación del panel, la base de datos de producción, el envío de correo y la conexión con Zoho CRM.

No utiliza Apple Wallet ni Google Wallet; ofrecerá PDF, QR descargable y archivo de calendario.

Las plantillas de correo de invitación y pago confirmado están preparadas en `emails/`. Se activarán cuando el dominio tenga autenticación SPF/DKIM/DMARC y se configure el proveedor de envío desde el servidor definitivo.

El flujo operativo acordado para la Segunda Mesa está documentado en `docs/segunda-mesa-operativa.md`.

La preparación de despliegue para cPanel (PHP/MySQL, esquema de datos, dependencias y configuración) está en `cpanel/`.

## Vista local

Para revisar solo el recorrido visual, abrir `index.html` en un navegador. Sin un parámetro `token`, el formulario simula una confirmación.

Para probar Stripe en local, copia `.env.example` a un archivo local de variables de entorno y establece las dos claves de prueba. Inicia `node server.js` con esas variables disponibles. La invitación de prueba se abre en `/?token=demo-7b8cf20e54f94f04a44efb13`.

## Despliegue en el servidor de Majlis

1. Copiar esta carpeta al servidor y crear allí `.env` a partir de `.env.example`.
2. Establecer `APP_BASE_URL=https://majlis.es/invitaciones` y las claves privadas de Stripe solo en ese archivo `.env`.
3. Ejecutar `docker compose up -d --build`.
4. Configurar el proxy HTTPS del servidor para dirigir la ruta `/invitaciones/` al puerto `8080` y comprobar `https://majlis.es/invitaciones/health`.
5. En Stripe, actualizar el webhook a `https://majlis.es/invitaciones/api/stripe/webhook`.

El proxy HTTPS, el firewall y los registros DNS son responsabilidad del servidor. No se debe publicar ni copiar `.env` al repositorio.

Ejemplo Nginx para mantener la web pública actual intacta:

```nginx
location /invitaciones/ {
  proxy_pass http://127.0.0.1:8080/;
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-Proto $scheme;
}
```
