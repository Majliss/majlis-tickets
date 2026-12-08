# Segunda Mesa - flujo operativo

## Prioridad

Del martes 24 al jueves 26, las personas ya registradas en el CRM y asistentes al primer encuentro reciben una invitación privada para registrarse y pagar directamente. No pasan por preinscripción.

## Apertura general

1. El jueves se deja listo el formulario de preinscripción de la Segunda Mesa.
2. El viernes 27 se publica en redes.
3. El equipo revisa solicitudes y envía una invitación privada solo a las personas aceptadas.
4. Las personas que el equipo quiera invitar por WhatsApp se registran primero en el formulario actual del CRM y luego siguen el mismo proceso.

## Invitación y pago

1. Cada invitación tiene un enlace privado, individual y válido mientras el evento permanezca abierto y queden plazas disponibles.
2. Se entrega por correo o WhatsApp según el canal disponible.
3. La persona revisa los datos del evento, completa nombre, apellidos, correo y teléfono, ordena tres temas distintos por preferencia, puede añadir otros intereses, indicar qué espera de la mesa, elegir Sí/No para foto y vídeo e indicar alergias o intolerancias para el catering.
4. Paga con Stripe.
5. El webhook de Stripe confirma el pago, emite su QR/PDF y actualiza el estado de la invitación. El correo de confirmación debe enviarse automáticamente en ese momento; como máximo, dentro de 48 horas.
6. En el acceso se escanea el QR: el primer uso se admite y queda marcado como utilizado.

## Datos a sincronizar con Zoho CRM

- Persona: nombre, apellidos, correo y LinkedIn.
- Intereses: tema elegido y expectativas.
- Consentimiento de foto/vídeo y momento de la respuesta.
- Operativa: fuente de invitación, evento, estado de invitación, pago Stripe, código de entrada, QR y hora de check-in.

## Estados

`prioritario` -> `invitado` -> `checkout_creado` -> `pagado` -> `entrada_emitida` -> `usado`

Las personas de preinscripción entran en `solicitud_recibida` antes de `invitado`.
