-- Up Migration
-- Vídeo para análise: um vídeo enviado só para revisão (sem legenda nem moldura de Instagram).
-- O cliente marca pontos do vídeo (tempo + texto) e aprova ou pede ajustes.
ALTER TYPE creative_type ADD VALUE IF NOT EXISTS 'video_analise';

CREATE TABLE IF NOT EXISTS creative_notes (
  id           serial PRIMARY KEY,
  creative_id  int NOT NULL REFERENCES creatives(id) ON DELETE CASCADE,
  version      int NOT NULL,
  time_seconds numeric(8,2) NOT NULL CHECK (time_seconds >= 0),
  text         text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS creative_notes_creative_idx ON creative_notes (creative_id, version, time_seconds);

-- Down Migration
-- O valor 'video_analise' permanece no enum (o Postgres não remove valor de enum); só a tabela sai.
DROP TABLE IF EXISTS creative_notes;
