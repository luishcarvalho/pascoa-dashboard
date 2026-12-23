// Código comum às rotas de pedidos, pagamentos e itens. Contrato em docs/api.md.
import { desatualizado, invalido, naoEncontrado } from "./http.js";

export const AGORA = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

// ── Validação ───────────────────────────────────────────────────────────────
// Cada validador recebe (valor, falha) e devolve o valor pronto para gravar.
// falha(mensagem) anota o erro no caminho do campo.

const vazio = v => v === null || v === undefined;
const ehObjeto = v => typeof v === "object" && v !== null && !Array.isArray(v);

export function texto(v, falha) {
  if (vazio(v)) return null;
  if (typeof v !== "string") return falha("Envie um texto.");
  return v.trim() || null;
}

export function data(v, falha) {
  if (vazio(v)) return null;
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
    // O JavaScript aceita 2027-02-30 e avança para março; a ida e volta revela isso.
    const d = new Date(`${v}T00:00:00Z`);
    if (!Number.isNaN(d.getTime()) && d.toISOString().startsWith(v)) return v;
  }
  return falha("Data inválida.");
}

const opcao = (valores, obrigatorio = false) => (v, falha) => {
  if (vazio(v)) return obrigatorio ? falha("Campo obrigatório.") : null;
  return valores.includes(v) ? v : falha("Opção inválida.");
};

const centavos = (v, falha) =>
  Number.isSafeInteger(v) && v >= 0 ? v : falha("Envie o valor em centavos, sem casas decimais.");

/** Só os dígitos, sem o 55 do país. Devolve null se vier vazio e undefined se for inválido. */
export function normalizarTelefone(v) {
  if (vazio(v)) return null;
  if (typeof v !== "string") return undefined;
  if (!v.trim()) return null;
  let digitos = v.replace(/\D/g, "");
  if (/^55\d{10,11}$/.test(digitos)) digitos = digitos.slice(2);
  return /^\d{10,11}$/.test(digitos) ? digitos : undefined;
}

const telefone = (v, falha) => {
  const t = normalizarTelefone(v);
  return t === undefined ? falha("Telefone inválido. Use DDD e número.") : t;
};

const anotar = (erros, caminho) => mensagem => { erros[caminho] = mensagem; };

/** Aplica os validadores a todos os campos ou, com soEnviados, só aos que vieram no corpo. */
function lerCampos(validadores, corpo, erros, { prefixo = "", soEnviados = false } = {}) {
  const lidos = {};
  for (const [campo, validar] of Object.entries(validadores)) {
    if (soEnviados && corpo[campo] === undefined) continue;
    lidos[campo] = validar(corpo[campo], anotar(erros, prefixo + campo));
  }
  return lidos;
}

const CAMPOS_PEDIDO = {
  data_pedido: data,
  dia_entrega: data,
  turno: opcao(["Manhã", "Tarde", "Noite"]),
  modalidade: opcao(["entrega", "retirada"], true),
  endereco_entrega: texto,
  cidade: texto,
  taxa_entrega_centavos: (v, falha) => vazio(v) ? 0 : centavos(v, falha),
  observacao: texto,
};
export const lerCamposPedido = (corpo, erros, opcoes) => lerCampos(CAMPOS_PEDIDO, corpo, erros, opcoes);

const CAMPOS_PAGAMENTO = {
  valor_centavos: (v, falha) =>
    Number.isSafeInteger(v) && v > 0 ? v : falha("Informe um valor maior que zero, em centavos."),
  data,
  metodo: opcao(["Pix", "Dinheiro", "Cartão"]),
  observacao: texto,
};
export const lerPagamento = (corpo, erros, opcoes) => lerCampos(CAMPOS_PAGAMENTO, corpo, erros, opcoes);

export function lerPagamentos(lista, erros) {
  if (vazio(lista)) return [];
  if (!Array.isArray(lista)) { erros.pagamentos = "Envie uma lista."; return []; }
  return lista.map((p, i) => {
    if (ehObjeto(p)) return lerPagamento(p, erros, { prefixo: `pagamentos.${i}.` });
    erros[`pagamentos.${i}`] = "Pagamento inválido.";
  });
}

export function lerClienteNovo(cliente, erros) {
  if (!ehObjeto(cliente)) { erros.cliente = "Cliente inválido."; return null; }
  return lerCampos({
    nome: (v, falha) => {
      const nome = texto(v, falha);
      return nome === null ? falha("Informe o nome.") : nome;
    },
    telefone, endereco: texto, cidade: texto, observacao: texto,
  }, cliente, erros, { prefixo: "cliente." });
}

