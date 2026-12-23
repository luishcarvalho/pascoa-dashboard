-- 0005_precos_e_consumo_2027.sql
-- Decisões PROVISÓRIAS para 2027, a revisar pelo dono do negócio antes de abrir as encomendas.

-- Preços: R$ 5 acima de 2026 (cerca de 7%).
INSERT OR REPLACE INTO precos (temporada, tipo_ovo, faixa, preco_centavos) VALUES
  (2027, 'Colher',  'normal',  7500),
  (2027, 'Colher',  'premium', 8000),
  (2027, 'Trufado', 'normal',  8000),
  (2027, 'Trufado', 'premium', 8000);

-- Consumo: onde o dashboard antigo e a aba "Custos" divergem, vale o MAIOR, para não faltar
-- ingrediente na semana de produção. Trufado (1/4 de receita) e Nutella (60 g) já eram os maiores.
-- confirmado = 0 mantém a regra na lista de conferência.
UPDATE consumo SET quantidade = 1.0/3, confirmado = 0,
       observacao = 'Provisório: 3 ovos/receita (aba Custos); o dashboard antigo usava 4'
 WHERE alvo = 'recheio' AND alvo_id = 5 AND tipo_ovo = 'Colher' AND receita_id = 3;
UPDATE consumo SET quantidade = 3.0/20, confirmado = 0,
       observacao = 'Provisório: 3 brigadeiros (aba Custos); o dashboard antigo usava 2'
 WHERE alvo = 'docinho' AND alvo_id = 7 AND receita_id = 5;
UPDATE consumo SET quantidade = 3.0/20, confirmado = 0,
       observacao = 'Assumido: igual ao Kids, trocando brigadeiro por ninho'
 WHERE alvo = 'docinho' AND alvo_id = 8 AND receita_id = 6;
UPDATE consumo SET confirmado = 0,
       observacao = 'Provisório: 4 ovos/receita; a aba Custos usa 6'
 WHERE alvo = 'recheio' AND alvo_id = 1 AND tipo_ovo = 'Trufado' AND receita_id = 1;
