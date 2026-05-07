-- ============================================
-- Schema para Portfolio App (Neon Postgres)
-- ============================================
-- Ejecutar UNA SOLA VEZ desde el SQL Editor de Neon
-- (Dashboard de Neon → tu proyecto → SQL Editor)

CREATE TABLE IF NOT EXISTS portfolio_data (
  id          TEXT PRIMARY KEY DEFAULT 'main',
  txs         JSONB NOT NULL DEFAULT '[]',
  prices      JSONB NOT NULL DEFAULT '{}',
  price_meta  JSONB NOT NULL DEFAULT '{}',
  fx_cache    JSONB NOT NULL DEFAULT '{}',
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Insertar la fila inicial (vacía)
INSERT INTO portfolio_data (id) VALUES ('main')
ON CONFLICT (id) DO NOTHING;

-- Índice para acelerar updates por id (ya es PK pero lo dejamos explícito)
CREATE INDEX IF NOT EXISTS idx_portfolio_id ON portfolio_data(id);

-- Tabla simple de auditoría de logins (opcional pero recomendable)
CREATE TABLE IF NOT EXISTS login_attempts (
  id          SERIAL PRIMARY KEY,
  ip          TEXT,
  success     BOOLEAN NOT NULL,
  user_agent  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_login_attempts_ip_time
  ON login_attempts(ip, created_at DESC);

-- Verificar que todo se creó correctamente
SELECT 'Schema creado correctamente' AS status;
