-- 0001_esquema.sql
-- Esquema do banco D1 do Páscoa Dashboard.
--
-- Convenções:
--   * dinheiro em centavos (INTEGER) para evitar erro de arredondamento;
--   * datas em texto ISO: 'YYYY-MM-DD' (dia) e 'YYYY-MM-DDTHH:MM:SS.sssZ' (momento, UTC);
--   * criado_por / alterado_por = e-mail vindo do Cloudflare Access;
--   * `versao` é incrementada a cada UPDATE, para detectar edição simultânea (HTTP 409);
--   * `excluido_em` marca exclusão lógica: nada some de verdade sem querer.

-- ════════════════════════════════════════════════════════════════════════════
-- TEMPORADAS
-- ════════════════════════════════════════════════════════════════════════════

CREATE TABLE temporadas (
  ano          INTEGER PRIMARY KEY,
  data_pascoa  TEXT    NOT NULL,                 -- domingo de Páscoa
  observacao   TEXT
);

-- ════════════════════════════════════════════════════════════════════════════
-- CATÁLOGO (fonte única das regras de negócio)
-- ════════════════════════════════════════════════════════════════════════════

CREATE TABLE ingredientes (
  id       INTEGER PRIMARY KEY,
  nome     TEXT    NOT NULL UNIQUE,
  unidade  TEXT    NOT NULL,                     -- lata, caixa, colher, g, ml, un, pacote
  ativo    INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1))
);

-- Receitas-base produzidas em lote (recheio ou docinho).
CREATE TABLE receitas (
  id                   INTEGER PRIMARY KEY,
  nome                 TEXT    NOT NULL UNIQUE,
  categoria            TEXT    NOT NULL CHECK (categoria IN ('recheio', 'docinho')),
  rendimento_unidades  INTEGER,                  -- docinho: unidades por receita
  observacao           TEXT
);

CREATE TABLE receita_ingredientes (
  receita_id      INTEGER NOT NULL REFERENCES receitas(id),
  ingrediente_id  INTEGER NOT NULL REFERENCES ingredientes(id),
  quantidade      REAL    NOT NULL CHECK (quantidade > 0),   -- na unidade do ingrediente
  PRIMARY KEY (receita_id, ingrediente_id)
);

