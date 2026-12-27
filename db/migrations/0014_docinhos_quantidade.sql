-- 0014_docinhos_quantidade.sql
-- Docinhos por quantidade em cada ovo. O combinado pronto (docinho_id) vira só a sugestão de cada recheio.

-- O que se conta dentro do ovo. Cada um gasta uma unidade de uma receita ou de um ingrediente.
CREATE TABLE docinho_unidades (
  id              INTEGER PRIMARY KEY,
  nome            TEXT    NOT NULL UNIQUE,
  receita_id      INTEGER REFERENCES receitas(id),
  ingrediente_id  INTEGER REFERENCES ingredientes(id),
  ordem           INTEGER NOT NULL,
  CHECK ((receita_id IS NULL) <> (ingrediente_id IS NULL))
);
INSERT INTO docinho_unidades (id, nome, receita_id, ingrediente_id, ordem) VALUES
  (1, 'Brigadeiro',     5,    NULL, 1),
  (2, 'Ninho',          6,    NULL, 2),
  (3, 'Morango',        NULL, 10,   3),
  (4, 'Ferrero Rocher', NULL, 11,   4),
  (5, 'Tortuguita',     NULL, 12,   5),
  (6, 'Bala Fini',      NULL, 13,   6),
  (7, 'Marshmallow',    NULL, 14,   7);

-- {"1":6,"3":3} = 6 Brigadeiro e 3 Morango; {} = sem docinho; NULL = ovo antigo, que vale por docinho_id.
ALTER TABLE itens ADD COLUMN docinhos TEXT CHECK (docinhos IS NULL OR json_valid(docinhos));
ALTER TABLE ovos_prontos ADD COLUMN docinhos TEXT CHECK (docinhos IS NULL OR json_valid(docinhos));

-- Sugestão de cada recheio, no ovo de colher. NULL = sem sugestão: quem cadastra escolhe (Prestígio).
ALTER TABLE recheios ADD COLUMN docinho_id INTEGER REFERENCES docinhos(id);
UPDATE recheios SET docinho_id = CASE id
  WHEN 1 THEN 3   -- Brigadeiro: Brigadeiro e morangos
  WHEN 2 THEN 6   -- Ferrero Rocher
  WHEN 3 THEN 1   -- Ninho com Nutella: Ninho
  WHEN 4 THEN 4   -- Ninho com Morango: Ninho e morangos
  WHEN 5 THEN 2   -- Maracujá: Brigadeiro
  WHEN 7 THEN 7   -- Kids
  WHEN 8 THEN 8   -- Ninho Kids
END;

-- Quantidades de cada combinado, no mesmo formato de itens.docinhos. Seguem a tela Parâmetros.
CREATE VIEW v_docinho_quantidades AS
SELECT docinho_id, json_group_object(CAST(unidade_id AS TEXT), quantidade) AS docinhos
  FROM (SELECT c.alvo_id AS docinho_id, u.id AS unidade_id,
               iif(abs(c.quantidade * COALESCE(r.rendimento_unidades, 1) - round(c.quantidade * COALESCE(r.rendimento_unidades, 1))) < 0.000001,
                   CAST(round(c.quantidade * COALESCE(r.rendimento_unidades, 1)) AS INTEGER),
                   round(c.quantidade * COALESCE(r.rendimento_unidades, 1), 2)) AS quantidade
          FROM consumo c
          JOIN docinho_unidades u ON u.receita_id IS c.receita_id AND u.ingrediente_id IS c.ingrediente_id
          LEFT JOIN receitas r ON r.id = c.receita_id
         WHERE c.alvo = 'docinho'
         ORDER BY c.alvo_id, u.id)
 GROUP BY docinho_id;

-- As contas de ingredientes passam a usar as quantidades do ovo, quando houver.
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
JOIN consumo c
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
