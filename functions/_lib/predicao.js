// Tudo o que o cálculo da predição (site/predicao_calculo.js) precisa, numa linha com um JSON.
// Só contagens por ano: nada de nome, telefone, endereço, observação, data ou id de pedido.
export const SQL_ENTRADA = `
WITH
tipos (tipo_ovo) AS (VALUES ('Colher'), ('Trufado')),
alvo_temporada AS (SELECT MAX(ano) AS ano FROM temporadas),
ovos AS (
  SELECT p.temporada, i.id, i.tipo_ovo, i.chocolate_id, i.casca_id, i.recheio_id, i.recheio2_id, i.docinho_id
    FROM itens i JOIN pedidos p ON p.id = i.pedido_id
   WHERE p.excluido_em IS NULL),
-- Uma linha por escolha do ovo. id2 só existe no meio a meio, em ordem fixa: A+B é igual a B+A.
-- Recheio, chocolate e casca vazios são "não informado" e ficam fora; docinho vazio é "sem docinho".
escolhas AS (
  SELECT temporada, tipo_ovo, 'recheio' AS alvo,
         MIN(recheio_id, COALESCE(recheio2_id, recheio_id)) AS id1,
         CASE WHEN recheio2_id IS NOT NULL THEN MAX(recheio_id, recheio2_id) END AS id2
    FROM ovos WHERE recheio_id IS NOT NULL
  UNION ALL SELECT temporada, tipo_ovo, 'chocolate', chocolate_id, NULL FROM ovos WHERE chocolate_id IS NOT NULL
  UNION ALL SELECT temporada, tipo_ovo, 'casca', casca_id, NULL FROM ovos WHERE casca_id IS NOT NULL
  UNION ALL SELECT temporada, tipo_ovo, 'docinho', docinho_id, NULL FROM ovos),
opcoes AS (
  SELECT 'recheio' AS alvo, id, ativo FROM recheios
  UNION ALL SELECT 'chocolate', id, ativo FROM chocolates
  UNION ALL SELECT 'casca', id, ativo FROM cascas
  UNION ALL SELECT 'docinho', id, ativo FROM docinhos),
-- Quanto cada opção gasta num ovo inteiro, por tipo. Mesma conta das views, sem depender de um item.
regras AS (
  SELECT c.alvo, c.alvo_id, t.tipo_ovo, c.receita_id, c.ingrediente_id, c.quantidade
    FROM consumo c JOIN tipos t ON c.tipo_ovo IS NULL OR c.tipo_ovo = t.tipo_ovo),
consumo_opcao AS (
  SELECT alvo, alvo_id, tipo_ovo, 'receita' AS item, receita_id AS id, quantidade
    FROM regras WHERE receita_id IS NOT NULL
  UNION ALL
  SELECT alvo, alvo_id, tipo_ovo, 'ingrediente', ingrediente_id, quantidade
    FROM regras WHERE ingrediente_id IS NOT NULL
  UNION ALL
  SELECT r.alvo, r.alvo_id, r.tipo_ovo, 'ingrediente', ri.ingrediente_id, r.quantidade * ri.quantidade
    FROM regras r JOIN receita_ingredientes ri ON ri.receita_id = r.receita_id),
-- Consumo exato dos ovos de cada ano, pelas views.
usado AS (
  SELECT o.temporada, 'receita' AS item, v.receita_id AS id, SUM(v.quantidade) AS quantidade
    FROM ovos o JOIN v_item_componentes v ON v.item_id = o.id
   WHERE v.receita_id IS NOT NULL GROUP BY o.temporada, v.receita_id
  UNION ALL
  SELECT o.temporada, 'ingrediente', v.ingrediente_id, SUM(v.quantidade)
    FROM ovos o JOIN v_item_ingredientes v ON v.item_id = o.id GROUP BY o.temporada, v.ingrediente_id)
SELECT json_object(
  'temporada', (SELECT ano FROM alvo_temporada),
  'ovos', (SELECT json_group_array(json_object('temporada', temporada, 'tipo_ovo', tipo_ovo, 'quantidade', n))
             FROM (SELECT temporada, tipo_ovo, COUNT(*) AS n FROM ovos GROUP BY 1, 2 ORDER BY 1, 2)),
  'escolhas', (SELECT json_group_array(json_object('temporada', temporada, 'tipo_ovo', tipo_ovo, 'alvo', alvo,
                                                   'id1', id1, 'id2', id2, 'quantidade', n))
                 FROM (SELECT temporada, tipo_ovo, alvo, id1, id2, COUNT(*) AS n
                         FROM escolhas GROUP BY 1, 2, 3, 4, 5 ORDER BY 1, 2, 3, 4, 5)),
  'opcoes', (SELECT json_group_array(json_object('alvo', alvo, 'id', id, 'ativo', ativo))
               FROM (SELECT * FROM opcoes ORDER BY alvo, id)),
  'consumo', (SELECT json_group_array(json_object('alvo', alvo, 'alvo_id', alvo_id, 'tipo_ovo', tipo_ovo,
                                                  'item', item, 'id', id, 'quantidade', quantidade))
                FROM (SELECT * FROM consumo_opcao ORDER BY alvo, alvo_id, tipo_ovo, item, id)),
  'usado', (SELECT json_group_array(json_object('temporada', temporada, 'item', item, 'id', id, 'quantidade', quantidade))
              FROM (SELECT * FROM usado ORDER BY temporada, item, id)),
  'ingredientes', (SELECT json_group_array(json_object('id', id, 'nome', nome, 'unidade', unidade))
                     FROM (SELECT * FROM ingredientes ORDER BY id)),
  'receitas', (SELECT json_group_array(json_object('id', id, 'nome', nome, 'categoria', categoria))
                 FROM (SELECT * FROM receitas ORDER BY id))
) AS entrada`;

export async function lerEntrada(db) {
  return JSON.parse(await db.prepare(SQL_ENTRADA).first("entrada"));
}
