-- seed_dev.sql — dados FICTÍCIOS para desenvolvimento e testes. Nunca carregar no banco remoto.
-- Uso: npm run banco (grava em .wrangler/dev, separado do banco local com dados reais).

DELETE FROM pagamentos; DELETE FROM itens; DELETE FROM pedidos;
DELETE FROM clientes;   DELETE FROM gastos; DELETE FROM precos WHERE temporada = 2027;

-- Preços só para teste: os de 2027 ainda não foram definidos.
INSERT INTO precos (temporada, tipo_ovo, faixa, preco_centavos) VALUES
  (2027, 'Colher', 'normal', 7000), (2027, 'Colher', 'premium', 7500),
  (2027, 'Trufado', 'normal', 7500), (2027, 'Trufado', 'premium', 7500);

INSERT INTO clientes (id, nome, telefone, endereco, cidade) VALUES
  (1, 'Ana Exemplo',            '37900000001', 'Rua Fictícia 10',  'Cidade Teste'),
  (2, 'José Teste',             '37900000002', 'Avenida Modelo 20', 'Cidade Teste'),
  (3, 'Márcia Amostra',         NULL,          NULL,               'Outra Cidade'),
  (4, 'Cliente <b>HTML</b> & Cia', '37900000004', 'Rua "Aspas" 40', 'Cidade Teste');

INSERT INTO pedidos (id, temporada, cliente_id, data_pedido, dia_entrega, turno, modalidade, endereco_entrega, cidade, taxa_entrega_centavos, observacao) VALUES
  (1, 2027, 1, '2027-02-15', '2027-03-26', 'Tarde', 'entrega',  'Rua Fictícia 10',   'Cidade Teste', 500, NULL),
  (2, 2027, 2, '2027-02-16', '2027-03-26', 'Manhã', 'retirada', NULL,                'Cidade Teste', 0,   'Retira às 10h'),
  (3, 2027, 3, '2027-02-20', '2027-03-27', 'Noite', 'retirada', NULL,                'Outra Cidade', 0,   NULL),
  (4, 2027, 4, '2027-02-21', '2027-03-28', 'Manhã', 'entrega',  'Rua "Aspas" 40',    'Cidade Teste', 0,   '<i>obs</i>'),
  (5, 2026, 1, NULL,         '2026-04-03', 'Tarde', 'entrega',  'Rua Fictícia 10',   'Cidade Teste', 0,   NULL),
  (7, 2027, 3, '2027-02-22', NULL,         NULL,    'entrega',  NULL,                'Outra Cidade', 0,   'Vai informar dia e endereço'),
  (6, 2025, NULL, NULL,      '2025-04-19', NULL,    'retirada', NULL,                NULL,           0,   NULL);

INSERT INTO itens (id, pedido_id, tipo_ovo, chocolate_id, casca_id, recheio_id, recheio2_id, docinho_id, infantil, preco_centavos, status) VALUES
  (1, 1, 'Colher',  1, NULL, 3, NULL, 2,    0, 7500, 'a_fazer'),
  (2, 1, 'Trufado', 2, NULL, 1, NULL, NULL, 0, 7500, 'feito'),
  (3, 2, 'Colher',  1, NULL, 7, NULL, 7,    1, 7000, 'a_fazer'),
  (4, 3, 'Colher',  1, 2,    1, 5,    5,    0, 7000, 'a_fazer'),
  (5, 4, 'Colher',  2, NULL, 2, NULL, 6,    0, 7500, 'entregue'),
  (6, 5, 'Colher',  1, NULL, 3, NULL, 1,    0, 7500, 'entregue'),
  (8, 7, 'Trufado', 1, NULL, 5, NULL, NULL, 0, 7500, 'a_fazer'),
  (7, 6, 'Colher',  1, 1,    9, NULL, 1,    0, 7000, 'entregue');

INSERT INTO pagamentos (id, pedido_id, valor_centavos, data, metodo) VALUES
  (1, 1, 5000, '2027-02-15', 'Pix'),
  (2, 2, 7000, '2027-02-16', 'Dinheiro'),
  (3, 5, 7500, '2026-04-03', 'Pix');

INSERT INTO gastos (id, temporada, data, categoria, produto, loja, quantidade, valor_unitario_centavos, valor_total_centavos, metodo) VALUES
  (1, 2027, '2027-02-10', 'Matéria Prima', 'Leite condensado', 'Mercado Exemplo', 24, 600, 14400, 'Cartão'),
  (2, 2027, '2027-02-12', 'Embalagem',     'Caixas',           'Loja Exemplo',    50, 300, 15000, 'Pix'),
  (3, 2027, NULL,         'Outros',        'Sem data',         NULL,            NULL, NULL, 1000, NULL);
