-- Up Migration
-- Integração com o Feeling Hub. Só tabelas novas, usadas apenas pelo módulo src/hub: nenhuma
-- tabela existente é alterada. Sem chaves estrangeiras de propósito, para não interferir em
-- exclusões e no restante do sistema.

-- cliente daqui -> cliente do hub (cópia local do de-para que mora no hub)
CREATE TABLE hub_client_map (
  client_id     int PRIMARY KEY,
  hub_client_id int NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- último estado da produção enviado, por cliente e mês
CREATE TABLE hub_sync_state (
  client_id   int NOT NULL,
  year        int NOT NULL,
  month       int NOT NULL,
  hash        text,
  sent_at     timestamptz,
  attempts    int NOT NULL DEFAULT 0,
  next_try_at timestamptz,
  last_error  text,
  PRIMARY KEY (client_id, year, month)
);

-- alerta de pedido de ajuste publicado por lote
CREATE TABLE hub_alert_state (
  batch_id      int PRIMARY KEY,
  hub_client_id int NOT NULL,
  status        text NOT NULL,
  hash          text,
  payload       jsonb,
  sent_at       timestamptz,
  attempts      int NOT NULL DEFAULT 0,
  next_try_at   timestamptz,
  last_error    text
);

-- Down Migration
DROP TABLE hub_alert_state;
DROP TABLE hub_sync_state;
DROP TABLE hub_client_map;
