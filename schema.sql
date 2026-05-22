-- ============================================
-- Schema para Portfolio App (Neon Postgres)
-- v0.1.0 — añade cifrado E2E + passkeys
-- ============================================
-- Ejecutar UNA SOLA VEZ desde el SQL Editor de Neon
-- (Dashboard de Neon → tu proyecto → SQL Editor)
--
-- Si ya tenías la versión 0.0.x desplegada, este script es idempotente:
-- añade las columnas nuevas con ALTER TABLE ... ADD COLUMN IF NOT EXISTS
-- y crea las tablas nuevas con CREATE TABLE IF NOT EXISTS.

-- Tabla principal de datos del portfolio
CREATE TABLE IF NOT EXISTS portfolio_data (
  id          TEXT PRIMARY KEY DEFAULT 'main',
  txs         JSONB NOT NULL DEFAULT '[]',
  prices      JSONB NOT NULL DEFAULT '{}',
  price_meta  JSONB NOT NULL DEFAULT '{}',
  fx_cache    JSONB NOT NULL DEFAULT '{}',
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ====== v0.1.0: columnas para cifrado E2E ======
-- kdf_salt          : sal aleatoria (base64) usada por PBKDF2(password) para derivar KEK
-- kdf_iterations    : nº de iteraciones de PBKDF2 (para futuras migraciones)
-- wrapped_dek_pw    : DEK envuelto por la KEK derivada de la contraseña { iv, ct } (JSON base64)
-- enc_iv            : IV (base64) usado para cifrar el payload con DEK
-- enc_ciphertext    : payload cifrado (base64) — contiene txs/prices/priceMeta/fxCache
-- schema_version    : marca la versión del formato de datos almacenado
ALTER TABLE portfolio_data ADD COLUMN IF NOT EXISTS kdf_salt        TEXT;
ALTER TABLE portfolio_data ADD COLUMN IF NOT EXISTS kdf_iterations  INTEGER;
ALTER TABLE portfolio_data ADD COLUMN IF NOT EXISTS wrapped_dek_pw  JSONB;
ALTER TABLE portfolio_data ADD COLUMN IF NOT EXISTS enc_iv          TEXT;
ALTER TABLE portfolio_data ADD COLUMN IF NOT EXISTS enc_ciphertext  TEXT;
ALTER TABLE portfolio_data ADD COLUMN IF NOT EXISTS schema_version  INTEGER NOT NULL DEFAULT 0;

-- Fila inicial
INSERT INTO portfolio_data (id) VALUES ('main')
ON CONFLICT (id) DO NOTHING;

CREATE INDEX IF NOT EXISTS idx_portfolio_id ON portfolio_data(id);

-- Auditoría de logins
CREATE TABLE IF NOT EXISTS login_attempts (
  id          SERIAL PRIMARY KEY,
  ip          TEXT,
  success     BOOLEAN NOT NULL,
  method      TEXT NOT NULL DEFAULT 'password',  -- 'password' | 'passkey'
  user_agent  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Si la tabla ya existía, asegurarse de que tiene la columna method
ALTER TABLE login_attempts ADD COLUMN IF NOT EXISTS method TEXT NOT NULL DEFAULT 'password';

CREATE INDEX IF NOT EXISTS idx_login_attempts_ip_time
  ON login_attempts(ip, created_at DESC);

-- ====== v0.1.0: passkeys (WebAuthn) ======
-- Una fila por credencial registrada.
-- credential_id     : ID público del autenticador (base64url)
-- public_key        : clave pública COSE (base64) para verificar firmas
-- counter           : contador anti-replay
-- transports        : array de transportes ("internal", "usb", "ble", "nfc", "hybrid")
-- name              : etiqueta legible (ej. "iPhone de Daniel")
-- prf_salt          : sal usada con la extensión PRF para derivar la KEK del passkey
-- wrapped_dek_pk    : DEK envuelto por la KEK derivada del PRF del passkey { iv, ct }
-- last_used_at      : última vez que se usó para login
CREATE TABLE IF NOT EXISTS passkeys (
  id              SERIAL PRIMARY KEY,
  credential_id   TEXT UNIQUE NOT NULL,
  public_key      TEXT NOT NULL,
  counter         BIGINT NOT NULL DEFAULT 0,
  transports      JSONB,
  name            TEXT,
  prf_salt        TEXT NOT NULL,
  wrapped_dek_pk  JSONB NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_passkeys_credential_id ON passkeys(credential_id);

-- Tabla de retos WebAuthn pendientes (TTL corto)
-- Necesaria porque las funciones serverless no comparten memoria entre invocaciones.
CREATE TABLE IF NOT EXISTS webauthn_challenges (
  id          SERIAL PRIMARY KEY,
  challenge   TEXT UNIQUE NOT NULL,
  purpose     TEXT NOT NULL,  -- 'registration' | 'authentication'
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_webauthn_challenges_challenge
  ON webauthn_challenges(challenge);

-- Limpieza periódica recomendada (ejecutar manualmente o vía cron):
-- DELETE FROM webauthn_challenges WHERE created_at < now() - interval '5 minutes';

SELECT 'Schema v0.1.0 creado/actualizado correctamente' AS status;
