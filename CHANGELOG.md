# Cambios de Majlis Tickets

Este archivo registra únicamente cambios publicados o listos para publicar.
No incluir datos personales, enlaces de invitación, secretos ni identificadores de pagos.

## [1.0.2] - 2026-12-18

### Operativa

- Las inscripciones confirmadas en Zoho como `Pagado + Efectivo` o `Pagado + Exento` pueden emitir una entrada privada sin pasar por Stripe.
- La emisión manual comprueba el estado en Zoho, vincula la entrada al evento/campaña, respeta el aforo y conserva el enlace en la Inscripción.

## [1.0.1] - 2026-12-08

### Seguridad

- El escáner de puerta muestra los datos de asistentes como texto seguro, sin interpretar HTML.
- La vista de revisión del CRM solo convierte en enlace los perfiles HTTPS válidos de LinkedIn.

## [1.0.0] - 2026-12-08

### Base versionada

- Primera fotografía controlada de la plataforma de invitaciones privadas.
- Integración con campañas de Zoho, Stripe Checkout, QR/PDF, panel y escáner.
- Aforo por evento con reserva temporal de plaza.
- Corrección de concurrencia entre sincronización de Zoho y webhook de Stripe.

