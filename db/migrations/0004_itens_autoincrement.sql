-- 0004_itens_autoincrement.sql
-- Um id de item apagado não pode voltar a ser usado: uma tela desatualizada mudaria o status do
-- ovo errado. O SQLite só aceita AUTOINCREMENT ao criar a tabela, por isso ela é recriada, igual à
-- da 0001 no resto. Nenhuma tabela referencia itens; as views saem antes e voltam idênticas.

DROP VIEW v_item_ingredientes;
DROP VIEW v_item_componentes;
DROP VIEW v_pedidos_saldo;

CREATE TABLE itens_nova (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  pedido_id       INTEGER NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
  tipo_ovo        TEXT    NOT NULL CHECK (tipo_ovo IN ('Colher', 'Trufado')),
  chocolate_id    INTEGER REFERENCES chocolates(id),
  casca_id        INTEGER REFERENCES cascas(id),
  recheio_id      INTEGER REFERENCES recheios(id),
  recheio2_id     INTEGER REFERENCES recheios(id),   -- meio a meio (cada metade pesa 0,5)
  docinho_id      INTEGER REFERENCES docinhos(id),   -- NULL = sem docinho
  infantil        INTEGER NOT NULL DEFAULT 0 CHECK (infantil IN (0, 1)),
  preco_centavos  INTEGER NOT NULL DEFAULT 0 CHECK (preco_centavos >= 0),
  status          TEXT    NOT NULL DEFAULT 'a_fazer' CHECK (status IN ('a_fazer', 'feito', 'entregue')),
  observacao      TEXT,
  codigo_legado   TEXT,                              -- ex.: 'P001' na planilha de 2026
  dados_originais TEXT,                              -- JSON com os textos da planilha (só importação)
  criado_em       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  criado_por      TEXT,
  alterado_em     TEXT,
  alterado_por    TEXT,
  CHECK (recheio2_id IS NULL OR recheio_id IS NOT NULL)
);

INSERT INTO itens_nova (
  id, pedido_id, tipo_ovo, chocolate_id, casca_id, recheio_id, recheio2_id, docinho_id, infantil,
  preco_centavos, status, observacao, codigo_legado, dados_originais, criado_em, criado_por, alterado_em, alterado_por
) SELECT
  id, pedido_id, tipo_ovo, chocolate_id, casca_id, recheio_id, recheio2_id, docinho_id, infantil,
  preco_centavos, status, observacao, codigo_legado, dados_originais, criado_em, criado_por, alterado_em, alterado_por
FROM itens;

DROP TABLE itens;
ALTER TABLE itens_nova RENAME TO itens;
CREATE INDEX idx_itens_pedido ON itens (pedido_id);

-- Saldo de cada pedido: "recebido" e "faltante" deixam de ser digitados.
CREATE VIEW v_pedidos_saldo AS
SELECT
  p.id                                   AS pedido_id,
  p.temporada,
  COALESCE(i.n_itens, 0)                 AS n_itens,
  COALESCE(i.valor_itens, 0)             AS valor_itens_centavos,
  p.taxa_entrega_centavos,
  COALESCE(i.valor_itens, 0) + p.taxa_entrega_centavos                      AS total_centavos,
  COALESCE(g.pago, 0)                    AS pago_centavos,
  COALESCE(i.valor_itens, 0) + p.taxa_entrega_centavos - COALESCE(g.pago, 0) AS faltante_centavos
FROM pedidos p
LEFT JOIN (SELECT pedido_id, COUNT(*) AS n_itens, SUM(preco_centavos) AS valor_itens
           FROM itens GROUP BY pedido_id) i ON i.pedido_id = p.id
LEFT JOIN (SELECT pedido_id, SUM(valor_centavos) AS pago
           FROM pagamentos WHERE excluido_em IS NULL GROUP BY pedido_id) g ON g.pedido_id = p.id
WHERE p.excluido_em IS NULL;

-- Componentes (receitas e ingredientes diretos) consumidos por cada item.
CREATE VIEW v_item_componentes AS
WITH partes AS (
  SELECT i.id AS item_id, i.tipo_ovo, 'recheio' AS alvo, i.recheio_id AS alvo_id,
         CASE WHEN i.recheio2_id IS NULL THEN 1.0 ELSE 0.5 END AS peso
    FROM itens i WHERE i.recheio_id IS NOT NULL
  UNION ALL
  SELECT i.id, i.tipo_ovo, 'recheio', i.recheio2_id, 0.5
    FROM itens i WHERE i.recheio2_id IS NOT NULL
  UNION ALL
  SELECT i.id, i.tipo_ovo, 'docinho', i.docinho_id, 1.0
    FROM itens i WHERE i.docinho_id IS NOT NULL
  UNION ALL
  SELECT i.id, i.tipo_ovo, 'chocolate', i.chocolate_id, 1.0
    FROM itens i WHERE i.chocolate_id IS NOT NULL
  UNION ALL
  SELECT i.id, i.tipo_ovo, 'casca', i.casca_id, 1.0
    FROM itens i WHERE i.casca_id IS NOT NULL
)
SELECT p.item_id, p.alvo, p.alvo_id, c.receita_id, c.ingrediente_id,
       c.quantidade * p.peso AS quantidade
FROM partes p
JOIN consumo c
  ON c.alvo = p.alvo AND c.alvo_id = p.alvo_id
 AND (c.tipo_ovo IS NULL OR c.tipo_ovo = p.tipo_ovo);

-- Ingredientes totais por item (receitas expandidas).
CREATE VIEW v_item_ingredientes AS
SELECT item_id, ingrediente_id, quantidade
  FROM v_item_componentes WHERE ingrediente_id IS NOT NULL
UNION ALL
SELECT ic.item_id, ri.ingrediente_id, ic.quantidade * ri.quantidade
  FROM v_item_componentes ic
  JOIN receita_ingredientes ri ON ri.receita_id = ic.receita_id
 WHERE ic.receita_id IS NOT NULL;
