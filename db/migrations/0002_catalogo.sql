-- 0002_catalogo.sql
-- Catálogo inicial: os mesmos números que o dashboard usou em 2026 (scripts/build_metrics.py).
-- As linhas com confirmado = 0 são combinações que o código antigo não cobria e que foram
-- preenchidas por analogia. Revise-as (e as divergências com a aba "Custos" da planilha)
-- numa migração seguinte, sem editar este arquivo.

-- ── Temporadas ───────────────────────────────────────────────────────────────
INSERT INTO temporadas (ano, data_pascoa) VALUES
  (2024, '2024-03-31'),
  (2025, '2025-04-20'),
  (2026, '2026-04-05'),
  (2027, '2027-03-28');

-- ── Ingredientes (unidades iguais às do dashboard antigo) ────────────────────
INSERT INTO ingredientes (id, nome, unidade) VALUES
  ( 1, 'Leite Condensado',             'lata'),
  ( 2, 'Creme de Leite',               'caixa'),
  ( 3, 'Chocolate em Pó',              'colher'),
  ( 4, 'Leite em Pó',                  'colher'),
  ( 5, 'Pó de Sobremesa de Maracujá',  'colher'),
  ( 6, 'Suco Concentrado de Maracujá', 'ml'),
  ( 7, 'Coco Ralado',                  'pacote'),
  ( 8, 'Nutella',                      'g'),
  ( 9, 'Margarina',                    'colher'),
  (10, 'Morango',                      'un'),
  (11, 'Ferrero Rocher',               'un'),
  (12, 'Tortuguita',                   'un'),
  (13, 'Bala Fini',                    'un'),
  (14, 'Marshmallow',                  'un'),
  (15, 'Chocolate Blend',              'g'),
  (16, 'Chocolate Branco',             'g'),
  (17, 'Chocolate Preto',              'g');

-- ── Receitas-base ────────────────────────────────────────────────────────────
INSERT INTO receitas (id, nome, categoria, rendimento_unidades) VALUES
  (1, 'Recheio de Brigadeiro', 'recheio', NULL),
  (2, 'Recheio de Ninho',      'recheio', NULL),
  (3, 'Recheio de Maracujá',   'recheio', NULL),
  (4, 'Recheio de Coco',       'recheio', NULL),
  (5, 'Docinho de Brigadeiro', 'docinho', 20),
  (6, 'Docinho de Ninho',      'docinho', 20);

INSERT INTO receita_ingredientes (receita_id, ingrediente_id, quantidade) VALUES
  (1, 1, 1), (1, 2, 2), (1, 3, 3),              -- brigadeiro: LC, creme, choc. em pó
  (2, 1, 1), (2, 2, 2), (2, 4, 3),              -- ninho: LC, creme, leite em pó
  (3, 1, 1), (3, 2, 2), (3, 5, 1), (3, 6, 60),  -- maracujá: LC, creme, pó, suco
  (4, 1, 1), (4, 2, 2), (4, 7, 1),              -- coco: LC, creme, coco ralado
  (5, 1, 1), (5, 9, 1), (5, 3, 2),              -- docinho brigadeiro (20 un)
  (6, 1, 1), (6, 9, 1), (6, 4, 2);              -- docinho ninho (20 un)

-- ── Opções do item ───────────────────────────────────────────────────────────
INSERT INTO chocolates (id, nome, ativo, ordem) VALUES
  (1, 'Blend',          1, 1),
  (2, 'Branco',         1, 2),
  (3, 'Preto',          0, 3),   -- usado em 2024
  (4, 'Branco e Preto', 0, 4);   -- 2024: uma casca de cada

INSERT INTO cascas (id, nome, ativo, ordem) VALUES
  (1, 'Lisa',     1, 1),
  (2, 'Oreo',     1, 2),
  (3, 'Crocante', 1, 3),
  (4, 'Confeti',  1, 4);

