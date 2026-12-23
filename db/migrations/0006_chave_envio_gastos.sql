-- 0006_chave_envio_gastos.sql
-- Chave gerada pela tela de gastos para cada gasto novo. Se a conexão do celular cair e a
-- tela reenviar o gasto, a chave repetida impede que ele seja gravado duas vezes.
ALTER TABLE gastos ADD COLUMN chave_envio TEXT;
CREATE UNIQUE INDEX ux_gastos_chave_envio ON gastos (chave_envio) WHERE chave_envio IS NOT NULL;
