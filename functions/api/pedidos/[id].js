import { json, lerId, lerJson, semConteudo } from "../../_lib/http.js";
import { guardarOvosFeitos } from "../../_lib/fila.js";
import {
  REGRAS_PEDIDO, atualizarItens, buscarPedido, comandosLeitura, conferirAno, conferirCidade, conferirVersao, consultaPedido,
  inserirItens, itensAlterados, lerItens, lerOpcoes, montarPedidos,
} from "../../_lib/pedidos.js";
import { AGORA, aplicarRegras, erroDeVersao, lerVersaoDaUrl, recusarSeHouver } from "../../_lib/validacao.js";

export const onRequestGet = async ({ params, data: { db } }) =>
  json({ pedido: await buscarPedido(db, lerId(params.id)) });

export async function onRequestPatch({ request, params, data: { email, db } }) {
  const id = lerId(params.id);
  const corpo = await lerJson(request);
  const atual = await buscarPedido(db, id);
  conferirVersao(corpo, atual.versao);

  const erros = {};
  const enviados = aplicarRegras(corpo, REGRAS_PEDIDO, erros, { parcial: true });
  if (enviados.data_pedido === null && atual.data_pedido !== null) erros.data_pedido = "Informe a data do pedido.";
  // Só o dia que muda: um pedido antigo com o ano errado continua editável.
  if (enviados.dia_entrega !== atual.dia_entrega) conferirAno(enviados.dia_entrega, atual.temporada, erros);
  conferirCidade({ ...atual, ...enviados }, erros, atual);
  const itens = corpo.itens === undefined ? null
    : lerItens(corpo.itens, erros, await lerOpcoes(db, atual.temporada), atual.itens);
  recusarSeHouver(erros);

  // O batch não para quando um UPDATE não acha linha. Por isso cada comando confere a versão, e o
  // que a incrementa vem por último: se alguém gravou depois da leitura, nenhum tem efeito.
  const daVersao = "p.id = ? AND p.versao = ? AND p.excluido_em IS NULL";
  const existe = `EXISTS (SELECT 1 FROM pedidos p WHERE ${daVersao})`;
  const guarda = [id, atual.versao];
  const comandos = [];
  if (itens) {
    const mantidos = itens.filter(i => i.id !== null), novos = itens.filter(i => i.id === null);
    const alterados = itensAlterados(mantidos, atual.itens);
    const removidos = atual.itens.map(i => i.id).filter(i => !mantidos.some(m => m.id === i));
    if (alterados.length) comandos.push(atualizarItens(db, alterados, email, id, existe, guarda));
    if (novos.length) comandos.push(inserirItens(db, novos, email, daVersao, guarda));
    if (removidos.length) {
      comandos.push(db.prepare(`
        DELETE FROM itens WHERE pedido_id = ? AND id IN (SELECT value FROM json_each(?)) AND ${existe}`)
        .bind(id, JSON.stringify(removidos), ...guarda));
    }
  }
  const p = { ...atual, ...enviados };
  // Endereço novo invalida as coordenadas do antigo.
  comandos.push(db.prepare(`
    UPDATE pedidos SET data_pedido = ?1, dia_entrega = ?2, turno = ?3, modalidade = ?4,
           endereco_entrega = ?5, cidade = ?6, taxa_entrega_centavos = ?7, observacao = ?8,
           lat = CASE WHEN endereco_entrega IS ?5 AND cidade IS ?6 THEN lat END,
           lon = CASE WHEN endereco_entrega IS ?5 AND cidade IS ?6 THEN lon END,
           versao = versao + 1, alterado_em = ${AGORA}, alterado_por = ?9
     WHERE id = ?10 AND versao = ?11 AND excluido_em IS NULL`)
    .bind(p.data_pedido, p.dia_entrega, p.turno, p.modalidade, p.endereco_entrega, p.cidade,
      p.taxa_entrega_centavos, p.observacao, email, ...guarda));

  const resultados = await db.batch([...comandos, ...comandosLeitura(db, "p.id = ?", [id])]);
  if (!resultados[comandos.length - 1].meta.changes) throw await erroDeVersao(consultaPedido(db, id));
  return json({ pedido: montarPedidos(resultados.slice(-3))[0] });
}

export async function onRequestDelete({ request, params, data: { email, db } }) {
  const id = lerId(params.id);
  const versao = new URL(request.url).searchParams.get("versao");
  const atual = await buscarPedido(db, id);
  conferirVersao({ versao: lerVersaoDaUrl(versao) }, atual.versao);

  // Os ovos já feitos vão para a pronta entrega. Vem antes: depois do UPDATE a versão já é outra.
  const guarda = "p.id = ? AND p.versao = ? AND p.excluido_em IS NULL";
  const [, r] = await db.batch([guardarOvosFeitos(db, email, guarda, [id, atual.versao]), db.prepare(`
    UPDATE pedidos SET excluido_em = ${AGORA}, versao = versao + 1, alterado_em = ${AGORA}, alterado_por = ?
     WHERE id = ? AND versao = ? AND excluido_em IS NULL`).bind(email, id, atual.versao)]);
  if (!r.meta.changes) throw await erroDeVersao(consultaPedido(db, id));
  return semConteudo();
}
