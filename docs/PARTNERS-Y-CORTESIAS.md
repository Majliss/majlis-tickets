# Invitaciones de partner y cortesía

Este documento define la ampliación del flujo de Majlis Tickets. Se desarrolla en la rama `feat/partner-invitations` y no se despliega ni se ejecuta contra producción sin prueba previa y aprobación.

## Principio

Todo acceso usa la misma invitación privada e impredecible. No existen enlaces públicos de descuento, códigos promocionales compartibles ni páginas alternativas de pago.

Cada invitación pertenece a un evento y tiene:

- Tipo: `normal`, `partner` o `courtesy`.
- Partner opcional.
- Precio aplicado e inmutable una vez creada la invitación.
- Fecha de caducidad opcional y comprobada por el servidor.
- Estado de invitación: disponible, reservado, pagado o cancelado.
- Estado de asistencia independiente: pendiente, asistió o no asistió.

La terminología interna actual (`invited`, `checkout_created`, `paid`, etc.) se mapeará a esos estados para conservar compatibilidad con invitaciones existentes.

## Tipos

| Tipo | Stripe | Importe | Uso |
| --- | --- | --- | --- |
| Normal | Sí | Tarifa del evento | Invitación ordinaria |
| Partner | Sí | Tarifa patrocinada configurada | Invitado atribuido a una marca/partner |
| Courtesy | No | 0 € | Staff, organización o cortesía aprobada |

Una cortesía también consume una plaza del aforo y del cupo de partner, si tiene partner.

## Capacidad y concurrencia

Al crear Checkout o confirmar una cortesía, la aplicación bloqueará en una única transacción:

1. El evento.
2. La asignación de cupo del partner, si existe.
3. La invitación individual.

Se cuentan pagos confirmados y reservas activas. Una reserva de Stripe dura el tiempo configurado para el evento; al caducar se libera. El aforo general nunca puede ser superado por la suma de tarifas normales, partners y cortesías.

## Datos y privacidad

El partner se guarda como atribución interna. No se crea acceso del partner al CRM ni al panel de Majlis.

Los informes externos de partner solo incluyen métricas agregadas: invitaciones emitidas, pagos, importe agregado y asistencia. Compartir identidad, contacto, sector u otro dato personal exige una base jurídica y consentimiento separado, explícito y documentado.

## Zoho CRM

El evento continúa siendo `Campaign_Source`. La inscripción/Oportunidad sigue siendo el registro operativo.

Antes de activar la sincronización se crearán estos campos en el módulo de Inscripciones/Oportunidades y se confirmarán sus nombres API:

| Etiqueta visible | Tipo recomendado | Uso |
| --- | --- | --- |
| Tipo de invitación | Lista | Normal / Partner / Cortesía |
| Partner | Lista o búsqueda | Atribución interna |
| Precio aplicado | Moneda | Importe asignado a la persona |
| Fecha de caducidad | Fecha y hora | Límite opcional de la invitación |

La app leerá esos valores al sincronizar y escribirá de vuelta: URL privada, fase, pago, fecha de pago, método, QR/entrada y check-in. Hasta que los nombres API estén confirmados, no se programan valores fijos contra Zoho.

## Migración MySQL

La migración `20261208_partner_invitation_model.sql` añade las tablas `partners` y `event_partner_allocations`, y añade a `invitations` tipo, partner, precio aplicado y cancelación. Es aditiva: las invitaciones actuales mantienen su comportamiento y pasan a ser `normal` con la tarifa vigente del evento.

## Criterios para publicar

- Invitación normal conserva el flujo actual.
- Invitación partner usa exclusivamente el precio asignado por servidor.
- Una cortesía no llama a Stripe ni permite reutilizar el enlace.
- El aforo total y el cupo de partner resisten dos intentos simultáneos.
- Una invitación caducada no permite Checkout ni cortesía.
- Webhook de Stripe crea una sola entrada y actualiza Zoho sin sobrescribir otros pagos.
- Pruebas de Stripe y Zoho usan datos y campaña de prueba.
