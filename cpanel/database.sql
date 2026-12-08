CREATE TABLE events (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  slug VARCHAR(120) NOT NULL UNIQUE,
  name VARCHAR(180) NOT NULL,
  edition VARCHAR(120) NOT NULL,
  city VARCHAR(120) NOT NULL,
  starts_at DATETIME NOT NULL,
  ends_at DATETIME NOT NULL,
  venue VARCHAR(180) NOT NULL,
  address VARCHAR(255) NOT NULL,
  price_cents INT UNSIGNED NOT NULL,
  payment_deadline_days TINYINT UNSIGNED NOT NULL DEFAULT 5,
  topics JSON NOT NULL,
  capacity SMALLINT UNSIGNED NOT NULL DEFAULT 200,
  seat_reservation_minutes TINYINT UNSIGNED NOT NULL DEFAULT 10,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE partners (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  slug VARCHAR(80) NOT NULL UNIQUE,
  name VARCHAR(180) NOT NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  zoho_reference VARCHAR(100) NULL UNIQUE,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE invitations (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id BIGINT UNSIGNED NOT NULL,
  invitation_token CHAR(64) NOT NULL UNIQUE,
  source ENUM('priority_crm','first_table','application','organizer') NOT NULL,
  invitation_type ENUM('normal','partner','courtesy') NOT NULL DEFAULT 'normal',
  partner_id BIGINT UNSIGNED NULL,
  applied_price_cents INT UNSIGNED NOT NULL DEFAULT 0,
  test_mode TINYINT(1) NOT NULL DEFAULT 0,
  status ENUM('priority','application_received','invited','checkout_pending','checkout_created','paid','expired','cancelled') NOT NULL DEFAULT 'invited',
  invitation_number INT UNSIGNED NOT NULL,
  first_name VARCHAR(80) NOT NULL,
  last_name VARCHAR(120) NOT NULL,
  email VARCHAR(254) NOT NULL,
  phone VARCHAR(40) NOT NULL,
  topic_preferences JSON NOT NULL,
  other_topics TEXT NULL,
  expectations TEXT NULL,
  photo_video_consent TINYINT(1) NULL,
  photo_video_consent_at DATETIME NULL,
  allergies VARCHAR(500) NULL,
  expires_at DATETIME NOT NULL,
  stripe_checkout_session_id VARCHAR(255) NULL UNIQUE,
  stripe_checkout_url TEXT NULL,
  stripe_checkout_expires_at DATETIME NULL,
  seat_reservation_expires_at DATETIME NULL,
  checkout_attempt INT UNSIGNED NOT NULL DEFAULT 0,
  paid_at DATETIME NULL,
  cancelled_at DATETIME NULL,
  cancellation_reason VARCHAR(255) NULL,
  ticket_code VARCHAR(40) NULL UNIQUE,
  qr_token CHAR(64) NULL UNIQUE,
  ticket_status ENUM('valid','used','void') NULL,
  checked_in_at DATETIME NULL,
  zoho_record_id VARCHAR(100) NULL,
  confirmation_email_sent_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_invitations_event FOREIGN KEY (event_id) REFERENCES events(id),
  CONSTRAINT fk_invitation_partner FOREIGN KEY (partner_id) REFERENCES partners(id),
  UNIQUE KEY unique_event_number (event_id, invitation_number),
  KEY idx_invitations_status (event_id, status),
  KEY idx_invitation_partner_status (partner_id, status),
  KEY idx_invitations_expiry (expires_at),
  KEY idx_invitations_seat_reservation (event_id, seat_reservation_expires_at)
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

CREATE TABLE stripe_webhook_events (
  stripe_event_id VARCHAR(255) PRIMARY KEY,
  event_type VARCHAR(120) NOT NULL,
  received_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO events (slug, name, edition, city, starts_at, ends_at, venue, address, price_cents, payment_deadline_days, topics, capacity)
VALUES (
  'segunda-mesa-madrid-2026',
  'Segunda Mesa de Majlis',
  'Segunda Mesa',
  'Madrid',
  '2026-12-26 10:00:00',
  '2026-12-26 13:30:00',
  'Talent Garden Madrid',
  'C. de Juan de Mariana, 15, 28045 Madrid',
  3099,
  5,
  JSON_ARRAY(
    'El futuro de la vivienda y la construcción', 'Innovación en salud',
    'Oportunidades derivadas de la revolución agéntica',
    'Industria, transición energética, sostenibilidad y movilidad del futuro',
    'Negocio con el Golfo y el norte de África', 'El mercado halal como oportunidad',
    'Finanzas e inversión ética', 'Emprender y hacer crecer una empresa',
    'Trabajar en el sector público', 'Impacto social y tercer sector',
    'Filantropía y fundaciones de la comunidad',
    'La imagen de la comunidad en los medios'
  ),
  200
);