CREATE TABLE chocolates (
  id     INTEGER PRIMARY KEY,
  nome   TEXT    NOT NULL UNIQUE,
  ativo  INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
  ordem  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE cascas (
  id     INTEGER PRIMARY KEY,
  nome   TEXT    NOT NULL UNIQUE,
  ativo  INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
  ordem  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE recheios (
  id        INTEGER PRIMARY KEY,
  nome      TEXT    NOT NULL UNIQUE,
  faixa     TEXT    NOT NULL DEFAULT 'normal' CHECK (faixa IN ('normal', 'premium')),
  infantil  INTEGER NOT NULL DEFAULT 0 CHECK (infantil IN (0, 1)),
  ativo     INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
  ordem     INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE docinhos (
  id     INTEGER PRIMARY KEY,
  nome   TEXT    NOT NULL UNIQUE,
  ativo  INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
  ordem  INTEGER NOT NULL DEFAULT 0
);

-- Quanto UM ovo consome de cada componente.
--   alvo      : qual escolha do item gera o consumo (recheio, docinho, chocolate ou casca)
--   alvo_id   : id na tabela do alvo (recheios.id, docinhos.id, ...)
--   tipo_ovo  : NULL = vale para Colher e Trufado
--   receita_id     → quantidade = fração da receita por ovo (ex.: 1/3)
--   ingrediente_id → quantidade = na unidade do ingrediente (ex.: 60 g de Nutella)
--   confirmado = 0 → valor assumido na migração, precisa de confirmação
CREATE TABLE consumo (
  id              INTEGER PRIMARY KEY,
  alvo            TEXT    NOT NULL CHECK (alvo IN ('recheio', 'docinho', 'chocolate', 'casca')),
  alvo_id         INTEGER NOT NULL,
  tipo_ovo        TEXT    CHECK (tipo_ovo IN ('Colher', 'Trufado')),
  receita_id      INTEGER REFERENCES receitas(id),
  ingrediente_id  INTEGER REFERENCES ingredientes(id),
  quantidade      REAL    NOT NULL CHECK (quantidade > 0),
  confirmado      INTEGER NOT NULL DEFAULT 1 CHECK (confirmado IN (0, 1)),
  observacao      TEXT,
  CHECK ((receita_id IS NULL) <> (ingrediente_id IS NULL))
);
CREATE INDEX idx_consumo_alvo ON consumo (alvo, alvo_id);

-- Preço sugerido no cadastro. O item guarda o preço efetivamente cobrado.
CREATE TABLE precos (
  temporada       INTEGER NOT NULL REFERENCES temporadas(ano),
  tipo_ovo        TEXT    NOT NULL CHECK (tipo_ovo IN ('Colher', 'Trufado')),
  faixa           TEXT    NOT NULL CHECK (faixa IN ('normal', 'premium')),
  preco_centavos  INTEGER NOT NULL CHECK (preco_centavos >= 0),
  PRIMARY KEY (temporada, tipo_ovo, faixa)
);

-- ════════════════════════════════════════════════════════════════════════════
-- OPERACIONAL
-- ════════════════════════════════════════════════════════════════════════════

CREATE TABLE clientes (
  id            INTEGER PRIMARY KEY,
  nome          TEXT    NOT NULL,
  telefone      TEXT,                            -- só dígitos, com DDD (ex.: 37999998888)
  endereco      TEXT,                            -- endereço padrão de entrega
  cidade        TEXT,
  lat           REAL,
  lon           REAL,
  observacao    TEXT,
  origem        TEXT    NOT NULL DEFAULT 'cadastro',   -- 'cadastro' | 'importacao-AAAA'
  versao        INTEGER NOT NULL DEFAULT 1,
  criado_em     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  criado_por    TEXT,
  alterado_em   TEXT,
  alterado_por  TEXT,
  excluido_em   TEXT
);
CREATE INDEX idx_clientes_nome ON clientes (nome COLLATE NOCASE);
CREATE UNIQUE INDEX ux_clientes_telefone ON clientes (telefone)
  WHERE telefone IS NOT NULL AND excluido_em IS NULL;

CREATE TABLE pedidos (
  id                     INTEGER PRIMARY KEY,
  temporada              INTEGER NOT NULL REFERENCES temporadas(ano),
  cliente_id             INTEGER REFERENCES clientes(id),   -- NULL no histórico anônimo (2024/2025)
  data_pedido            TEXT,                               -- NULL nos dados importados
  dia_entrega            TEXT,
  turno                  TEXT    CHECK (turno IN ('Manhã', 'Tarde', 'Noite')),
  modalidade             TEXT    NOT NULL DEFAULT 'retirada' CHECK (modalidade IN ('entrega', 'retirada')),
  endereco_entrega       TEXT,
  cidade                 TEXT,
  lat                    REAL,
  lon                    REAL,
  taxa_entrega_centavos  INTEGER NOT NULL DEFAULT 0 CHECK (taxa_entrega_centavos >= 0),
  observacao             TEXT,
  origem                 TEXT    NOT NULL DEFAULT 'cadastro',
  versao                 INTEGER NOT NULL DEFAULT 1,
  criado_em              TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  criado_por             TEXT,
  alterado_em            TEXT,
  alterado_por           TEXT,
  excluido_em            TEXT
);
CREATE INDEX idx_pedidos_temporada_dia ON pedidos (temporada, dia_entrega, turno);
CREATE INDEX idx_pedidos_cliente ON pedidos (cliente_id);

-- Um ovo.
CREATE TABLE itens (
  id              INTEGER PRIMARY KEY,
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
CREATE INDEX idx_itens_pedido ON itens (pedido_id);

CREATE TABLE pagamentos (
  id              INTEGER PRIMARY KEY,
  pedido_id       INTEGER NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
  valor_centavos  INTEGER NOT NULL CHECK (valor_centavos > 0),
  data            TEXT,
  metodo          TEXT    CHECK (metodo IN ('Pix', 'Dinheiro', 'Cartão')),
  observacao      TEXT,
  criado_em       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  criado_por      TEXT,
  excluido_em     TEXT
);
CREATE INDEX idx_pagamentos_pedido ON pagamentos (pedido_id);

CREATE TABLE gastos (
  id                       INTEGER PRIMARY KEY,
  temporada                INTEGER NOT NULL REFERENCES temporadas(ano),
  data                     TEXT,
  categoria                TEXT    CHECK (categoria IN ('Matéria Prima', 'Embalagem', 'Utensílios',
                                                        'Custo Operacional', 'Marketing', 'Outros')),
  produto                  TEXT,
  volume                   TEXT,
  loja                     TEXT,
  quantidade               REAL,
  valor_unitario_centavos  INTEGER,
  valor_total_centavos     INTEGER NOT NULL CHECK (valor_total_centavos >= 0),
  metodo                   TEXT    CHECK (metodo IN ('Pix', 'Dinheiro', 'Cartão')),
  parcelas                 INTEGER,
  banco                    TEXT,
  desconto                 TEXT,
  observacao               TEXT,
  origem                   TEXT    NOT NULL DEFAULT 'cadastro',
  versao                   INTEGER NOT NULL DEFAULT 1,
  criado_em                TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  criado_por               TEXT,
  alterado_em              TEXT,
  alterado_por             TEXT,
  excluido_em              TEXT
);
CREATE INDEX idx_gastos_temporada ON gastos (temporada);

-- Resultado do modelo de predição (gravado pelo GitHub Action).
CREATE TABLE predicoes (
  id             INTEGER PRIMARY KEY,
  temporada      INTEGER NOT NULL REFERENCES temporadas(ano),
  calculado_em   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  versao_modelo  TEXT    NOT NULL,
  payload        TEXT    NOT NULL                 -- JSON
);

-- ════════════════════════════════════════════════════════════════════════════
-- VIEWS
-- ════════════════════════════════════════════════════════════════════════════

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
