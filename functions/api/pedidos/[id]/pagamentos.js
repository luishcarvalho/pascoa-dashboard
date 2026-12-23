import { invalido, json, lerId, lerJson, naoEncontrado } from "../../../_lib/http.js";
import {
  REGRAS_PAGAMENTO, buscarPedido, comandosLeitura, inserirPagamentos, montarPedidos,
} from "../../../_lib/pedidos.js";
import { chaveEnvio, lerCampos, lerChave } from "../../../_lib/validacao.js";

/** Esta chave já gravou um pagamento neste pedido? Se ele foi removido depois, 404. */
async function jaLancado(db, chave, pedidoId) {
  const p = await db.prepare("SELECT pedido_id, excluido_em FROM pagamentos WHERE chave_envio = ?").bind(chave).first();
  if (!p) return false;
  if (p.pedido_id !== pedidoId) throw invalido({ chave_envio: "Esta chave já foi usada em outro pedido." });
  if (p.excluido_em) throw naoEncontrado();
  return true;
}

export async function onRequestPost({ request, params, env, data: { email } }) {
  const db = env.DB;
  const id = lerId(params.id);
  const corpo = await lerJson(request);
  await buscarPedido(db, id); // pedido excluído dá 404 mesmo com o corpo errado
  // Antes de validar o resto, como nos pedidos: o reenvio devolve o que já foi gravado.
  const chave = lerChave(corpo.chave_envio);
  if (chave && await jaLancado(db, chave, id)) return json({ pedido: await buscarPedido(db, id) });
  const pagamento = lerCampos(corpo, { chave_envio: chaveEnvio, ...REGRAS_PAGAMENTO });

  let resultados;
  try {
    resultados = await db.batch([
      inserirPagamentos(db, [pagamento], email, "p.id = ? AND p.excluido_em IS NULL", [id]),
      ...comandosLeitura(db, "p.id = ?", [id]),
    ]);
  } catch (e) {
    // Dois envios ao mesmo tempo: o outro gravou primeiro.
    if (await jaLancado(db, chave, id)) return json({ pedido: await buscarPedido(db, id) });
    throw e;
  }
  if (!resultados[0].meta.changes) throw naoEncontrado();
  return json({ pedido: montarPedidos(resultados.slice(-3))[0] }, 201);
}
