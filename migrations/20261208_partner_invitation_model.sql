-- Majlis Tickets: partners, tarifas patrocinadas y cortesías.
--
-- Esta migración es ADITIVA. No modifica ni elimina invitaciones existentes.
-- Ejecutar una sola vez, primero en la base de pruebas y después en producción
-- tras realizar una copia de seguridad de MySQL.

CREATE TABLE partners (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  slug VARCHAR(80) NOT NULL UNIQUE,
  name VARCHAR(180) NOT NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  zoho_reference VARCHAR(100) NULL UNIQUE,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE event_partner_allocations (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id BIGINT UNSIGNED NOT NULL,
  partner_id BIGINT UNSIGNED NOT NULL,
  invitation_type ENUM('partner','courtesy') NOT NULL,
  price_cents INT UNSIGNED NOT NULL DEFAULT 0,
  capacity SMALLINT UNSIGNED NULL,
  starts_at DATETIME NULL,
  expires_at DATETIME NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_partner_allocation_event FOREIGN KEY (event_id) REFERENCES events(id),
  CONSTRAINT fk_partner_allocation_partner FOREIGN KEY (partner_id) REFERENCES partners(id),
  UNIQUE KEY unique_event_partner_type (event_id, partner_id, invitation_type),
  KEY idx_partner_allocation_active (event_id, active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE invitations
  ADD COLUMN invitation_type ENUM('normal','partner','courtesy') NOT NULL DEFAULT 'normal' AFTER source,
  ADD COLUMN partner_id BIGINT UNSIGNED NULL AFTER invitation_type,
  ADD COLUMN applied_price_cents INT UNSIGNED NOT NULL DEFAULT 0 AFTER partner_id,
  ADD COLUMN cancelled_at DATETIME NULL AFTER paid_at,
  ADD COLUMN cancellation_reason VARCHAR(255) NULL AFTER cancelled_at,
  ADD CONSTRAINT fk_invitation_partner FOREIGN KEY (partner_id) REFERENCES partners(id),
  ADD KEY idx_invitation_partner_status (partner_id, status);

-- Los registros históricos conservan su tarifa del evento como precio aplicado.
UPDATE invitations i
JOIN events e ON e.id = i.event_id
SET i.applied_price_cents = e.price_cents
WHERE i.applied_price_cents = 0 AND i.invitation_type = 'normal';
