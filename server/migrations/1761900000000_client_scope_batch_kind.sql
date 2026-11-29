-- Up Migration
-- Lote de vídeo para análise é separado do lote de artes (tela e link próprios, sem termos de Instagram).
ALTER TABLE batches ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'artes' CHECK (kind IN ('artes', 'video'));

-- Escopo contratado do cliente, só informativo.
ALTER TABLE clients ADD COLUMN IF NOT EXISTS traffic_manager_id int REFERENCES users(id);
ALTER TABLE clients ADD COLUMN IF NOT EXISTS has_stories boolean NOT NULL DEFAULT false;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS qty_avulsas int NOT NULL DEFAULT 0 CHECK (qty_avulsas >= 0);
ALTER TABLE clients ADD COLUMN IF NOT EXISTS qty_feed int NOT NULL DEFAULT 0 CHECK (qty_feed >= 0);
ALTER TABLE clients ADD COLUMN IF NOT EXISTS qty_videos int NOT NULL DEFAULT 0 CHECK (qty_videos >= 0);
ALTER TABLE clients ADD COLUMN IF NOT EXISTS notes text;

-- Down Migration
ALTER TABLE clients DROP COLUMN IF EXISTS notes;
ALTER TABLE clients DROP COLUMN IF EXISTS qty_videos;
ALTER TABLE clients DROP COLUMN IF EXISTS qty_feed;
ALTER TABLE clients DROP COLUMN IF EXISTS qty_avulsas;
ALTER TABLE clients DROP COLUMN IF EXISTS has_stories;
ALTER TABLE clients DROP COLUMN IF EXISTS traffic_manager_id;
ALTER TABLE batches DROP COLUMN IF EXISTS kind;
