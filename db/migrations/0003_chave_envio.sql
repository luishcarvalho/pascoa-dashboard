-- 0003_chave_envio.sql
-- Chave gerada pela tela de cadastro para cada pedido novo. Se a conexão do celular cair e a
-- tela reenviar o pedido, a chave repetida impede que ele seja gravado duas vezes.
ALTER TABLE pedidos ADD COLUMN chave_envio TEXT;
CREATE UNIQUE INDEX ux_pedidos_chave_envio ON pedidos (chave_envio) WHERE chave_envio IS NOT NULL;
