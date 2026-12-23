import { json, lerId, naoEncontrado } from "../../_lib/http.js";
import { comandosLeitura, montarPedidos } from "../../_lib/pedidos.js";
import { AGORA } from "../../_lib/validacao.js";

export async function onRequestDelete({ params, env, data: { email } }) {
  const db = env.DB;
  const id = lerId(params.id);
  const resultados = await db.batch([
    db.prepare(`
      UPDATE pagamentos SET excluido_em = ${AGORA}, excluido_por = ?
       WHERE id = ? AND excluido_em IS NULL
         AND EXISTS (SELECT 1 FROM pedidos p WHERE p.id = pagamentos.pedido_id AND p.excluido_em IS NULL)`).bind(email, id),
    ...comandosLeitura(db, "p.id = (SELECT pedido_id FROM pagamentos WHERE id = ?)", [id]),
  ]);
  if (!resultados[0].meta.changes) throw naoEncontrado();
  return json({ pedido: montarPedidos(resultados.slice(-3))[0] });
}
