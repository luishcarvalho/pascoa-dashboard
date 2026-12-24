// Contas de dinheiro da temporada. Total, pago e faltante de cada pedido saem da view v_pedidos_saldo,
// que já deixa de fora pedidos e pagamentos excluídos.
import { lerTemporada } from "./http.js";
import { maiorPrimeiro } from "./metricas.js";

const semAcento = valor => (valor ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

/** Junta grafias da mesma cidade ("divinopolis", "Divinópolis"), como a tela de Produção. Fica o nome mais usado. */
function juntarCidades(linhas) {
  const cidades = new Map();
  for (const l of linhas.sort(maiorPrimeiro("pedidos", "cidade"))) {
    const chave = semAcento(l.cidade), junta = cidades.get(chave);
    if (!junta) { cidades.set(chave, { ...l }); continue; }
    junta.pedidos += l.pedidos;
    junta.total_centavos += l.total_centavos;
  }
  return [...cidades.values()];
}

export async function calcularFinanceiro(db, temporada) {
  const { ano } = await lerTemporada(db, temporada);
  const consulta = sql => db.prepare(sql).bind(ano);

  const [[totais], [gastos], porDia, porCidade, porRecheio, porMetodo, gastosPorCategoria, devedores] =
    (await db.batch([
      // MAX(x, 0): quem pagou a mais não reduz a dívida dos outros, nem no total nem no dia.
      consulta(`
        SELECT COALESCE(SUM(total_centavos), 0) AS receita, COALESCE(SUM(pago_centavos), 0) AS recebido,
               COALESCE(SUM(MAX(faltante_centavos, 0)), 0) AS a_receber
          FROM v_pedidos_saldo WHERE temporada = ?`),
      consulta(`
        SELECT COALESCE(SUM(valor_total_centavos), 0) AS total
          FROM gastos WHERE temporada = ? AND excluido_em IS NULL`),
      consulta(`
        SELECT p.dia_entrega AS dia, COUNT(*) AS pedidos, SUM(s.n_itens) AS ovos,
               SUM(s.total_centavos) AS total_centavos, SUM(s.pago_centavos) AS recebido_centavos,
               SUM(MAX(s.faltante_centavos, 0)) AS faltante_centavos
          FROM v_pedidos_saldo s JOIN pedidos p ON p.id = s.pedido_id
         WHERE s.temporada = ?
         GROUP BY p.dia_entrega ORDER BY p.dia_entrega IS NULL, p.dia_entrega`),
      consulta(`
        SELECT p.cidade, COUNT(*) AS pedidos, SUM(s.total_centavos) AS total_centavos
          FROM v_pedidos_saldo s JOIN pedidos p ON p.id = s.pedido_id
         WHERE s.temporada = ? GROUP BY p.cidade`),
      // Meio a meio: a divisão inteira da segunda metade deixa o centavo que sobrar na primeira.
      consulta(`
        WITH ovos AS (
          SELECT i.recheio_id, i.recheio2_id, i.preco_centavos AS preco,
                 CASE WHEN i.recheio2_id IS NULL THEN 0 ELSE i.preco_centavos / 2 END AS segunda
            FROM itens i JOIN pedidos p ON p.id = i.pedido_id
           WHERE p.excluido_em IS NULL AND p.temporada = ?)
        SELECT r.nome, SUM(m.ovos) AS ovos, SUM(m.valor) AS total_centavos
          FROM (SELECT recheio_id, CASE WHEN recheio2_id IS NULL THEN 1.0 ELSE 0.5 END AS ovos,
                       preco - segunda AS valor FROM ovos
                UNION ALL
                SELECT recheio2_id, 0.5, segunda FROM ovos WHERE recheio2_id IS NOT NULL) m
          LEFT JOIN recheios r ON r.id = m.recheio_id
         GROUP BY m.recheio_id`),
      consulta(`
        SELECT g.metodo, SUM(g.valor_centavos) AS total_centavos
          FROM pagamentos g JOIN pedidos p ON p.id = g.pedido_id
         WHERE g.excluido_em IS NULL AND p.excluido_em IS NULL AND p.temporada = ? GROUP BY g.metodo`),
      consulta(`
        SELECT categoria, SUM(valor_total_centavos) AS total_centavos
          FROM gastos WHERE temporada = ? AND excluido_em IS NULL GROUP BY categoria`),
      consulta(`
        SELECT s.pedido_id, p.numero, c.nome AS cliente, p.dia_entrega, s.faltante_centavos
          FROM v_pedidos_saldo s JOIN pedidos p ON p.id = s.pedido_id LEFT JOIN clientes c ON c.id = p.cliente_id
         WHERE s.temporada = ? AND s.faltante_centavos > 0 ORDER BY s.pedido_id`),
    ])).map(r => r.results);

  return {
    temporada: ano,
    receita_centavos: totais.receita, recebido_centavos: totais.recebido, a_receber_centavos: totais.a_receber,
    gastos_centavos: gastos.total,
    caixa_centavos: totais.recebido - gastos.total,
    lucro_previsto_centavos: totais.receita - gastos.total,
    por_dia: porDia,
    por_cidade: juntarCidades(porCidade).sort(maiorPrimeiro("total_centavos", "cidade")),
    por_recheio: porRecheio.sort(maiorPrimeiro("total_centavos", "nome")),
    por_metodo: porMetodo.sort(maiorPrimeiro("total_centavos", "metodo")),
    gastos_por_categoria: gastosPorCategoria.sort(maiorPrimeiro("total_centavos", "categoria")),
    devedores: devedores.sort(maiorPrimeiro("faltante_centavos", "cliente")),
  };
}
