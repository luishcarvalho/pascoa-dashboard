import { json, lerId, lerJson, naoEncontrado } from "../../../_lib/http.js";
import {
  REGRAS_PAGAMENTO, buscarPedido, comandosLeitura, inserirPagamentos, montarPedidos,
} from "../../../_lib/pedidos.js";
import { lerCampos } from "../../../_lib/validacao.js";

export async function onRequestPost({ request, params, env, data: { email } }) {
  const db = env.DB;
  const id = lerId(params.id);
  const corpo = await lerJson(request);
  await buscarPedido(db, id); // pedido excluído dá 404 mesmo com o corpo errado
  const pagamento = lerCampos(corpo, REGRAS_PAGAMENTO);

  const resultados = await db.batch([
    inserirPagamentos(db, [pagamento], email, "p.id = ? AND p.excluido_em IS NULL", [id]),
    ...comandosLeitura(db, "p.id = ?", [id]),
  ]);
  if (!resultados[0].meta.changes) throw naoEncontrado();
  return json({ pedido: montarPedidos(resultados.slice(-3))[0] }, 201);
}
