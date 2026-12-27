-- seed_ficticio.sql — dados INVENTADOS para mostrar o site. Só no banco pascoa-ficticio, uma vez, depois das migrações.
-- Trava: se o banco já tiver pedidos, a linha abaixo falha (nome vazio) e nada é gravado.
INSERT INTO clientes (nome) SELECT NULL WHERE EXISTS (SELECT 1 FROM pedidos) OR EXISTS (SELECT 1 FROM clientes);

INSERT INTO clientes (id, nome, telefone, endereco, cidade, lat, lon)
SELECT value ->> 0, value ->> 1, '379000001' || printf('%02d', value ->> 0), 'Rua ' || (value ->> 2) || ', ' || ((value ->> 0) * 10),
       iif((value ->> 0) % 6 = 0, 'Divinópolis', 'Dores'),
       -- espalhados em volta do centro; os de Divinópolis e alguns outros ficam sem local marcado
       iif((value ->> 0) % 6 = 0 OR (value ->> 0) % 9 = 4, NULL, -19.463 + ((value ->> 0) * 7 % 19 - 9) * 0.0008),
       iif((value ->> 0) % 6 = 0 OR (value ->> 0) % 9 = 4, NULL, -45.602 + ((value ->> 0) * 11 % 17 - 8) * 0.0009)
  FROM json_each('[[1,"Ana Modelo","do Chocolate"],[2,"Bruno Exemplo","das Amostras"],[3,"Carla Fictícia","do Coelho"],[4,"Davi Inventado","da Cenoura"],
    [5,"Elisa Teste","do Bombom"],[6,"Fábio Amostra","do Cacau"],[7,"Gabi Exemplo","da Trufa"],[8,"Hugo Modelo","do Chocolate"],
    [9,"Iara Fictícia","das Amostras"],[10,"João Inventado","do Coelho"],[11,"Karina Teste","da Cenoura"],[12,"Léo Amostra","do Bombom"],
    [13,"Marina Exemplo","do Cacau"],[14,"Nuno Modelo","da Trufa"],[15,"Olívia Fictícia","do Chocolate"],[16,"Paulo Inventado","das Amostras"],
    [17,"Queila Teste","do Coelho"],[18,"Rafa Amostra","da Cenoura"],[19,"Sofia Exemplo","do Bombom"],[20,"Tiago Modelo","do Cacau"],
    [21,"Úrsula Fictícia","da Trufa"],[22,"Vítor Inventado","do Chocolate"],[23,"Wanda Teste","das Amostras"],[24,"Yago Amostra","do Coelho"]]');

-- Pedidos: 1000+ em 2024, 2000+ em 2025, 3000+ em 2026 (tudo entregue) e 4000+ em 2027.
WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 90),
anos (ano, base, total, primeiro_dia) AS (VALUES (2024, 1000, 40, '2024-03-27'), (2025, 2000, 52, '2025-04-16'), (2026, 3000, 64, '2026-04-01'), (2027, 4000, 90, '2027-03-24'))
INSERT INTO pedidos (id, temporada, cliente_id, data_pedido, dia_entrega, turno, modalidade, endereco_entrega, cidade, lat, lon, taxa_entrega_centavos, observacao)
SELECT a.base + n.i, a.ano, c.id, iif(a.ano = 2027, date('2026-12-01', '+' || (n.i / 4) || ' days'), NULL),
       iif(a.ano = 2027 AND n.i % 14 = 0, NULL, date(a.primeiro_dia, '+' || (n.i * 5 % 17 % 6) || ' days')),
       iif(n.i % 11 = 0, NULL, json_extract('["Manhã","Tarde","Noite"]', '$[' || (n.i % 3) || ']')),
       iif(n.i % 4 = 0, 'retirada', 'entrega'), iif(n.i % 4 = 0, NULL, c.endereco), c.cidade,
       iif(n.i % 4 = 0, NULL, c.lat), iif(n.i % 4 = 0, NULL, c.lon), iif(n.i % 4 = 0, 0, 500),
       CASE n.i % 5 WHEN 1 THEN 'Tocar a campainha e esperar' WHEN 3 THEN 'É presente: não falar do valor' WHEN 4 THEN 'Ligar quando estiver chegando' END
  FROM anos a JOIN n ON n.i <= a.total JOIN clientes c ON c.id = (n.i * 7 + a.base / 1000) % 24 + 1;

-- De um a três ovos por pedido, com o preço da tabela do ano (2024 e 2025 não têm tabela).
WITH ovos AS (
  SELECT p.id AS pedido, p.id * 3 + v.value AS k, p.id % 1000 AS i, p.temporada, p.dia_entrega, v.value AS ordem
    FROM pedidos p JOIN json_each('[0,1,2]') v ON v.value <= CASE WHEN p.id % 5 = 0 THEN 2 WHEN p.id % 2 = 0 THEN 1 ELSE 0 END),
escolhas AS (
  SELECT *, iif(k % 4 = 1, 'Trufado', 'Colher') AS tipo, json_extract('[3,1,2,3,5,4,1,6,7,3,2,8,4]', '$[' || (k % 13) || ']') AS recheio FROM ovos)