INSERT INTO recheios (id, nome, faixa, infantil, ativo, ordem) VALUES
  (1, 'Brigadeiro',        'normal',  0, 1, 1),
  (2, 'Ferrero Rocher',    'premium', 0, 1, 2),
  (3, 'Ninho com Nutella', 'premium', 0, 1, 3),
  (4, 'Ninho com Morango', 'premium', 0, 1, 4),
  (5, 'Maracujá',          'normal',  0, 1, 5),
  (6, 'Prestígio',         'normal',  0, 1, 6),
  (7, 'Kids',              'normal',  1, 1, 7),
  (8, 'Ninho Kids',        'normal',  1, 1, 8),
  (9, 'Ninho',             'premium', 0, 0, 9);   -- só aparece em 2024/2025

INSERT INTO docinhos (id, nome, ativo, ordem) VALUES
  ( 1, 'Ninho',                 1,  1),
  ( 2, 'Brigadeiro',            1,  2),
  ( 3, 'Brigadeiro e morangos', 1,  3),
  ( 4, 'Ninho e morangos',      1,  4),
  ( 5, 'Ninho e Brigadeiros',   1,  5),
  ( 6, 'Ferrero Rocher',        1,  6),
  ( 7, 'Kids',                  1,  7),
  ( 8, 'Ninho Kids',            1,  8),
  ( 9, 'Morangos',              0,  9),
  (10, 'Ninho e Confeti',       0, 10),
  (11, 'Brigadeiro e Confeti',  0, 11),
  (12, 'Brigadeiro e Coco',     0, 12);

-- ── Consumo por ovo ──────────────────────────────────────────────────────────
-- Recheio: fração da receita-base por ovo (Colher = 1/3, Trufado = 1/4, Maracujá = 1/4).
INSERT INTO consumo (alvo, alvo_id, tipo_ovo, receita_id, ingrediente_id, quantidade, confirmado, observacao) VALUES
  ('recheio', 1, 'Colher',  1, NULL, 1.0/3, 1, NULL),
  ('recheio', 1, 'Trufado', 1, NULL, 1.0/4, 1, NULL),
  ('recheio', 2, 'Colher',  1, NULL, 1.0/3, 1, NULL),
  ('recheio', 2, 'Trufado', 1, NULL, 1.0/4, 1, NULL),
  ('recheio', 2, NULL,   NULL,    8,    60, 1, 'Nutella por ovo'),
  ('recheio', 3, 'Colher',  2, NULL, 1.0/3, 1, NULL),
  ('recheio', 3, 'Trufado', 2, NULL, 1.0/4, 1, NULL),
  ('recheio', 3, NULL,   NULL,    8,    60, 1, 'Nutella por ovo'),
  ('recheio', 4, 'Colher',  2, NULL, 1.0/3, 1, NULL),
  ('recheio', 4, 'Trufado', 2, NULL, 1.0/4, 0, 'Assumido: o código antigo não tinha Ninho com Morango trufado'),
  ('recheio', 5, 'Colher',  3, NULL, 1.0/4, 1, 'build_metrics usa 4 ovos/receita; build_prediction e aba Custos usam 3'),
  ('recheio', 5, 'Trufado', 3, NULL, 1.0/4, 1, NULL),
  ('recheio', 6, 'Colher',  4, NULL, 1.0/3, 0, 'Assumido: o código antigo não tinha Prestígio de colher'),
  ('recheio', 6, 'Trufado', 4, NULL, 1.0/4, 1, NULL),
  ('recheio', 7, 'Colher',  1, NULL, 1.0/3, 1, NULL),
  ('recheio', 7, 'Trufado', 1, NULL, 1.0/4, 0, 'Assumido: o código antigo não tinha Kids trufado'),
  ('recheio', 8, 'Colher',  2, NULL, 1.0/3, 1, NULL),
  ('recheio', 8, 'Trufado', 2, NULL, 1.0/4, 0, 'Assumido: o código antigo não tinha Ninho Kids trufado'),
  ('recheio', 9, 'Colher',  2, NULL, 1.0/3, 0, 'Assumido: recheio legado'),
  ('recheio', 9, 'Trufado', 2, NULL, 1.0/4, 0, 'Assumido: recheio legado');

