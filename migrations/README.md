# Migraciones MySQL

Cada cambio estructural de la base de datos se añade aquí en un archivo SQL nuevo y ordenado por fecha:

`AAAAMMDD_descripcion_corta.sql`

Ejemplo: `20261208_add_partner_invitation_fields.sql`.

Una migración aplicada no se modifica ni se borra. Las correcciones se hacen mediante una migración posterior. Antes de aplicarla en producción se prueba en la base de datos de pruebas y se realiza una copia de seguridad.
