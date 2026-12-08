# Paquete cPanel - Majlis Tickets

Este paquete es la versión de producción prevista para cPanel: PHP 8.1+, MySQL y HTTPS. No se debe subir `.env` a un repositorio ni dejarlo accesible desde la web.

## Lo que se prepara antes de subir

1. En cPanel, crear una base MySQL y un usuario con permisos sobre ella.
2. Importar `database.sql` desde phpMyAdmin.
3. Copiar `.env.example` como `.env` fuera de `public/` y rellenar únicamente claves privadas del servidor.
4. Ejecutar `composer install --no-dev --optimize-autoloader` mediante Terminal de cPanel, o pedir al hosting que ejecute Composer. Esto instala Stripe, generación QR y PDF.
5. Configurar el Document Root de `majlis.es/invitaciones/` para servir la carpeta `public/`, o crear un alias/rewrite hacia ella.
6. Mantener HTTPS activo y configurar Stripe con `https://majlis.es/invitaciones/api/stripe/webhook`.

## Qué queda conectado después del despliegue

- Enlace individual de 5 días.
- Stripe Checkout y webhook firmado.
- Entrada PDF/QR y control de un solo uso en puerta.
- Sincronización con Zoho mediante OAuth, con credenciales únicamente en `.env`.
- Correo de confirmación desde `hola@majlis.es` una vez estén completados los registros SPF/DKIM/DMARC.

## Importante

El FTP sirve para subir archivos. La creación de la base MySQL, la instalación de Composer y la configuración del Document Root se hacen desde cPanel. No se deben reutilizar contraseñas compartidas por chat; deben regenerarse antes del despliegue.
