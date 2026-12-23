import { invalido, json, lerId, lerJson, naoEncontrado } from "../../_lib/http.js";
import { AGORA, comandosLeitura, lerStatus, montarPedidos } from "../../_lib/pedidos.js";

const PEDIDO_DO_ITEM = "p.id = (SELECT pedido_id FROM itens WHERE id = ?)";

export async function onRequestPatch({ request, params, env, data: { email } }) {
  const db = env.DB;
  const id = lerId(params.id);
  const corpo = await lerJson(request);
  // Item de pedido excluído dá 404 mesmo com o corpo errado.
  if (!await db.prepare(`SELECT 1 FROM pedidos p WHERE p.excluido_em IS NULL AND ${PEDIDO_DO_ITEM}`)
    .bind(id).first()) throw naoEncontrado();
  const erros = {};
  const status = lerStatus(corpo.status, m => { erros.status = m; });
  if (erros.status) throw invalido(erros);

  const resultados = await db.batch([
    db.prepare(`
      UPDATE itens SET status = ?, alterado_em = ${AGORA}, alterado_por = ?
       WHERE id = ? AND EXISTS (SELECT 1 FROM pedidos p WHERE p.id = itens.pedido_id AND p.excluido_em IS NULL)`)
      .bind(status, email, id),
    ...comandosLeitura(db, PEDIDO_DO_ITEM, [id]),
  ]);
  if (!resultados[0].meta.changes) throw naoEncontrado();
  return json({ pedido: montarPedidos(resultados.slice(-3))[0] });
}