export const lerStatus = opcao(["a_fazer", "feito", "entregue"], true);

// ── Itens ───────────────────────────────────────────────────────────────────

/** Catálogo completo (inclusive opções inativas) e os preços da temporada. */
export async function lerOpcoes(db, temporada) {
  const [chocolates, cascas, recheios, docinhos, precos] = (await db.batch([
    db.prepare("SELECT id, ativo FROM chocolates"),
    db.prepare("SELECT id, ativo FROM cascas"),
    db.prepare("SELECT id, ativo, faixa, infantil FROM recheios"),
    db.prepare("SELECT id, ativo FROM docinhos"),
    db.prepare("SELECT tipo_ovo, faixa, preco_centavos FROM precos WHERE temporada = ?").bind(temporada),
  ])).map(r => r.results);
  const porId = linhas => new Map(linhas.map(l => [l.id, l]));
  return {
    chocolates: porId(chocolates), cascas: porId(cascas), recheios: porId(recheios), docinhos: porId(docinhos),
    // Temporada desconhecida já é um erro; sem ela, não há preço para cobrar.
    precos: temporada === null ? null : new Map(precos.map(p => [`${p.tipo_ovo}/${p.faixa}`, p.preco_centavos])),
  };
}

const OPCOES_ITEM = [ // campo, lista do catálogo, mensagem se faltar (null = opcional)
  ["chocolate_id", "chocolates", "Escolha o chocolate."],
  ["casca_id", "cascas", null],
  ["recheio_id", "recheios", "Escolha o recheio."],
  ["recheio2_id", "recheios", null],
  ["docinho_id", "docinhos", null],
];
const COLUNAS_ITEM = ["tipo_ovo", ...OPCOES_ITEM.map(o => o[0]), "infantil", "preco_centavos", "observacao"];

/**
 * Valida a lista de itens. `atuais` são os itens gravados do pedido (null ao criar): item com id
 * parte do que já está gravado, e só ele pode continuar com uma opção que saiu do catálogo.
 */
