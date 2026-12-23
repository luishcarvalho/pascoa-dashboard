import { desatualizado, json, lerId, lerJson, naoEncontrado } from "../../_lib/http.js";
import { REGRAS_STATUS, comandosLeitura, montarPedidos } from "../../_lib/pedidos.js";
import { AGORA, lerCampos } from "../../_lib/validacao.js";

// Opcional: o status que a tela mostrava. Sem ele, vale o último envio.
const REGRAS = { ...REGRAS_STATUS, status_anterior: valor => (valor === null ? null : REGRAS_STATUS.status(valor)) };
const PEDIDO_DO_ITEM = "p.id = (SELECT pedido_id FROM itens WHERE id = ?)";

export async function onRequestPatch({ request, params, env, data: { email } }) {
  const db = env.DB;
  const id = lerId(params.id);
  const corpo = await lerJson(request);
  // Item de pedido excluído dá 404 mesmo com o corpo errado.
  if (!await db.prepare(`SELECT 1 FROM pedidos p WHERE p.excluido_em IS NULL AND ${PEDIDO_DO_ITEM}`)
    .bind(id).first()) throw naoEncontrado();
  const { status, status_anterior: anterior } = lerCampos(corpo, REGRAS);

  const resultados = await db.batch([
    db.prepare(`
      UPDATE itens SET status = ?, alterado_em = ${AGORA}, alterado_por = ?
       WHERE id = ? AND EXISTS (SELECT 1 FROM pedidos p WHERE p.id = itens.pedido_id AND p.excluido_em IS NULL)
         AND (? IS NULL OR status = ?)`)
      .bind(status, email, id, anterior, anterior),
    ...comandosLeitura(db, PEDIDO_DO_ITEM, [id]),
  ]);
  const [pedido] = montarPedidos(resultados.slice(-3));
  if (!pedido) throw naoEncontrado();
  // Nada gravado: ou o ovo já estava no status pedido (envio repetido), ou alguém mudou antes.
  if (!resultados[0].meta.changes && pedido.itens.find(i => i.id === id)?.status !== status) throw desatualizado();
  return json({ pedido });
}
