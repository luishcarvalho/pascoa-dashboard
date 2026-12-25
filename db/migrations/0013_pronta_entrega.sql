-- 0013_pronta_entrega.sql
-- Pronta entrega: ovos prontos sem dono e a fila de quem quer comprá-los, por ordem de chegada.

-- Um ovo pronto. Vem de um ovo extra, cadastrado à mão, ou de um pedido cancelado que já tinha ovo feito.
-- Está vendido quando algum item aponta para ele (itens.ovo_pronto_id).
CREATE TABLE ovos_prontos (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  temporada         INTEGER NOT NULL REFERENCES temporadas(ano),
  pedido_origem_id  INTEGER REFERENCES pedidos(id),    -- o pedido cancelado; NULL = ovo extra
  tipo_ovo          TEXT    NOT NULL CHECK (tipo_ovo IN ('Colher', 'Trufado')),
  chocolate_id      INTEGER REFERENCES chocolates(id),
  casca_id          INTEGER REFERENCES cascas(id),
  recheio_id        INTEGER REFERENCES recheios(id),
  recheio2_id       INTEGER REFERENCES recheios(id),
  docinho_id        INTEGER REFERENCES docinhos(id),
  infantil          INTEGER NOT NULL DEFAULT 0 CHECK (infantil IN (0, 1)),
  preco_centavos    INTEGER NOT NULL DEFAULT 0 CHECK (preco_centavos >= 0),
  observacao        TEXT,
  chave_envio       TEXT,                              -- a mesma nos ovos iguais cadastrados de uma vez
  ordem             INTEGER NOT NULL DEFAULT 1,        -- posição entre os da mesma chave
  criado_em         TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  criado_por        TEXT,
  alterado_em       TEXT,
  alterado_por      TEXT,
  excluido_em       TEXT                               -- retirado da lista sem venda
);
CREATE INDEX idx_ovos_prontos_temporada ON ovos_prontos (temporada);
CREATE UNIQUE INDEX ux_ovos_prontos_chave_envio ON ovos_prontos (chave_envio, ordem) WHERE chave_envio IS NOT NULL;

-- O índice único impede vender o mesmo ovo em dois pedidos, mesmo com dois celulares ao mesmo tempo.
ALTER TABLE itens ADD COLUMN ovo_pronto_id INTEGER REFERENCES ovos_prontos(id);
CREATE UNIQUE INDEX ux_itens_ovo_pronto ON itens (ovo_pronto_id) WHERE ovo_pronto_id IS NOT NULL;

-- A ordem da fila é a do id. Quem passa a vez continua no mesmo lugar.
CREATE TABLE fila (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  temporada     INTEGER NOT NULL REFERENCES temporadas(ano),
  nome          TEXT    NOT NULL,
  telefone      TEXT,                                  -- só dígitos, com DDD
  quantidade    INTEGER NOT NULL CHECK (quantidade > 0),
  observacao    TEXT,
  passou_em     TEXT,                                  -- vale até o próximo ovo entrar ou ser vendido
  saiu_em       TEXT,                                  -- desistiu
  pedido_id     INTEGER REFERENCES pedidos(id),        -- comprou
  chave_envio   TEXT    NOT NULL UNIQUE,
  versao        INTEGER NOT NULL DEFAULT 1,
  criado_em     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  criado_por    TEXT,
  alterado_em   TEXT,
  alterado_por  TEXT
);
CREATE INDEX idx_fila_temporada ON fila (temporada);
