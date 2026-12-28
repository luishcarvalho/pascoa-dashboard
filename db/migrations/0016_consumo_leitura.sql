-- 0016_consumo_leitura.sql
-- As contas de ingredientes liam todos os ovos, de todos os anos, uma vez para cada regra de consumo.
-- Os resultados são os mesmos: só muda a ordem da leitura. Nenhum dado é alterado.
-- No SQLite, CROSS JOIN fixa a ordem: primeiro o ovo, depois só as regras dele, pelo índice idx_consumo_alvo.
DROP VIEW v_item_ingredientes;
DROP VIEW v_item_componentes;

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
    FROM itens i WHERE i.docinho_id IS NOT NULL AND i.docinhos IS NULL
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
CROSS JOIN consumo c
  ON c.alvo = p.alvo AND c.alvo_id = p.alvo_id
 AND (c.tipo_ovo IS NULL OR c.tipo_ovo = p.tipo_ovo)
UNION ALL
-- Docinho por quantidade não vem de uma regra de consumo: alvo_id fica vazio.
SELECT i.id, 'docinho', NULL, u.receita_id, u.ingrediente_id, j.value * 1.0 / COALESCE(r.rendimento_unidades, 1)
  FROM itens i
  JOIN json_each(i.docinhos) j
  JOIN docinho_unidades u ON u.id = CAST(j.key AS INTEGER)
  LEFT JOIN receitas r ON r.id = u.receita_id;

CREATE VIEW v_item_ingredientes AS
SELECT item_id, ingrediente_id, quantidade
  FROM v_item_componentes WHERE ingrediente_id IS NOT NULL
UNION ALL
SELECT ic.item_id, ri.ingrediente_id, ic.quantidade * ri.quantidade
  FROM v_item_componentes ic
  JOIN receita_ingredientes ri ON ri.receita_id = ic.receita_id
 WHERE ic.receita_id IS NOT NULL;
