// Código comum às rotas de pedidos, pagamentos e itens. Contrato em docs/api.md.
import { desatualizado, naoEncontrado } from "./http.js";
import {
  AGORA, aplicarRegras, centavos, cidade, data, ehObjeto, lerCampos, MAXIMO_LISTA, metodo, numero, obrigatorio, opcao, texto,
  versao,
} from "./validacao.js";

// ── Regras dos campos ───────────────────────────────────────────────────────

const escolha = valores => opcao(valores, "Opção inválida.");
const exigida = valores => obrigatorio(escolha(valores), "Campo obrigatório.");

export const REGRAS_PEDIDO = {
  data_pedido: data,
  dia_entrega: data,
  turno: escolha(["Manhã", "Tarde", "Noite"]),
  modalidade: exigida(["entrega", "retirada"]),
  endereco_entrega: texto,
  cidade,
  taxa_entrega_centavos: valor => centavos(valor) ?? 0,
  observacao: texto,
};

/** O dia de entrega precisa ser do ano da temporada; sem isso, um ano digitado errado passa despercebido. */
export function conferirAno(dia, temporada, erros) {
  if (dia && temporada && !dia.startsWith(`${temporada}-`)) erros.dia_entrega = `Escolha um dia de ${temporada}.`;
}

/** Entrega precisa da cidade. `atual` (ao alterar): entrega antiga gravada sem ela continua editável. */
export function conferirCidade(p, erros, atual = null) {
  const jaEraAssim = atual?.modalidade === "entrega" && !atual.cidade;
  if (p.modalidade === "entrega" && !p.cidade && !jaEraAssim) erros.cidade ??= "Escolha Dores ou Divinópolis.";
}

const VALOR_PAGO = "Informe um valor maior que zero, em centavos.";
export const REGRAS_PAGAMENTO = {
  valor_centavos: obrigatorio(numero(v => Number.isSafeInteger(v) && v > 0, VALOR_PAGO), VALOR_PAGO),
  data, metodo, observacao: texto,
};

export const REGRAS_STATUS = { status: exigida(["a_fazer", "feito", "entregue"]) };

export function lerPagamentos(lista, erros) {
  if (lista === undefined || lista === null) return [];
  if (!Array.isArray(lista)) { erros.pagamentos = "Envie uma lista."; return []; }
  if (lista.length > MAXIMO_LISTA) { erros.pagamentos = `O limite é de ${MAXIMO_LISTA} pagamentos por vez.`; return []; }
  return lista.map((p, i) => {
    if (ehObjeto(p)) return aplicarRegras(p, REGRAS_PAGAMENTO, erros, { prefixo: `pagamentos.${i}.` });
    erros[`pagamentos.${i}`] = "Pagamento inválido.";
  });
}

// ── Itens ───────────────────────────────────────────────────────────────────

/** Catálogo completo (inclusive opções inativas) e os preços da temporada. */
export async function lerOpcoes(db, temporada) {
  const [chocolates, cascas, recheios, docinhos, unidades, precos] = (await db.batch([
    db.prepare("SELECT id, ativo FROM chocolates"),
    db.prepare("SELECT id, ativo FROM cascas"),
    db.prepare("SELECT id, ativo, faixa, infantil FROM recheios"),
    db.prepare("SELECT id, ativo FROM docinhos"),
    db.prepare("SELECT id FROM docinho_unidades"),
    db.prepare("SELECT tipo_ovo, faixa, preco_centavos FROM precos WHERE temporada = ?").bind(temporada),
  ])).map(r => r.results);
  const porId = linhas => new Map(linhas.map(l => [l.id, l]));
  return {
    chocolates: porId(chocolates), cascas: porId(cascas), recheios: porId(recheios), docinhos: porId(docinhos),
    docinho_unidades: porId(unidades),
    // Temporada desconhecida já é um erro; sem ela, não há preço para cobrar.
    precos: temporada === null ? null : new Map(precos.map(p => [`${p.tipo_ovo}/${p.faixa}`, p.preco_centavos])),
  };
}