-- Docinho: fração da receita de docinho (20 un) + ingredientes extras, por ovo.
INSERT INTO consumo (alvo, alvo_id, tipo_ovo, receita_id, ingrediente_id, quantidade, confirmado, observacao) VALUES
  ('docinho',  1, NULL,    6, NULL, 7.0/20, 1, '7 docinhos de ninho'),
  ('docinho',  2, NULL,    5, NULL, 7.0/20, 1, '7 brigadeiros'),
  ('docinho',  3, NULL,    5, NULL, 6.0/20, 1, '6 brigadeiros'),
  ('docinho',  3, NULL, NULL,   10,      3, 1, NULL),
  ('docinho',  4, NULL,    6, NULL, 4.0/20, 1, '4 docinhos de ninho'),
  ('docinho',  4, NULL, NULL,   10,      2, 1, NULL),
  ('docinho',  5, NULL,    5, NULL, 3.0/20, 1, '3 brigadeiros'),
  ('docinho',  5, NULL,    6, NULL, 4.0/20, 1, '4 docinhos de ninho'),
  ('docinho',  6, NULL,    5, NULL, 4.0/20, 1, '4 brigadeiros'),
  ('docinho',  6, NULL, NULL,   11,      2, 1, NULL),
  ('docinho',  7, NULL,    5, NULL, 2.0/20, 1, '2 brigadeiros (aba Custos: 3)'),
  ('docinho',  7, NULL, NULL,   12,      1, 1, NULL),
  ('docinho',  7, NULL, NULL,   13,      2, 1, NULL),
  ('docinho',  7, NULL, NULL,   14,      2, 1, NULL),
  ('docinho',  8, NULL,    6, NULL, 2.0/20, 0, 'Assumido: igual ao Kids, trocando brigadeiro por ninho'),
  ('docinho',  8, NULL, NULL,   12,      1, 0, 'Assumido'),
  ('docinho',  8, NULL, NULL,   13,      2, 0, 'Assumido'),
  ('docinho',  8, NULL, NULL,   14,      2, 0, 'Assumido'),
  ('docinho',  9, NULL, NULL,   10,      5, 1, NULL),
  ('docinho', 10, NULL,    6, NULL, 5.0/20, 1, NULL),
  ('docinho', 11, NULL,    5, NULL, 5.0/20, 1, NULL),
  ('docinho', 12, NULL,    5, NULL, 7.0/20, 0, 'Assumido (build_prediction usava 7 brigadeiros)');

-- Chocolate da casca, em gramas por ovo (Colher 175 g, Trufado 400 g).
INSERT INTO consumo (alvo, alvo_id, tipo_ovo, receita_id, ingrediente_id, quantidade, confirmado, observacao) VALUES
  ('chocolate', 1, 'Colher',  NULL, 15, 175, 1, NULL),
  ('chocolate', 1, 'Trufado', NULL, 15, 400, 1, NULL),
  ('chocolate', 2, 'Colher',  NULL, 16, 175, 1, NULL),
  ('chocolate', 2, 'Trufado', NULL, 16, 400, 1, NULL),
  ('chocolate', 3, 'Colher',  NULL, 17, 175, 1, NULL),
  ('chocolate', 3, 'Trufado', NULL, 17, 400, 1, NULL),
  ('chocolate', 4, 'Colher',  NULL, 16, 87.5, 1, 'metade branco'),
  ('chocolate', 4, 'Colher',  NULL, 17, 87.5, 1, 'metade preto'),
  ('chocolate', 4, 'Trufado', NULL, 16, 200, 1, 'metade branco'),
  ('chocolate', 4, 'Trufado', NULL, 17, 200, 1, 'metade preto');

-- ── Preços de 2026 (observados na planilha) ──────────────────────────────────
-- Preços de 2027 ainda não definidos.
INSERT INTO precos (temporada, tipo_ovo, faixa, preco_centavos) VALUES
  (2026, 'Colher',  'normal',  7000),
  (2026, 'Colher',  'premium', 7500),
  (2026, 'Trufado', 'normal',  7500),
  (2026, 'Trufado', 'premium', 7500);
