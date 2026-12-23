import { ErroApi, invalido, json, lerJson, lerTemporada } from "../../_lib/http.js";
import {
  buscarPedido, comandosLeitura, data, inserirItens, inserirPagamentos, lerCamposPedido, lerClienteNovo,
  lerItens, lerOpcoes, lerPagamentos, montarPedidos,
} from "../../_lib/pedidos.js";

export async function onRequestGet({ request, env }) {
  const db = env.DB;
  const filtros = new URL(request.url).searchParams;
  const { ano } = await lerTemporada(db, filtros.get("temporada"));
  const where = ["p.temporada = ?"], args = [ano], erros = {};

  if (filtros.get("dia")) {
    where.push("p.dia_entrega = ?");
    args.push(data(filtros.get("dia"), m => { erros.dia = m; }));
  }
  const cliente = filtros.get("cliente_id");
  if (cliente) {
    if (!/^[1-9]\d{0,14}$/.test(cliente)) erros.cliente_id = "Cliente inválido.";
    where.push("p.cliente_id = ?");
    args.push(Number(cliente));
  }
  const pendente = filtros.get("pendente");
  if (pendente === "1") {
    where.push(`(p.dia_entrega IS NULL OR p.turno IS NULL
                 OR (p.modalidade = 'entrega' AND p.endereco_entrega IS NULL))`);
  } else if (pendente) {
    erros.pendente = "Use 1 ou omita.";
  }
  if (Object.keys(erros).length) throw invalido(erros);

  return json({ pedidos: montarPedidos(await db.batch(comandosLeitura(db, where.join(" AND "), args))) });
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Pedido já criado com esta chave, ou null. Se foi excluído depois, 404. */
async function pedidoDaChave(db, chave) {
  const linha = await db.prepare("SELECT id FROM pedidos WHERE chave_envio = ?").bind(chave).first();
  return linha && buscarPedido(db, linha.id);
}

export async function onRequestPost({ request, env, data: { email } }) {
  const db = env.DB;
  const corpo = await lerJson(request);
  const erros = {};

  // Antes de validar o resto: o reenvio vale mesmo que o catálogo tenha mudado nesse meio-tempo.
  const chave = typeof corpo.chave_envio === "string" && UUID.test(corpo.chave_envio)
    ? corpo.chave_envio.toLowerCase() : null;
  if (chave) {
    const pedido = await pedidoDaChave(db, chave);
    if (pedido) return json({ pedido });
  } else {
    erros.chave_envio = "Envie um UUID.";
  }

  const { temporada, cliente_id: clienteId = null, cliente = null } = corpo;
  let ano = null;
  try {
    ano = (await lerTemporada(db, temporada == null || typeof temporada === "number" ? temporada : "?")).ano;
  } catch (e) {
    if (!e.extra?.campos) throw e;
    Object.assign(erros, e.extra.campos);
  }

  let clienteNovo = null;
  if ((clienteId === null) === (cliente === null)) {
    erros.cliente_id = "Escolha um cliente ou cadastre um novo.";
  } else if (cliente !== null) {
    clienteNovo = lerClienteNovo(cliente, erros);
  } else if (!Number.isSafeInteger(clienteId) || !await db.prepare(
    "SELECT 1 FROM clientes WHERE id = ? AND excluido_em IS NULL").bind(clienteId).first()) {
    erros.cliente_id = "Cliente não encontrado.";
  }

  const p = lerCamposPedido(corpo, erros);
  p.data_pedido ??= new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
  const itens = lerItens(corpo.itens, erros, await lerOpcoes(db, ano));
  const pagamentos = lerPagamentos(corpo.pagamentos, erros);
  if (Object.keys(erros).length) throw invalido(erros);

  const comandos = [];
  if (clienteNovo) {
    const c = clienteNovo;
    comandos.push(db.prepare(`
      INSERT INTO clientes (nome, telefone, endereco, cidade, observacao, criado_por) VALUES (?, ?, ?, ?, ?, ?)`)
      .bind(c.nome, c.telefone, c.endereco, c.cidade, c.observacao, email));
  }
  // Logo depois do cliente novo, last_insert_rowid() é o id dele.
  comandos.push(db.prepare(`
    INSERT INTO pedidos (cliente_id, temporada, data_pedido, dia_entrega, turno, modalidade, endereco_entrega,
                         cidade, taxa_entrega_centavos, observacao, chave_envio, criado_por)
    VALUES (${clienteNovo ? "last_insert_rowid()" : "?"}, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(...(clienteNovo ? [] : [clienteId]), ano, p.data_pedido, p.dia_entrega, p.turno, p.modalidade,
      p.endereco_entrega, p.cidade, p.taxa_entrega_centavos, p.observacao, chave, email));
  comandos.push(inserirItens(db, itens, email, "p.chave_envio = ?", [chave]));
  if (pagamentos.length) comandos.push(inserirPagamentos(db, pagamentos, email, "p.chave_envio = ?", [chave]));

  let resultados;
  try {
    resultados = await db.batch([...comandos, ...comandosLeitura(db, "p.chave_envio = ?", [chave])]);
  } catch (e) {
    // Dois envios ao mesmo tempo: o outro gravou primeiro. A chave vem antes do telefone, porque
    // o cliente criado pelo outro envio também esbarra no telefone.
    const pedido = await pedidoDaChave(db, chave);
    if (pedido) return json({ pedido });
    const dono = clienteNovo?.telefone && await db.prepare(
      "SELECT id FROM clientes WHERE telefone = ? AND excluido_em IS NULL").bind(clienteNovo.telefone).first();
    if (dono) {
      throw new ErroApi(409, "telefone_em_uso", "Outro cliente já tem este telefone.", { cliente_id: dono.id });
    }
    throw e;
  }
  return json({ pedido: montarPedidos(resultados.slice(-3))[0] }, 201);
}