INSERT INTO itens (pedido_id, tipo_ovo, chocolate_id, casca_id, recheio_id, recheio2_id, docinho_id, docinhos, infantil, preco_centavos, status, observacao)
SELECT e.pedido, e.tipo, iif(k % 5 = 0, 2, 1), (k * 3 + k / 4) % 4 + 1, r.id, iif(k % 10 = 0 AND r.id <> 1, 1, NULL),
       -- Até 2026, o combinado do recheio. Em 2027, as quantidades dele, com um Ferrero a mais de vez em quando. Prestígio não tem padrão.
       iif(e.tipo = 'Trufado' OR e.temporada = 2027, NULL, COALESCE(r.docinho_id, 2)),
       CASE WHEN e.temporada < 2027 THEN NULL WHEN e.tipo = 'Trufado' THEN '{}'
            WHEN k % 12 = 7 THEN json_set(COALESCE(q.docinhos, '{"1":7}'), '$."4"', 1) ELSE COALESCE(q.docinhos, '{"1":7}') END,
       iif(r.infantil = 1 OR k % 17 = 3, 1, 0),
       COALESCE(t.preco_centavos, iif(e.temporada = 2024, 6000, 6500)),
       CASE WHEN e.temporada < 2027 THEN 'entregue' WHEN e.dia_entrega = '2027-03-24' THEN json_extract('["entregue","feito","feito"]', '$[' || (i % 3) || ']')
            WHEN e.dia_entrega = '2027-03-25' AND k % 2 = 0 THEN 'feito' ELSE 'a_fazer' END,
       CASE WHEN e.temporada = 2027 AND k % 9 = 2 THEN 'Escrever o nome na caixa' END
  FROM escolhas e JOIN recheios r ON r.id = e.recheio LEFT JOIN v_docinho_quantidades q ON q.docinho_id = r.docinho_id
  LEFT JOIN precos t ON t.temporada = e.temporada AND t.tipo_ovo = e.tipo AND t.faixa = r.faixa;

-- Anos anteriores pagos. Em 2027: tudo pago, só o sinal, sinal mais o resto, ou nada ainda.
INSERT INTO pagamentos (pedido_id, valor_centavos, data, metodo)
SELECT s.pedido_id, iif(s.temporada < 2027 OR p.id % 4 = 0, s.total_centavos, s.total_centavos / 2), p.data_pedido, iif(p.id % 5 = 2, 'Dinheiro', 'Pix')
  FROM v_pedidos_saldo s JOIN pedidos p ON p.id = s.pedido_id WHERE s.temporada < 2027 OR p.id % 4 <> 3;
INSERT INTO pagamentos (pedido_id, valor_centavos, data, metodo)
SELECT s.pedido_id, s.faltante_centavos, date(p.data_pedido, '+2 days'), iif(p.id % 8 = 2, 'Dinheiro', 'Cartão')
  FROM v_pedidos_saldo s JOIN pedidos p ON p.id = s.pedido_id WHERE s.temporada = 2027 AND p.id % 4 = 2;

INSERT INTO gastos (temporada, data, categoria, produto, loja, quantidade, valor_unitario_centavos, valor_total_centavos, metodo)
SELECT value ->> 0, value ->> 1, value ->> 2, value ->> 3, value ->> 4, value ->> 5, value ->> 6, (value ->> 5) * (value ->> 6), value ->> 7
  FROM json_each('[[2027,"2026-12-02","Matéria Prima","Leite condensado","Mercado Exemplo",48,650,"Cartão"],[2027,"2026-12-02","Matéria Prima","Chocolate blend 1 kg","Loja Modelo",10,4800,"Cartão"],
    [2027,"2026-12-05","Matéria Prima","Creme de leite","Mercado Exemplo",60,320,"Pix"],[2027,"2026-12-08","Embalagem","Caixas de ovo","Embalagens Teste",70,280,"Pix"],
    [2027,"2026-12-10","Utensílios","Formas","Loja Modelo",4,1900,"Dinheiro"],[2027,"2026-12-12","Custo Operacional","Gás","Depósito Fictício",1,11500,"Pix"],
    [2027,"2026-12-15","Marketing","Cartões","Gráfica Inventada",200,35,"Pix"],[2026,"2026-03-05","Matéria Prima","Compra do mês","Mercado Exemplo",1,142000,"Cartão"],
    [2026,"2026-03-10","Embalagem","Caixas de ovo","Embalagens Teste",110,260,"Pix"],[2026,"2026-03-20","Matéria Prima","Morangos","Feira Modelo",20,1200,"Dinheiro"]]');

INSERT INTO ovos_prontos (temporada, tipo_ovo, chocolate_id, casca_id, recheio_id, docinhos, preco_centavos) VALUES
  (2027, 'Colher', 1, 1, 3, '{"2":7}', 8000), (2027, 'Colher', 1, 3, 1, '{"1":6,"3":3}', 7500), (2027, 'Trufado', 2, 2, 5, '{}', 8000);
INSERT INTO fila (temporada, nome, telefone, quantidade, observacao, chave_envio) VALUES
  (2027, 'Zeca Exemplo', '37900000191', 2, 'Quer um de Ninho com Nutella', '00000000-0000-4000-8000-000000000001'),
  (2027, 'Bela Teste', '37900000192', 1, NULL, '00000000-0000-4000-8000-000000000002'),
  (2027, 'Caio Modelo', NULL, 1, 'Qualquer sabor', '00000000-0000-4000-8000-000000000003');