const OPCOES_ITEM = [ // campo, lista do catálogo, mensagem se faltar (null = opcional)
  ["chocolate_id", "chocolates", "Escolha o chocolate."],
  ["casca_id", "cascas", "Escolha a casca."],
  ["recheio_id", "recheios", "Escolha o recheio."],
  ["recheio2_id", "recheios", null],
  ["docinho_id", "docinhos", null],
];
const REGRAS_ITEM = {
  tipo_ovo: exigida(["Colher", "Trufado"]),
  infantil: numero(v => v === 0 || v === 1, "Use 0 ou 1."),
  preco_centavos: centavos,
  observacao: texto,
};
const COLUNAS_ITEM = ["tipo_ovo", ...OPCOES_ITEM.map(o => o[0]), "docinhos", "infantil", "preco_centavos", "observacao"];

/** Quantos docinhos de cada, por id: { "1": 6, "3": 3 }. Zero sai da conta; {} é sem docinho. */
function lerDocinhos(valor, unidades) {
  if (!ehObjeto(valor)) return null;
  const pares = Object.entries(valor);
  const certo = ([id, n]) => /^[1-9]\d*$/.test(id) && unidades.has(Number(id)) && Number.isSafeInteger(n) && n >= 0 && n <= 99;
  return pares.every(certo) ? Object.fromEntries(pares.filter(([, n]) => n)) : null;
}

/** A coluna docinhos guarda o JSON como texto. */
export const comDocinhos = linha => ({ ...linha, docinhos: linha.docinhos === null ? null : JSON.parse(linha.docinhos) });

/**
 * Valida a lista de itens. `atuais` são os itens gravados do pedido (null ao criar): item com id
 * parte do que já está gravado, e só ele pode continuar com uma opção que saiu do catálogo.
 * `prontos` são os ovos da pronta entrega (ao criar): o ovo já existe, só o preço e a observação mudam.
 */
export function lerItens(lista, erros, opcoes, atuais = null, prontos = null) {
  if (!Array.isArray(lista) || !lista.length) { erros.itens = "Inclua ao menos um item."; return []; }
  if (lista.length > MAXIMO_LISTA) { erros.itens = `O limite é de ${MAXIMO_LISTA} ovos por pedido.`; return []; }
  const vistos = new Set();
  return lista.map((item, i) => {
    const prefixo = `itens.${i}.`;
    if (!ehObjeto(item)) { erros[`itens.${i}`] = "Item inválido."; return null; }

    const pronto = prontos?.get(item.ovo_pronto_id);
    if (pronto) {
      if (vistos.has(pronto.id)) { erros[`${prefixo}ovo_pronto_id`] = "Ovo repetido."; return null; }
      vistos.add(pronto.id);
      const { preco_centavos = null, observacao = pronto.observacao } = item;
      return { ...lerItem({ preco_centavos, observacao }, pronto, prefixo, erros, opcoes), id: null, ovo_pronto_id: pronto.id };
    }

    let atual = null;
    if (atuais && (item.id ?? null) !== null) {
      atual = atuais.find(a => a.id === item.id);
      if (!atual) { erros[`${prefixo}id`] = "Este item não é deste pedido."; return null; }
      if (vistos.has(item.id)) { erros[`${prefixo}id`] = "Item repetido."; return null; }
      vistos.add(item.id);
    }
    return lerItem(item, atual, prefixo, erros, opcoes);
  });
}

