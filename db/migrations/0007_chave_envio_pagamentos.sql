-- 0007_chave_envio_pagamentos.sql
-- chave_envio: a mesma proteção da 0003 e da 0006, para pagamentos lançados em pedido já salvo.
-- excluido_por: e-mail de quem removeu o pagamento.
ALTER TABLE pagamentos ADD COLUMN chave_envio TEXT;
ALTER TABLE pagamentos ADD COLUMN excluido_por TEXT;
CREATE UNIQUE INDEX ux_pagamentos_chave_envio ON pagamentos (chave_envio) WHERE chave_envio IS NOT NULL;