export function lerItens(lista, erros, opcoes, atuais = null) {
  if (!Array.isArray(lista) || !lista.length) { erros.itens = "Inclua ao menos um item."; return []; }
  const vistos = new Set();
  return lista.map((item, i) => {
    const prefixo = `itens.${i}.`;
    if (!ehObjeto(item)) { erros[`itens.${i}`] = "Item inválido."; return null; }

    let atual = null;
    if (atuais && !vazio(item.id)) {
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
  const veio = campo => item[campo] !== undefined || !atual;
  const novo = { id: atual?.id ?? null };
  for (const c of COLUNAS_ITEM) novo[c] = atual?.[c] ?? null;

  if (veio("tipo_ovo")) {
    novo.tipo_ovo = opcao(["Colher", "Trufado"], true)(item.tipo_ovo, anotar(erros, `${prefixo}tipo_ovo`));
  }
  for (const [campo, lista, faltando] of OPCOES_ITEM) {
    if (!veio(campo)) continue;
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
  if (novo.recheio2_id !== null && novo.recheio_id === null) {
    erros[`${prefixo}recheio_id`] = "Escolha o recheio.";
  }
  if (veio("observacao")) novo.observacao = texto(item.observacao, anotar(erros, `${prefixo}observacao`));

  const recheios = [novo.recheio_id, novo.recheio2_id].map(id => opcoes.recheios.get(id)).filter(Boolean);
  if (!vazio(item.infantil)) {
    novo.infantil = item.infantil;
    if (item.infantil !== 0 && item.infantil !== 1) erros[`${prefixo}infantil`] = "Use 0 ou 1.";
  } else if (!atual) {
    novo.infantil = recheios.some(r => r.infantil) ? 1 : 0;
  }

  if (!vazio(item.preco_centavos)) {
    novo.preco_centavos = centavos(item.preco_centavos, anotar(erros, `${prefixo}preco_centavos`));
  } else if (!atual && opcoes.precos && Object.keys(erros).length === antes) { // só sugere preço se o item estiver certo
    const faixa = recheios.some(r => r.faixa === "premium") ? "premium" : "normal";
    novo.preco_centavos = opcoes.precos.get(`${novo.tipo_ovo}/${faixa}`)
      ?? anotar(erros, `${prefixo}preco_centavos`)("Informe o preço: a temporada não tem preço para este ovo.");
  }
  return novo;
}

/** Itens com id que realmente mudaram em relação ao que está gravado. */
export const itensAlterados = (itens, atuais) => itens.filter(n => {
  const atual = atuais.find(a => a.id === n.id);
  return atual && COLUNAS_ITEM.some(c => n[c] !== atual[c]);
});

// A lista vai inteira em um parâmetro JSON: um comando só, longe dos limites de parâmetros e de
// consultas do D1.

/** INSERT dos itens no pedido achado por `where` (ex.: "p.chave_envio = ?"). */
export const inserirItens = (db, itens, email, where, args) => db.prepare(`
  INSERT INTO itens (pedido_id, criado_por, ${COLUNAS_ITEM.join(", ")})
  SELECT p.id, ?, ${COLUNAS_ITEM.map(c => `j.value ->> '${c}'`).join(", ")}
    FROM pedidos p, json_each(?) j WHERE ${where} ORDER BY j.key`)
  .bind(email, JSON.stringify(itens), ...args);

export const atualizarItens = (db, itens, email, pedidoId, condicao, args) => db.prepare(`
  UPDATE itens SET ${COLUNAS_ITEM.map(c => `${c} = j.value ->> '${c}'`).join(", ")},
         alterado_em = ${AGORA}, alterado_por = ?
    FROM json_each(?) j
   WHERE itens.id = j.value ->> 'id' AND itens.pedido_id = ? AND ${condicao}`)
  .bind(email, JSON.stringify(itens), pedidoId, ...args);

/** INSERT dos pagamentos no pedido achado por `where`. */
export const inserirPagamentos = (db, pagamentos, email, where, args) => db.prepare(`
  INSERT INTO pagamentos (pedido_id, criado_por, valor_centavos, data, metodo, observacao)
  SELECT p.id, ?, j.value ->> 'valor_centavos', j.value ->> 'data', j.value ->> 'metodo', j.value ->> 'observacao'
    FROM pedidos p, json_each(?) j WHERE ${where} ORDER BY j.key`)
  .bind(email, JSON.stringify(pagamentos), ...args);

// ── Leitura ─────────────────────────────────────────────────────────────────

/** Três consultas para qualquer quantidade de pedidos. `where` usa p = pedidos. */
export function comandosLeitura(db, where, args) {
  const filtro = `p.excluido_em IS NULL AND (${where})`;
  const filhos = `pedido_id IN (SELECT p.id FROM pedidos p WHERE ${filtro})`;
  return [
    db.prepare(`
      SELECT p.id, p.temporada, p.versao, p.cliente_id, c.nome, c.telefone, p.data_pedido, p.dia_entrega,
             p.turno, p.modalidade, p.endereco_entrega, p.cidade, p.taxa_entrega_centavos, p.observacao,
             s.total_centavos, s.pago_centavos, s.faltante_centavos
        FROM pedidos p
        JOIN v_pedidos_saldo s ON s.pedido_id = p.id
        LEFT JOIN clientes c ON c.id = p.cliente_id
       WHERE ${filtro}
       ORDER BY p.dia_entrega IS NULL, p.dia_entrega,
                CASE p.turno WHEN 'Manhã' THEN 1 WHEN 'Tarde' THEN 2 WHEN 'Noite' THEN 3 ELSE 4 END, p.id`),
    db.prepare(`
      SELECT pedido_id, id, tipo_ovo, chocolate_id, casca_id, recheio_id, recheio2_id, docinho_id, infantil,
             preco_centavos, status, observacao
        FROM itens WHERE ${filhos} ORDER BY id`),
    db.prepare(`
      SELECT pedido_id, id, valor_centavos, data, metodo, observacao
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
  const itensDe = agrupar(itens), pagamentosDe = agrupar(pagamentos);
  return pedidos.map(({ id, temporada, versao, cliente_id, nome, telefone,
    total_centavos, pago_centavos, faltante_centavos, ...resto }) => ({
    id, temporada, versao,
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

/** Confere a versão enviada: 400 se não for um inteiro, 409 se não for a atual. */
export function conferirVersao(enviada, atual) {
  if (!Number.isSafeInteger(enviada) || enviada < 1) throw invalido({ versao: "Informe a versão." });
  if (enviada !== atual) throw desatualizado();
}

/** Quando a gravação não achou a linha: 404 se o pedido sumiu, 409 se só a versão mudou. */
export async function erroDeVersao(db, id) {
  const existe = await db.prepare("SELECT 1 FROM pedidos WHERE id = ? AND excluido_em IS NULL").bind(id).first();
  return existe ? desatualizado() : naoEncontrado();
}
