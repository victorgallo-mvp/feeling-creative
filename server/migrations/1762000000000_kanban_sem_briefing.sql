-- Up Migration
-- A coluna "Briefing" saiu do Kanban: lote novo já nasce em "Em produção" e os que estavam em
-- Briefing passam para lá. O valor continua existindo no tipo, só não é mais usado.
ALTER TABLE batches ALTER COLUMN kanban_status SET DEFAULT 'em_producao';
UPDATE batches SET kanban_status = 'em_producao' WHERE kanban_status = 'briefing';

-- Down Migration
ALTER TABLE batches ALTER COLUMN kanban_status SET DEFAULT 'briefing';
