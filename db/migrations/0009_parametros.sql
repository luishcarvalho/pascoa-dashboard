-- 0009_parametros.sql
-- Tela de Parâmetros: valores padrão por temporada e controle de edição simultânea.

-- Sugeridos no cadastro; o pedido guarda o que foi cobrado de verdade.
ALTER TABLE temporadas ADD COLUMN taxa_entrega_centavos INTEGER CHECK (taxa_entrega_centavos >= 0);  -- NULL = sem padrão
ALTER TABLE temporadas ADD COLUMN sinal_percentual INTEGER NOT NULL DEFAULT 50 CHECK (sinal_percentual BETWEEN 1 AND 100);

-- Uma linha só. A versão vale para o conjunto: receitas, consumo, preços e cardápio.
CREATE TABLE parametros (
  id            INTEGER PRIMARY KEY CHECK (id = 1),
  versao        INTEGER NOT NULL DEFAULT 1,
  alterado_em   TEXT,
  alterado_por  TEXT
);
INSERT INTO parametros (id) VALUES (1);