function lerItem(item, atual, prefixo, erros, opcoes) {
  const antes = Object.keys(erros).length;
  const novo = { id: atual?.id ?? null };
  for (const c of COLUNAS_ITEM) novo[c] = atual?.[c] ?? null;
  Object.assign(novo, aplicarRegras(item, REGRAS_ITEM, erros, { prefixo, parcial: Boolean(atual) }));

  for (const [campo, lista, faltando] of OPCOES_ITEM) {
    if (atual && item[campo] === undefined) continue;
    const id = item[campo] ?? null;
    // O que o item já usa continua valendo; nos recheios, também se as metades trocarem de lugar.
    const jaUsa = atual && (lista === "recheios" ? [atual.recheio_id, atual.recheio2_id] : [atual[campo]]);
    if (id === null) {
      if (faltando && !(atual && atual[campo] === null)) erros[prefixo + campo] = faltando;
    } else if (!opcoes[lista].get(id)?.ativo && !jaUsa?.includes(id)) {
      erros[prefixo + campo] = "Opção inexistente ou fora do catálogo.";
    }
    novo[campo] = id;
  }
  // As quantidades substituem o combinado antigo (docinho_id), e vice-versa.
  if ((item.docinhos ?? null) !== null) {
    novo.docinhos = lerDocinhos(item.docinhos, opcoes.docinho_unidades);
    if (novo.docinhos === null) erros[`${prefixo}docinhos`] = "Informe de 0 a 99 de cada docinho.";
    novo.docinho_id = null;
  } else if (item.docinhos === null || item.docinho_id !== undefined) novo.docinhos = null;
  if (novo.recheio2_id !== null && novo.recheio_id === null) {
    erros[`${prefixo}recheio_id`] = "Escolha o recheio.";
  }

  // Sem valor no corpo: o item gravado fica como está e o novo segue o recheio.
  const recheios = [novo.recheio_id, novo.recheio2_id].map(id => opcoes.recheios.get(id)).filter(Boolean);
  novo.infantil ??= atual ? atual.infantil : Number(recheios.some(r => r.infantil));
  novo.preco_centavos ??= atual?.preco_centavos ?? null;
  // Só procura o preço se o item estiver certo.
  if (novo.preco_centavos === null && opcoes.precos && Object.keys(erros).length === antes) {
    const faixa = recheios.some(r => r.faixa === "premium") ? "premium" : "normal";
    novo.preco_centavos = opcoes.precos.get(`${novo.tipo_ovo}/${faixa}`) ?? null;
    if (novo.preco_centavos === null) {
      erros[`${prefixo}preco_centavos`] = "Informe o preço: a temporada não tem preço para este ovo.";
    }
  }
  return novo;
}

/** Itens com id que realmente mudaram em relação ao que está gravado. */
export const itensAlterados = (itens, atuais) => itens.filter(n => {
  const atual = atuais.find(a => a.id === n.id);
  return atual && COLUNAS_ITEM.some(c => (c === "docinhos" ? JSON.stringify(n[c]) !== JSON.stringify(atual[c]) : n[c] !== atual[c]));
});

// A lista vai inteira em um parâmetro JSON: um comando só, longe dos limites de parâmetros e de
// consultas do D1.

/** INSERT dos itens no pedido achado por `where` (ex.: "p.chave_envio = ?"). Ovo da pronta entrega já nasce feito. */
export const inserirItens = (db, itens, email, where, args) => db.prepare(`
  INSERT INTO itens (pedido_id, criado_por, ovo_pronto_id, status, ${COLUNAS_ITEM.join(", ")})
  SELECT p.id, ?, j.value ->> 'ovo_pronto_id', iif(j.value ->> 'ovo_pronto_id' IS NULL, 'a_fazer', 'feito'),
         ${COLUNAS_ITEM.map(c => `j.value ->> '${c}'`).join(", ")}
    FROM pedidos p, json_each(?) j WHERE ${where} ORDER BY j.key`)
  .bind(email, JSON.stringify(itens), ...args);

export const atualizarItens = (db, itens, email, pedidoId, condicao, args) => db.prepare(`
  UPDATE itens SET ${COLUNAS_ITEM.map(c => `${c} = j.value ->> '${c}'`).join(", ")},
         alterado_em = ${AGORA}, alterado_por = ?
    FROM json_each(?) j
   WHERE itens.id = j.value ->> 'id' AND itens.pedido_id = ? AND ${condicao}`)
  .bind(email, JSON.stringify(itens), pedidoId, ...args);

/** INSERT dos pagamentos no pedido achado por `where`. Só o lançado em pedido já salvo tem `chave_envio`. */
export const inserirPagamentos = (db, pagamentos, email, where, args) => db.prepare(`
  INSERT INTO pagamentos (pedido_id, criado_por, valor_centavos, data, metodo, observacao, chave_envio)
  SELECT p.id, ?, j.value ->> 'valor_centavos', j.value ->> 'data', j.value ->> 'metodo', j.value ->> 'observacao',
         j.value ->> 'chave_envio'
    FROM pedidos p, json_each(?) j WHERE ${where} ORDER BY j.key`)
  .bind(email, JSON.stringify(pagamentos), ...args);

