# Integración Tickets → Zoho CRM

## Decisión de datos

El CRM ya solo dispone de cuatro campos personalizados en **Posibles clientes**. Por ello, Zoho no será la base de datos de seguridad de las entradas: la plataforma de tickets conservará el token privado, la sesión de Stripe, el QR y el historial técnico. Zoho recibirá una copia operativa para que el equipo pueda segmentar y consultar el estado de cada persona.

No se guardarán en Zoho el enlace privado de pago ni el token del QR.

## Cuatro campos que conviene crear

| Campo | Tipo | Valores / uso |
| --- | --- | --- |
| `Evento Majlis` | Lista de selección | `Segunda Mesa · Madrid · 26/12/2026` y futuras ediciones |
| `Estado de entrada` | Lista de selección | `prioritario`, `invitado`, `checkout_creado`, `pagado`, `entrada_emitida`, `usado`, `caducado`, `cancelado` |
| `Código de entrada` | Línea única | Código visible de la entrada, por ejemplo `MJ-ABC123-0001` |
| `Check-in realizado el` | Fecha/hora | Vacío hasta que se valide el QR en puerta |

Se reutilizan los campos ya existentes: nombre, apellidos, correo, teléfono, perfil de LinkedIn, sector y **Fuente de Posible cliente**. Las respuestas de la Segunda Mesa (temas ordenados, otros intereses, expectativas y consentimiento) se sincronizarán como una nota estructurada del posible cliente. Las alergias solo estarán en la plataforma de tickets y se mostrarán al equipo de catering autorizado: no deben enviarse al CRM general.

## Cuándo se sincroniza

1. Al crear o importar una invitación: evento, fuente y estado `invitado`.
2. Al abrir checkout: estado `checkout_creado`.
3. Solo después de validar el webhook firmado de Stripe: estado `pagado`, código de entrada y nota con las respuestas.
4. Al generar el PDF/QR: estado `entrada_emitida`.
5. Al primer escaneo válido: estado `usado` y fecha/hora de check-in.

## Seguridad

- La sincronización se hará desde el servidor con OAuth de Zoho; nunca desde el navegador.
- Las credenciales de Zoho permanecerán en variables de entorno del servidor, igual que Stripe.
- Los fallos de sincronización se guardarán para reintentarse: un fallo de Zoho no puede impedir una confirmación de pago ni invalidar una entrada.
- Antes de conectar OAuth se deberán crear los cuatro campos y guardar sus API names exactos.
