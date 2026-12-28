// Contas de produção: quantos ovos, do que são feitos e o que é preciso comprar.
// Receita e consumo saem das views v_item_componentes e v_item_ingredientes.
import { lerTemporada } from "./http.js";
import { data, lerCampos, opcao } from "./validacao.js";

const STATUS = ["a_fazer", "feito", "entregue"];

const REGRAS_FILTRO = {
  dia: valor => (valor === "sem" ? valor : data(valor)),
  status: opcao(STATUS, "Opção inválida."),
};

const porTexto = (a, b) => (a === null) - (b === null) || String(a).localeCompare(String(b), "pt-BR");

/** Ordem do contrato: maior valor primeiro e, no empate, pelos textos dados; null por último. */
export const maiorPrimeiro = (valor, ...textos) => (a, b) => {
  const diferenca = b[valor] - a[valor];
  // Somas de frações iguais podem diferir na última casa.
  if (Math.abs(diferenca) > 1e-9) return diferenca;
  for (const t of textos) {
    const ordem = porTexto(a[t], b[t]);
    if (ordem) return ordem;
  }
  return 0;
};

export async function calcularMetricas(db, parametros) {
  const { ano } = await lerTemporada(db, parametros.get("temporada"));
  const { dia, status } = lerCampos(
    { dia: parametros.get("dia"), status: parametros.get("status") }, REGRAS_FILTRO);

  const filtros = [], args = [ano];
  if (dia === "sem") filtros.push("AND p.dia_entrega IS NULL");
  else if (dia !== null) { filtros.push("AND p.dia_entrega = ?"); args.push(dia); }
  if (status !== null) { filtros.push("AND i.status = ?"); args.push(status); }

  // Limita a view aos ovos do filtro antes de montá-la: sem isso, ela lê os ovos de todos os anos.
  const dosOvos = view => `(SELECT * FROM ${view} WHERE item_id IN (SELECT id FROM ovos))`;
  const consulta = sql => db.prepare(`
    WITH ovos AS (
      SELECT i.* FROM itens i JOIN pedidos p ON p.id = i.pedido_id
       WHERE p.excluido_em IS NULL AND p.temporada = ? ${filtros.join(" ")})
    ${sql}`).bind(...args);

  const [dias, [totais], porStatus, tipos, recheios, chocolates, cascas, docinhos, receitas, ingredientes, [regras]] =
    (await db.batch([
      db.prepare(`
        SELECT p.dia_entrega AS dia, COUNT(*) AS ovos
          FROM itens i JOIN pedidos p ON p.id = i.pedido_id
         WHERE p.excluido_em IS NULL AND p.temporada = ?
         GROUP BY p.dia_entrega ORDER BY p.dia_entrega IS NULL, p.dia_entrega`).bind(ano),
      consulta("SELECT COUNT(*) AS ovos, COUNT(DISTINCT pedido_id) AS pedidos FROM ovos"),
      consulta("SELECT status, COUNT(*) AS quantidade FROM ovos GROUP BY status"),
      consulta("SELECT tipo_ovo AS nome, COUNT(*) AS quantidade FROM ovos GROUP BY tipo_ovo"),
      // Meio a meio: 0,5 para cada metade. Ovo antigo sem recheio aparece com nome null.
      consulta(`
        SELECT m.tipo_ovo, r.nome, SUM(m.peso) AS quantidade
          FROM (SELECT tipo_ovo, recheio_id, CASE WHEN recheio2_id IS NULL THEN 1.0 ELSE 0.5 END AS peso FROM ovos
                UNION ALL
                SELECT tipo_ovo, recheio2_id, 0.5 FROM ovos WHERE recheio2_id IS NOT NULL) m
          LEFT JOIN recheios r ON r.id = m.recheio_id
         GROUP BY m.tipo_ovo, m.recheio_id`),
      consulta(`
        SELECT o.tipo_ovo, c.nome, COUNT(*) AS quantidade
          FROM ovos o LEFT JOIN chocolates c ON c.id = o.chocolate_id GROUP BY o.tipo_ovo, o.chocolate_id`),
      consulta("SELECT c.nome, COUNT(*) AS quantidade FROM ovos o JOIN cascas c ON c.id = o.casca_id GROUP BY c.id"),
      // Em unidades: o ovo antigo, com um combinado pronto, conta pelas quantidades de hoje do combinado.
      consulta(`
        SELECT u.nome, ROUND(SUM(v.quantidade * COALESCE(r.rendimento_unidades, 1)), 2) AS quantidade
          FROM ${dosOvos("v_item_componentes")} v CROSS JOIN ovos o ON o.id = v.item_id AND v.alvo = 'docinho'
          JOIN docinho_unidades u ON u.receita_id IS v.receita_id AND u.ingrediente_id IS v.ingrediente_id
          LEFT JOIN receitas r ON r.id = v.receita_id
         GROUP BY u.id`),
      consulta(`
        SELECT r.nome, r.categoria, SUM(v.quantidade) AS quantidade
          FROM ${dosOvos("v_item_componentes")} v CROSS JOIN ovos o ON o.id = v.item_id JOIN receitas r ON r.id = v.receita_id
         GROUP BY r.id`),
      consulta(`
        SELECT g.nome, g.unidade, SUM(v.quantidade) AS quantidade
          FROM ${dosOvos("v_item_ingredientes")} v CROSS JOIN ovos o ON o.id = v.item_id JOIN ingredientes g ON g.id = v.ingrediente_id
         GROUP BY g.id`),
      // A view não traz o id da regra; alvo, componente e tipo de ovo a identificam.
      consulta(`
        , usados AS MATERIALIZED (
          SELECT DISTINCT v.alvo, v.alvo_id, v.receita_id, v.ingrediente_id, o.tipo_ovo
            FROM ${dosOvos("v_item_componentes")} v CROSS JOIN ovos o ON o.id = v.item_id)
        SELECT COUNT(*) + (
          -- docinho por quantidade não tem regra de consumo; só a receita dele pode estar a conferir
          SELECT COUNT(DISTINCT r.id) FROM usados u JOIN receitas r ON r.id = u.receita_id
           WHERE u.alvo = 'docinho' AND u.alvo_id IS NULL AND r.confirmado = 0) AS n FROM consumo c
         WHERE (c.confirmado = 0 OR EXISTS (SELECT 1 FROM receitas r WHERE r.id = c.receita_id AND r.confirmado = 0)) AND EXISTS (
           SELECT 1 FROM usados u
            WHERE u.alvo = c.alvo AND u.alvo_id = c.alvo_id
              AND u.receita_id IS c.receita_id AND u.ingrediente_id IS c.ingrediente_id
              AND (c.tipo_ovo IS NULL OR c.tipo_ovo = u.tipo_ovo))`),
    ])).map(r => r.results);

  const ordem = maiorPrimeiro("quantidade", "nome", "tipo_ovo");
  for (const lista of [tipos, recheios, chocolates, cascas, docinhos, receitas, ingredientes]) lista.sort(ordem);
  return {
    temporada: ano, dias,
    total_ovos: totais.ovos, total_pedidos: totais.pedidos,
    status: STATUS.map(s => ({ status: s, quantidade: porStatus.find(l => l.status === s)?.quantidade ?? 0 })),
    tipos, recheios, chocolates, cascas, docinhos, receitas, ingredientes,
    regras_assumidas: regras.n,
  };
}