// ── Leitura ─────────────────────────────────────────────────────────────────

/** Três consultas para qualquer quantidade de pedidos. `where` usa p = pedidos. */
export function comandosLeitura(db, where, args) {
  const filtro = `p.excluido_em IS NULL AND (${where})`;
  const filhos = `pedido_id IN (SELECT p.id FROM pedidos p WHERE ${filtro})`;
  return [
    db.prepare(`
      SELECT p.id, p.numero, p.temporada, p.versao, p.cliente_id, c.nome, c.telefone, p.data_pedido, p.dia_entrega,
             p.turno, p.modalidade, p.endereco_entrega, p.cidade, p.taxa_entrega_centavos, p.observacao,
             s.total_centavos, s.pago_centavos, s.faltante_centavos
        FROM pedidos p
        JOIN v_pedidos_saldo s ON s.pedido_id = p.id
        LEFT JOIN clientes c ON c.id = p.cliente_id
       WHERE ${filtro}
       ORDER BY p.dia_entrega IS NULL, p.dia_entrega,
                CASE p.turno WHEN 'Manhã' THEN 1 WHEN 'Tarde' THEN 2 WHEN 'Noite' THEN 3 ELSE 4 END, p.id`),
    db.prepare(`
      SELECT pedido_id, id, tipo_ovo, chocolate_id, casca_id, recheio_id, recheio2_id, docinho_id, docinhos, infantil,
             preco_centavos, status, observacao
        FROM itens WHERE ${filhos} ORDER BY id`),
    db.prepare(`
      SELECT pedido_id, id, valor_centavos, data, metodo, observacao, chave_envio
        FROM pagamentos WHERE excluido_em IS NULL AND ${filhos} ORDER BY id`),
  ].map(c => c.bind(...args));
}

/** Junta os três resultados de comandosLeitura nos objetos do contrato. */
export function montarPedidos(resultados) {
  const [pedidos, itens, pagamentos] = resultados.map(r => r.results);
  const agrupar = linhas => {
    const grupos = new Map();
    for (const { pedido_id, ...linha } of linhas) {
      if (!grupos.has(pedido_id)) grupos.set(pedido_id, []);
      grupos.get(pedido_id).push(linha);
    }
    return grupos;
  };
  const itensDe = agrupar(itens.map(comDocinhos)), pagamentosDe = agrupar(pagamentos);
  return pedidos.map(({ id, numero, temporada, versao, cliente_id, nome, telefone,
    total_centavos, pago_centavos, faltante_centavos, ...resto }) => ({
    id, numero, temporada, versao,
    cliente: cliente_id === null ? null : { id: cliente_id, nome, telefone },
    ...resto,
    itens: itensDe.get(id) ?? [],
    pagamentos: pagamentosDe.get(id) ?? [],
    total_centavos, pago_centavos, faltante_centavos,
    pendencias: [
      resto.dia_entrega === null && "dia_entrega",
      resto.turno === null && "turno",
      resto.modalidade === "entrega" && resto.endereco_entrega === null && "endereco_entrega",
    ].filter(Boolean),
  }));
}

/** O pedido completo, ou 404 se não existir ou estiver excluído. */
export async function buscarPedido(db, id) {
  const [pedido] = montarPedidos(await db.batch(comandosLeitura(db, "p.id = ?", [id])));
  if (!pedido) throw naoEncontrado();
  return pedido;
}

// ── Edição simultânea ───────────────────────────────────────────────────────

/** Confere a versão do corpo: 400 se não for válida, 409 se não for a atual. */
export function conferirVersao(corpo, atual) {
  if (lerCampos(corpo, { versao }).versao !== atual) throw desatualizado();
}

/** Consulta para erroDeVersao(). */
export const consultaPedido = (db, id) =>
  db.prepare("SELECT 1 FROM pedidos WHERE id = ? AND excluido_em IS NULL").bind(id);
