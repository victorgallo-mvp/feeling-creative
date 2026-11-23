-- Up Migration
-- Pessoa da equipe sem login: basta o nome para poder ser marcada como gestor responsável de um cliente.
-- E-mail e senha passam a ser opcionais; só quem tem os dois consegue entrar no sistema.
ALTER TABLE users ALTER COLUMN email DROP NOT NULL;
ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;

-- Down Migration
-- Quem estava sem login ganha um e-mail fictício e uma senha impossível de acertar (continua sem conseguir entrar).
UPDATE users SET email = 'sem-login-' || id || '@local.invalid' WHERE email IS NULL;
UPDATE users SET password_hash = '!' WHERE password_hash IS NULL;
ALTER TABLE users ALTER COLUMN email SET NOT NULL;
ALTER TABLE users ALTER COLUMN password_hash SET NOT NULL;
