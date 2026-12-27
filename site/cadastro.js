// Pedidos: lista com filtros e números, e o cadastro pelo celular. Carregar depois de comum.js. Contrato em docs/api.md.
//
//   1. Funções puras: valores, datas, preço, corpo das requisições e texto do WhatsApp
//   2. criarCadastro(): estado e fluxos, sem DOM (testável com fetch simulado)
//   3. html*(): estado → HTML; todo dado passa por escapeHtml()
//   4. iniciar(): liga o estado à página
//
// gastos.html também carrega este arquivo, só pelas funções comuns (valores, campos, rascunho, limite de espera).

const TIPOS_OVO = ["Colher", "Trufado"];
const TURNOS = ["Manhã", "Tarde", "Noite"];
const METODOS = ["Pix", "Dinheiro", "Cartão"];
const SITUACOES = [["a_fazer", "A fazer"], ["feito", "Feito"], ["entregue", "Entregue"]]; // as mesmas da Produção
const CIDADES = ["Dores", "Divinópolis"]; // as mesmas de functions/_lib/validacao.js
const NOME_PENDENCIA = { dia_entrega: "dia", turno: "turno", endereco_entrega: "endereço" };
const CAMPOS_ITEM = ["tipo_ovo", "chocolate_id", "casca_id", "recheio_id", "recheio2_id", "docinhos", "infantil", "preco_centavos", "observacao"];
const CHAVE_RASCUNHO = "cadastro_rascunho";
const CHAVE_RASCUNHO_GASTO = "gastos_rascunho";
const VALIDADE_RASCUNHO_MS = 48 * 3600e3;
const CHAVE_CATALOGO = "cadastro_catalogo";
const CHAVE_ABRIR = "cadastro_abrir"; // pedido de /cadastro?pedido=ID, ou { fila, ovos } da Pronta entrega, que ainda não abriu
const CHAVE_TELA = "cadastro_tela"; // pedido salvo, em resumo ou só aberto, para voltar a ele ao recarregar a aba
const LIMITE_MS = 30000;

// ── 1. FUNÇÕES PURAS ─────────────────────────────────────────────────────────

/** "70", "70,50", "70.5" e "1.234,56" → centavos. Vazio → null; inválido → NaN. */
function lerCentavos(texto) {
  const s = String(texto ?? "").replace(/R\$|\s/g, "");
  if (!s) return null;
  const m = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{0,2}))?$/.exec(s) ?? /^(\d+)\.(\d{1,2})$/.exec(s);
  if (!m) return NaN;
  const inteiro = m[1].replace(/\./g, "");
  if (inteiro.length > 7) return NaN;
  return Number(inteiro) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
}

/** 7050 → "70,50", para preencher um campo. */
function textoCentavos(centavos) {
  return `${Math.floor(centavos / 100)},${String(centavos % 100).padStart(2, "0")}`;
}

function textoOuNull(v) {
  return String(v ?? "").trim() || null;
}

/** Mesma regra da API: só dígitos, sem o 55 inicial quando há 12 ou 13. */
function normalizarTelefone(v) {
  const d = String(v ?? "").replace(/\D/g, "");
  return /^55\d{10,11}$/.test(d) ? d.slice(2) : d;
}

function telefoneValido(v) {
  return !/\p{L}/u.test(String(v ?? "")) && /^\d{10,11}$/.test(normalizarTelefone(v));
}

function mostrarTelefone(v) {
  const d = normalizarTelefone(v);
  return telefoneValido(d) ? `(${d.slice(0, 2)}) ${d.slice(2, -4)}-${d.slice(-4)}` : String(v ?? "");
}

/**
 * Formata enquanto digita: (37) 9000-0001 ou (37) 90000-0001. Na digitação, o que passa de 11 dígitos não entra.
 * Um texto colado com dígitos demais fica como está, para a validação avisar em vez de cortar o número.
 */
function mascaraTelefone(texto, anterior = "") {
  const s = String(texto ?? "").trim();
  if (/^\+5?$/.test(s)) return s; // começo de "+55"
  const antes = String(anterior ?? "").replace(/\D/g, "").length;
  let d = s.replace(/^\+55/, "").replace(/\D/g, "");
  if (d.length > 11) {
    if (antes === 11 && d.length === 12) d = d.slice(0, 11);
    else d = normalizarTelefone(d);
    if (d.length > 11) return s;
  }
  if (d.length < 3) return d && `(${d}`;
  const meio = d.length > 10 ? 7 : 6;
  return `(${d.slice(0, 2)}) ${d.slice(2, meio)}${d.length > meio ? `-${d.slice(meio)}` : ""}`;
}

/** Aplica a máscara no campo e mantém o cursor depois do mesmo dígito. */
function mascararCampo(campo, anterior) {
  const novo = mascaraTelefone(campo.value, anterior);
  if (novo === campo.value) return;
  const noFim = campo.selectionStart === campo.value.length;
  let faltam = campo.value.slice(0, campo.selectionStart).replace(/\D/g, "").length, posicao = 0;
  while (faltam > 0 && posicao < novo.length) if (/\d/.test(novo[posicao++])) faltam--;
  campo.value = novo;
  if (noFim) posicao = novo.length;
  campo.setSelectionRange(posicao, posicao);
}

/** Um telefone colado do WhatsApp vira só dígitos; um nome fica como está. */
function termoDeBusca(texto) {
  const s = String(texto ?? "").trim();
  return /^[\d\s()+.-]+$/.test(s) ? normalizarTelefone(s) : s;
}

function semAcento(v) {
  return String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

function somarDias(iso, n) {
  const [a, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Quarta-feira santa até a segunda depois da Páscoa. */
function diasDaSemanaSanta(dataPascoa) {
  return [-4, -3, -2, -1, 0, 1].map(n => somarDias(dataPascoa, n));
}

function hojeEmSaoPaulo(agora = new Date()) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(agora);
}

function gerarChave() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map(x => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function acharOpcao(catalogo, grupo, id) {
  return catalogo[grupo].find(o => o.id === id);
}

/** Nome de uma opção que saiu do catálogo, se a API o informou. */
function nomeInativo(catalogo, grupo, id) {
  return catalogo.inativos?.[grupo]?.find(o => o.id === id)?.nome;
}

/** Preço da tabela em centavos, ou null quando não dá para saber. */
function sugerirPreco(item, catalogo) {
  const ids = [item.recheio_id, item.recheio2_id].filter(id => id != null);
  if (!item.tipo_ovo || !ids.length) return null;
  const faixas = ids.map(id => acharOpcao(catalogo, "recheios", id)?.faixa);
  // Recheio fora do catálogo: a faixa é desconhecida, a menos que a outra metade já seja premium.
  const faixa = faixas.includes("premium") ? "premium" : faixas.includes(undefined) ? null : "normal";
  return catalogo.precos.find(p => p.tipo_ovo === item.tipo_ovo && p.faixa === faixa)?.preco_centavos ?? null;
}

/** Sugestão a mostrar ao lado do preço. Ovo salvo só recebe sugestão se algo dele mudou. */
function precoASugerir(item, original, catalogo) {
  const sugerido = sugerirPreco(item, catalogo);
  if (sugerido === null || lerCentavos(item.preco) === sugerido) return null;
  if (original && lerCentavos(item.preco) === original.preco_centavos &&
      ["tipo_ovo", "recheio_id", "recheio2_id"].every(c => (item[c] ?? null) === (original[c] ?? null))) return null;
  return sugerido;
}

// ── Docinhos: quantidades por ovo, sugeridas pelo recheio ──

const MAXIMO_DE_DOCINHOS = 99; // de cada tipo, igual à API
const mesmosDocinhos = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Quantidades sugeridas: as do recheio no ovo de colher (no meio a meio, as do primeiro) e nenhuma no trufado. undefined = sem sugestão. */
function docinhosPadrao(i, catalogo) {
  if (i.tipo_ovo === "Trufado") return {};
  if (!i.tipo_ovo || !i.recheio_id) return undefined;
  const combinado = acharOpcao(catalogo, "recheios", i.recheio_id)?.docinho_id;
  return acharOpcao(catalogo, "docinhos", combinado)?.quantidades;
}

/** Mudança de quantidades feita por quem cadastra. Voltar ao sugerido deixa o ovo seguir o recheio de novo. */
const trocarDocinhos = (i, docinhos, catalogo) => ({ docinhos, docinhos_manual: !mesmosDocinhos(docinhos, docinhosPadrao(i, catalogo)) });

/** Ovo salvo: diz se as quantidades são as sugeridas ou se foram mudadas à mão. */
const comDocinhosDoOvo = (i, catalogo) => ({ ...i, ...trocarDocinhos(i, i.docinhos, catalogo) });

function somarDocinho(i, id, passo, catalogo) {
  const n = Math.min(Math.max((i.docinhos?.[id] ?? 0) + passo, 0), MAXIMO_DE_DOCINHOS);
  const { [id]: _, ...outros } = i.docinhos ?? {};
  return trocarDocinhos(i, n ? { ...outros, [id]: n } : outros, catalogo);
}

/** Chamar depois de gravar `novos` no ovo. O que foi mudado à mão não se perde ao trocar o recheio: a seção abre para conferir. */
function seguirRecheio(i, novos, catalogo) {
  const trocou = ["tipo_ovo", "recheio_id", "recheio2_id"].some(c => c in novos);
  if (!trocou && novos.docinhos_manual !== false) return;
  if (i.docinhos_manual) { i.docinhos_aberto = true; return; }
  if (!trocou && "docinhos" in novos) return;
  i.docinhos = docinhosPadrao(i, catalogo);
  if (trocou) i.docinhos_aberto = i.docinhos === undefined && !!i.tipo_ovo && !!i.recheio_id;
}

function itemVazio(uid) {
  return {
    uid, id: null, tipo_ovo: null, chocolate_id: null, casca_id: null, recheio_id: null, recheio2_id: null,
    docinhos: undefined, docinhos_manual: false, docinhos_aberto: false, infantil: null, observacao: null, preco: "", preco_manual: false, meio: false, aberto: true,
  };
}

// Nenhuma opção vem marcada: undefined é "ainda não escolheu"; null é "Nenhum", "A combinar" ou "Ainda não".

/** `chave` impede gravar duas vezes; `enviado` é o último envio, para conferir o que a API gravou. */
function pagamentoVazio() {
  return { tipo: undefined, valor: "", metodo: null, data: null, data_manual: false, chave: null, incerto: false, enviado: null };
}

function formVazio(chave) {
  return {
    pedido_id: null, versao: null, chave_envio: chave, incerto: false,
    enviados: [], // edições sem resposta: como estava a tela em cada envio
    cliente: null, cliente_novo: null, busca: "",
    dia_entrega: undefined, turno: undefined, modalidade: null,
    endereco: "", endereco_manual: false, cidade: "", cidade_manual: false,
    taxa: "", taxa_guardada: "", observacao: "",
    itens: [itemVazio(1)], proximo_uid: 2, pagamento: pagamentoVazio(),
  };
}

function formDoPedido(p, catalogo) {
  return {
    ...formVazio(null),
    pedido_id: p.id, versao: p.versao, cliente: p.cliente,
    dia_entrega: p.dia_entrega ?? null,
    turno: p.turno ?? null, modalidade: p.modalidade,
    endereco: p.endereco_entrega ?? "", endereco_manual: true, cidade: p.cidade ?? "", cidade_manual: true,
    taxa: p.taxa_entrega_centavos ? textoCentavos(p.taxa_entrega_centavos) : "",
    observacao: p.observacao ?? "",
    itens: p.itens.map((i, n) => comDocinhosDoOvo({
      ...itemVazio(n + 1), id: i.id,
      tipo_ovo: i.tipo_ovo, chocolate_id: i.chocolate_id ?? null, casca_id: i.casca_id ?? null,
      recheio_id: i.recheio_id ?? null, recheio2_id: i.recheio2_id ?? null, docinhos: quantidadesDocinhos(catalogo, i), docinho_id: i.docinho_id ?? null,
      infantil: i.infantil ? 1 : 0, observacao: i.observacao ?? null,
      preco: textoCentavos(i.preco_centavos), preco_manual: true, meio: i.recheio2_id != null, aberto: false,
    }, catalogo)),
    proximo_uid: p.itens.length + 1,
  };
}

/** Pedido novo para quem está na fila: cliente e ovos prontos preenchidos; o resto se combina na hora. */
function formDaFila(pessoa, ovos, cliente, chave, catalogo) {
  const vazio = formVazio(chave);
  return {
    ...vazio, fila_id: pessoa.id,
    cliente, cliente_novo: cliente ? null : { nome: pessoa.nome, telefone: mostrarTelefone(pessoa.telefone), endereco: "", cidade: "" },
    endereco: cliente?.endereco ?? "", cidade: cidadeDaLista(cliente?.cidade),
    itens: ovos.map(({ id, pedido_origem_numero, preco_centavos, ...ovo }, n) => ({
      ...itemVazio(n + 1), ...ovo, docinhos: quantidadesDocinhos(catalogo, ovo), ovo_pronto_id: id,
      preco: textoCentavos(preco_centavos), preco_manual: true, meio: ovo.recheio2_id != null, aberto: false,
    })),
    proximo_uid: ovos.length + 1,
  };
}

/** Ovo da pronta entrega em pedido ainda não salvo: já existe, então só o preço muda. */
const ovoJaPronto = i => !i.id && i.ovo_pronto_id != null;

function camposDoItem(i) {
  return {
    tipo_ovo: i.tipo_ovo, chocolate_id: i.chocolate_id, casca_id: i.casca_id,
    recheio_id: i.recheio_id, recheio2_id: i.recheio2_id, docinhos: i.docinhos,
    // Combinado antigo sem quantidades conhecidas: segue como estava.
    ...(i.docinhos === null && i.docinho_id ? { docinho_id: i.docinho_id } : {}),
    infantil: i.infantil, preco_centavos: lerCentavos(i.preco), observacao: textoOuNull(i.observacao),
  };
}

function camposDoPedido(f) {
  return {
    dia_entrega: f.dia_entrega || null, turno: f.turno, modalidade: f.modalidade,
    // Na retirada o endereço some da tela; não pode ir escondido.
    endereco_entrega: f.modalidade === "entrega" ? textoOuNull(f.endereco) : null,
    cidade: textoOuNull(f.cidade),
    taxa_entrega_centavos: lerCentavos(f.taxa) ?? 0,
    observacao: textoOuNull(f.observacao),
  };
}

function totalDoForm(f) {
  return f.itens.reduce((s, i) => s + (lerCentavos(i.preco) || 0), 0) + (lerCentavos(f.taxa) || 0);
}

/** Total, pago e faltante do que está na tela, salvo ou não. */
function totaisDoForm(f, original) {
  const total = totalDoForm(f);
  const pago = original ? original.pago_centavos : valorDoPagamento(f, null) || 0;
  return { total, pago, faltante: total - pago };
}

function valorDoPagamento(f, original) {
  // No pedido salvo, só se cobra o que está gravado.
  if (f.pagamento.tipo === "total") return original ? original.faltante_centavos : totalDoForm(f);
  return f.pagamento.tipo === "sinal" ? lerCentavos(f.pagamento.valor) : null;
}

function montarPagamento(f, original) {
  return { valor_centavos: valorDoPagamento(f, original), data: f.pagamento.data, metodo: f.pagamento.metodo, observacao: null };
}

/** Corpo de POST /api/pedidos. */
function montarCriacao(f, temporada) {
  const n = f.cliente_novo;
  return {
    chave_envio: f.chave_envio, temporada,
    ...(n
      ? { cliente: {
          nome: textoOuNull(n.nome), telefone: normalizarTelefone(n.telefone) || null,
          endereco: textoOuNull(n.endereco), cidade: textoOuNull(n.cidade) } }
      : { cliente_id: f.cliente?.id ?? null }),
    ...camposDoPedido(f),
    itens: f.itens.map(i => (ovoJaPronto(i) ? { ...camposDoItem(i), ovo_pronto_id: i.ovo_pronto_id } : camposDoItem(i))),
    ...(f.fila_id ? { fila_id: f.fila_id } : {}),
    pagamentos: f.pagamento.tipo ? [montarPagamento(f, null)] : [],
  };
}

function diferenca(novo, antigo) {
  return Object.fromEntries(Object.entries(novo).filter(([c, v]) => !Object.is(v, antigo[c]) && !(c === "docinhos" && mesmosDocinhos(v, antigo[c]))));
}

/**
 * Corpo de PATCH /api/pedidos/:id só com o que mudou, ou null se nada mudou.
 * Omitir o que não mudou preserva opções inativas e qualquer campo que a tela não edita.
 */
function montarAlteracao(f, original, catalogo) {
  const antes = formDoPedido(original, catalogo);
  const corpo = diferenca(camposDoPedido(f), camposDoPedido(antes));
  const itens = f.itens.map(i => {
    const antigo = i.id && antes.itens.find(a => a.id === i.id);
    return antigo ? { id: i.id, ...diferenca(camposDoItem(i), camposDoItem(antigo)) } : camposDoItem(i);
  });
  const mudouItens = itens.length !== antes.itens.length || itens.some(i => !i.id || Object.keys(i).length > 1);
  if (mudouItens) corpo.itens = itens;
  return Object.keys(corpo).length ? { versao: f.versao, ...corpo } : null;
}

/** Dá aos ovos sem id os ids salvos que sobram, na ordem: a API grava os novos nela, depois dos antigos. */
function casarItens(itens, salvos) {
  const usados = new Set(itens.map(i => i.id));
  const livres = salvos.map(s => s.id).filter(id => !usados.has(id));
  return itens.map(i => (i.id || !livres.length ? i : { ...i, id: livres.shift(), preco_manual: true }));
}

/** O pedido salvo já tem tudo o que está na tela? Usado quando a resposta de um envio se perdeu. */
function jaGravado(f, pedido, catalogo) {
  if (montarAlteracao({ ...f, itens: casarItens(f.itens, pedido.itens) }, pedido, catalogo)) return false;
  if (f.pedido_id) return true;
  const pg = f.pagamento.tipo ? [montarPagamento(f, null)] : [];
  return mesmoCliente(f, pedido) && pg.length === pedido.pagamentos.length && pg.every((p, i) => mesmoPagamento(p, pedido.pagamentos[i]));
}

function mesmoCliente(f, pedido) {
  const n = f.cliente_novo;
  return n
    ? textoOuNull(n.nome) === (pedido.cliente?.nome ?? null) && (normalizarTelefone(n.telefone) || null) === (pedido.cliente?.telefone ?? null)
    : f.cliente?.id === pedido.cliente?.id;
}

function mesmoPagamento(a, b) {
  return a.valor_centavos === b.valor_centavos && a.metodo === b.metodo && a.data === b.data;
}

function validarPagamento(f, original) {
  const campos = {};
  const p = f.pagamento;
  const valor = valorDoPagamento(f, original);
  if (original && p.tipo === "total" && totalDoForm(f) !== original.total_centavos) {
    campos["pagamentos.0.valor_centavos"] = "O total mudou e ainda não foi gravado. Toque em “Nenhum”, salve o pedido e depois registre o pagamento.";
  } else if (!(valor > 0)) campos["pagamentos.0.valor_centavos"] = p.tipo === "total" ? "Não há valor a pagar." : "Digite um valor, como 35 ou 35,50.";
  else if (!original && valor > totalDoForm(f)) campos["pagamentos.0.valor_centavos"] = "O sinal é maior que o total.";
  if (!p.metodo) campos["pagamentos.0.metodo"] = "Escolha o método.";
  if (!p.data) campos["pagamentos.0.data"] = "Informe a data.";
  return campos;
}

/** Erros por campo, com as mesmas chaves que a API usa. */
function validar(f, original, catalogo) {
  const campos = {};
  if (!f.pedido_id) {
    if (f.cliente_novo) {
      if (!textoOuNull(f.cliente_novo.nome)) campos["cliente.nome"] = "Informe o nome.";
      if (textoOuNull(f.cliente_novo.telefone) && !telefoneValido(f.cliente_novo.telefone)) {
        campos["cliente.telefone"] = "Complete o número: (xx) xxxxx-xxxx ou (xx) xxxx-xxxx.";
      }
    } else if (!f.cliente) campos.cliente_id = "Escolha ou cadastre o cliente.";
  }
  if (f.dia_entrega === undefined) campos.dia_entrega = "Escolha o dia ou “A combinar”.";
  if (f.turno === undefined) campos.turno = "Escolha o turno ou “A combinar”.";
  if (!original && f.pagamento.tipo === undefined) campos.pagamento = "Escolha se já pagou.";
  if (!f.modalidade) campos.modalidade = "Escolha entrega ou retirada.";
  // Entrega antiga gravada sem cidade continua editável.
  if (f.modalidade === "entrega" && !textoOuNull(f.cidade) && !(original?.modalidade === "entrega" && !original.cidade)) {
    campos.cidade = "Escolha a cidade.";
  }
  if (Number.isNaN(lerCentavos(f.taxa))) campos.taxa_entrega_centavos = "Digite um valor, como 5 ou 5,50.";
  if (!f.itens.length) campos.itens = "Adicione ao menos um ovo.";
  const antes = original ? formDoPedido(original, catalogo).itens : [];
  f.itens.forEach((i, n) => {
    const antigo = i.id && antes.find(a => a.id === i.id);
    // Ovo salvo e intacto não vai no envio: não trava dados antigos incompletos.
    if (antigo && !Object.keys(diferenca(camposDoItem(i), camposDoItem(antigo))).length && i.meio === antigo.meio) return;
    const preco = lerCentavos(i.preco);
    if (preco === null || Number.isNaN(preco)) campos[`itens.${n}.preco_centavos`] = "Digite o preço, como 70 ou 70,50.";
    if (ovoJaPronto(i)) return;
    if (i.infantil == null) campos[`itens.${n}.infantil`] = "Escolha a embalagem.";
    if (!i.tipo_ovo) campos[`itens.${n}.tipo_ovo`] = "Escolha o tipo.";
    if (!i.chocolate_id && !(antigo && !antigo.chocolate_id)) campos[`itens.${n}.chocolate_id`] = "Escolha o chocolate.";
    if (!i.casca_id && !(antigo && !antigo.casca_id)) campos[`itens.${n}.casca_id`] = "Escolha a casca.";
    if (!i.recheio_id && (i.meio || !(antigo && !antigo.recheio_id))) campos[`itens.${n}.recheio_id`] = i.meio ? "Escolha 2 recheios." : "Escolha o recheio.";
    else if (i.meio && !i.recheio2_id) campos[`itens.${n}.recheio2_id`] = "Escolha mais um recheio.";
    else if (i.meio && i.recheio2_id === i.recheio_id) campos[`itens.${n}.recheio2_id`] = "Os dois recheios são iguais. Escolha outro.";
    if (i.docinhos === undefined) campos[`itens.${n}.docinhos`] = "Informe os docinhos ou toque em “Sem docinhos”.";
  });
  if (!original && f.pagamento.tipo) Object.assign(campos, validarPagamento(f, null));
  if (original && f.pagamento.tipo) campos.pagamento = "Toque em “Adicionar pagamento” ou cancele antes de salvar.";
  return campos;
}

const mesmaCidade = (a, b) => semAcento(a) === semAcento(b);
/** Cidade do cadastro para um pedido: a da lista, ou "" para ela escolher. */
const cidadeDaLista = nome => CIDADES.find(c => mesmaCidade(c, nome)) ?? "";

const CAMPOS_CLIENTE = ["nome", "telefone", "endereco", "cidade", "observacao"];

function camposDoCliente(c) {
  return { ...Object.fromEntries(CAMPOS_CLIENTE.map(k => [k, textoOuNull(c[k])])), telefone: normalizarTelefone(c.telefone) || null };
}

/** Corpo de PATCH /api/clientes/:id só com o que mudou, ou null. */
function montarAlteracaoCliente(edicao, atual = edicao.original) {
  const corpo = diferenca(camposDoCliente(edicao.campos), camposDoCliente(atual));
  return Object.keys(corpo).length ? { versao: edicao.original.versao, ...corpo } : null;
}

function validarCliente(edicao) {
  const { nome, telefone } = edicao.campos;
  const campos = {};
  if (!textoOuNull(nome)) campos.nome = "Informe o nome.";
  if (textoOuNull(telefone) && !telefoneValido(telefone)) campos.telefone = "Complete o número: (xx) xxxxx-xxxx ou (xx) xxxx-xxxx.";
  return campos;
}

function nomeOpcao(catalogo, grupo, id) {
  const ativa = acharOpcao(catalogo, grupo, id);
  if (ativa) return ativa.nome;
  const inativo = nomeInativo(catalogo, grupo, id);
  return inativo ? `${inativo} (fora do catálogo)` : `Fora do catálogo (nº ${id})`;
}

function resumoDoItem(i, catalogo) {
  const partes = [
    i.tipo_ovo, i.chocolate_id && nomeOpcao(catalogo, "chocolates", i.chocolate_id),
    [i.recheio_id, i.recheio2_id].filter(Boolean).map(id => nomeOpcao(catalogo, "recheios", id)).join(" + "),
    i.casca_id && `casca ${nomeOpcao(catalogo, "cascas", i.casca_id)}`,
    textoDocinhos(catalogo, i),
    i.infantil && "infantil",
  ];
  return partes.filter(Boolean).join(" · ") || "Escolha as opções";
}

/** Busca pelo nome ou pelo número exato: "12", "nº 12" ou "#12". */
function filtrarPedidos(pedidos, busca, soPendentes, dia = "") {
  const termo = semAcento(busca);
  const numero = Number(/^(?:n?[ºo°.]*|#)\s*(\d+)$/.exec(termo)?.[1]);
  return pedidos.filter(p => (!dia || (p.dia_entrega ?? "sem") === dia) && (!soPendentes || p.pendencias.length) && (numero ? p.numero === numero : semAcento(p.cliente?.nome).includes(termo)));
}

/** Situação dos ovos em uma frase: "a fazer", "1 de 2 feitos", "feito" ou "entregue". */
function situacaoDoPedido(itens) {
  const n = itens.length, prontos = itens.filter(i => i.status !== "a_fazer").length;
  if (!prontos) return "a fazer";
  if (itens.every(i => i.status === "entregue")) return n === 1 ? "entregue" : "entregues";
  return prontos < n ? `${prontos} de ${n} feitos` : n === 1 ? "feito" : "feitos";
}

/** Números gerais dos pedidos que estão na lista. */
function numerosDosPedidos(pedidos) {
  const somar = f => pedidos.reduce((s, p) => s + f(p), 0);
  return { pedidos: pedidos.length, ovos: somar(p => p.itens.length), total: somar(p => p.total_centavos), receber: somar(p => Math.max(p.faltante_centavos, 0)) };
}

/** O ovo como o cliente lê no WhatsApp: "Ovo Colher, chocolate Blend, recheio Brigadeiro". */
function descreverOvo(i, catalogo) {
  // Uma opção que saiu do catálogo aparece só pelo nome, e nunca como número.
  const nome = (grupo, id) => acharOpcao(catalogo, grupo, id)?.nome ?? nomeInativo(catalogo, grupo, id) ?? "já combinado";
  const partes = [`Ovo ${i.tipo_ovo}`];
  if (i.chocolate_id) partes.push(`chocolate ${nome("chocolates", i.chocolate_id)}`);
  if (i.recheio2_id) partes.push(`meio ${nome("recheios", i.recheio_id)} e meio ${nome("recheios", i.recheio2_id)}`);
  else if (i.recheio_id) partes.push(`recheio ${nome("recheios", i.recheio_id)}`);
  if (i.casca_id) partes.push(`casca ${nome("cascas", i.casca_id)}`);
  if (i.docinhos && textoDocinhos(catalogo, i)) partes.push(`docinhos: ${textoDocinhos(catalogo, i)}`);
  else if (i.docinho_id) partes.push(`docinho ${nome("docinhos", i.docinho_id)}`);
  if (i.infantil) partes.push("infantil");
  return partes.join(", ");
}

/** Mensagem de confirmação para o cliente. */
function textoWhatsApp(p, catalogo, pixChave) {
  const dinheiro = c => reais(c).replace(/\u00a0/g, " ");
  const linhas = [`Oi${p.cliente ? `, ${p.cliente.nome.split(/\s+/)[0]}` : ""}! 🐰 Este é o resumo do seu pedido de Páscoa:`, ""];
  if (p.numero) linhas.push(`🧾 Pedido ${p.numero}`);
  p.itens.forEach((i, n) => linhas.push(`🥚 ${n + 1}. ${descreverOvo(i, catalogo)}: ${dinheiro(i.preco_centavos)}`));
  linhas.push("");
  linhas.push(`📅 Dia: ${p.dia_entrega ? dataBr(p.dia_entrega) : "a combinar"}`);
  linhas.push(`🕐 Turno: ${p.turno ?? "a combinar"}`);
  linhas.push(p.modalidade === "entrega"
    ? `🚗 Entrega: ${p.endereco_entrega ? [p.endereco_entrega, p.cidade].filter(Boolean).join(", ") : "endereço a combinar"}`
    : "🏠 Retirada no local");
  // A observação do pedido fica de fora: pode ser uma anotação interna.
  linhas.push("");
  if (p.taxa_entrega_centavos) linhas.push(`Taxa de entrega: ${dinheiro(p.taxa_entrega_centavos)}`);
  linhas.push(`💰 Total: ${dinheiro(p.total_centavos)}`);
  if (p.pago_centavos) linhas.push(`Pago: ${dinheiro(p.pago_centavos)}`);
  linhas.push(p.faltante_centavos > 0 ? `Falta: ${dinheiro(p.faltante_centavos)}` : "✅ Pagamento completo");
  if (p.faltante_centavos > 0 && pixChave) linhas.push(`📲 Chave Pix: ${pixChave}`);
  linhas.push("", p.pendencias.length
    ? `Ainda falta combinar: ${p.pendencias.map(c => NOME_PENDENCIA[c] ?? c).join(", ")}. Está tudo certo com o resto? 😊`
    : "Está tudo certo? 😊");
  return linhas.join("\n");
}

function linkWhatsApp(telefone, texto) {
  return telefoneValido(telefone) ? `https://wa.me/55${normalizarTelefone(telefone)}?text=${encodeURIComponent(texto)}` : null;
}

// ── 2. ESTADO E FLUXOS ───────────────────────────────────────────────────────

/** A resposta se perdeu: pode ter gravado ou não. */
function resultadoIncerto(e) {
  return !(e instanceof ErroDaApi) || e.codigo === "sem_conexao" || e.status >= 500;
}

/** api() com limite: rede de celular pode ficar muda por minutos; depois dele, conta como sem conexão. */
async function apiComLimite(limiteMs, ...args) {
  let relogio;
  const limite = new Promise((_, recusar) => {
    relogio = setTimeout(() => recusar(new ErroDaApi(0, { codigo: "sem_conexao", mensagem: "Sem conexão. Tente de novo." })), limiteMs);
  });
  try { return await Promise.race([api(...args), limite]); }
  finally { clearTimeout(relogio); }
}

/** O rascunho tem dado pessoal: vencido, some ao abrir qualquer uma das duas telas que os guardam. */
function apagarRascunhosVencidos(guarda, agora) {
  for (const nome of [CHAVE_RASCUNHO, CHAVE_RASCUNHO_GASTO]) {
    try {
      const texto = guarda.getItem(nome);
      if (texto === null) continue;
      let em;
      try { em = JSON.parse(texto).em; } catch { /* ilegível: apaga */ }
      if (!(Math.abs(agora - em) < VALIDADE_RASCUNHO_MS)) guarda.removeItem(nome);
    } catch { /* armazenamento bloqueado pelo navegador */ }
  }
}

/**
 * Um rascunho em localStorage, que todas as abas enxergam. Cada aba só grava ou apaga se o que está lá
 * ainda é o que ela mesma leu ou gravou; senão, devolve o que houve e não toca em nada.
 */
function criarRascunho(guarda, nome, agora) {
  let meu = null, conteudo = null; // texto guardado, com a hora, e o mesmo sem a hora
  const ler = () => { try { return guarda.getItem(nome); } catch { return null; } };
  return {
    abrir() {
      meu = ler();
      conteudo = null;
      try {
        const { em, ...dados } = JSON.parse(meu);
        conteudo = JSON.stringify(dados);
        return dados.v === 1 && dados.form ? dados : null;
      } catch { return null; }
    },
    /** null: tudo certo. "mudou" ou "sumiu": foi outra aba. Sem `dados`, apaga. */
    gravar(dados) {
      const atual = ler();
      if (!dados) {
        try { if (atual !== null && atual === meu) guarda.removeItem(nome); } catch { /* idem */ }
        meu = conteudo = null;
        return null;
      }
      if (atual !== meu) return atual === null ? "sumiu" : "mudou";
      const novo = JSON.stringify({ v: 1, ...dados });
      if (novo === conteudo) return null; // a validade conta da última mudança
      const texto = JSON.stringify({ em: agora(), v: 1, ...dados });
      try { guarda.setItem(nome, texto); meu = texto; conteudo = novo; } catch { /* sem espaço: segue só em memória */ }
      return null;
    },
    /** Daqui em diante, o que esta aba gravar substitui o que a outra deixou. */
    assumir() { meu = ler(); conteudo = null; },
  };
}

/**
 * aoMudar(parte) avisa a página: "tudo", "lista", "clientes", "campos" (digitação) ou "aba" (aviso de outra aba).
 * guarda (rascunho, de todas as abas) e sessao (só desta aba) seguem a interface de localStorage.
 */
function criarCadastro({ guarda, sessao = guarda, aoMudar = () => {}, confirmar = () => true, chave = gerarChave, hoje = hojeEmSaoPaulo, agora = Date.now, limiteMs = LIMITE_MS, esperaMs = 300 }) {
  const e = {
    tela: "carregando", sessao: null,
    catalogoAtual: null, // da temporada mais recente: lista e pedido novo
    catalogo: null, // da temporada do pedido na tela
    pedidos: null, carregandoLista: false, erroLista: null, busca: "", soPendentes: false,
    dia: "", // filtro da lista: "AAAA-MM-DD", "sem" (a combinar) ou "" (todos)
    form: null, original: null, enviando: false, aviso: null, campos: {},
    clientes: { situacao: "parada", lista: [] },
    salvo: null, // o pedido das telas "salvo" e "resumo", como está gravado; em "resumo", form é o rascunho, deste ou de outro pedido
    catalogoSalvo: null, // da temporada dele
    daFila: false, // o pedido salvo veio da Pronta entrega
    outraAba: null, // "mudou" ou "sumiu": outra aba mexeu no rascunho, e o desta tela não está sendo guardado
    edicao: null, // cadastro do cliente em correção, por cima do pedido: { original, campos }
  };

  const chamar = (...args) => apiComLimite(limiteMs, ...args);

  function ler(nome) {
    try { return JSON.parse(sessao.getItem(nome)); } catch { return null; }
  }
  function gravar(nome, valor) {
    try { valor ? sessao.setItem(nome, JSON.stringify(valor)) : sessao.removeItem(nome); } catch { /* sem espaço: segue só em memória */ }
  }
  const rascunho = criarRascunho(guarda, CHAVE_RASCUNHO, agora);

  /** Só o que tem mudança vira rascunho. Pedido apenas aberto ou recém-salvo volta pelo id, lido de novo. */
  function guardar() {
    const mudanca = temMudanca();
    e.outraAba = rascunho.gravar(mudanca ? {
      form: e.form, original: e.original, edicao: e.edicao,
      catalogo: e.catalogo === e.catalogoAtual ? null : e.catalogo, // de outra temporada
    } : null);
    gravar(CHAVE_TELA, ["salvo", "resumo"].includes(e.tela) ? { tela: e.tela, id: e.salvo.id }
      : e.form?.pedido_id && !mudanca ? { tela: "form", id: e.form.pedido_id } : null);
  }
  const mudou = (parte = "tudo") => { guardar(); aoMudar(parte); };

  function abrirForm(form, original, catalogo) {
    clearTimeout(esperaBusca);
    pedidoDeBusca++;
    Object.assign(e, { tela: "form", form, original, catalogo, aviso: null, campos: {}, salvo: null, edicao: null, clientes: { situacao: "parada", lista: [] } });
  }

  function temMudanca() {
    const f = e.form;
    if (!f) return false;
    if (f.incerto || f.pagamento.incerto || (e.edicao && montarAlteracaoCliente(e.edicao))) return true;
    if (e.original) return !!f.pagamento.tipo || !!montarAlteracao(f, e.original, e.catalogo);
    const t = e.catalogo.temporada;
    return !!textoOuNull(f.busca) || JSON.stringify(montarCriacao(f, t)) !== JSON.stringify(montarCriacao(formVazio(f.chave_envio), t));
  }

  const recusouTrocar = async () => !await confirmar("Há um rascunho que não foi salvo. Descartar e continuar?");

  function mostrarErro(erro) {
    const conhecido = erro instanceof ErroDaApi;
    if (!conhecido) console.error(erro);
    const codigo = conhecido ? erro.codigo : "erro_interno";
    e.campos = conhecido ? erro.campos : {};
    e.aviso = { codigo, mensagem: conhecido ? erro.message : "Algo deu errado. Tente de novo." };
    if (codigo === "telefone_em_uso") e.aviso.cliente_id = erro.dados.cliente_id;
    abrirItensComErro();
  }

  function abrirItensComErro() {
    e.form?.itens.forEach((i, n) => {
      if (Object.keys(e.campos).some(c => c.startsWith(`itens.${n}.`))) i.aberto = true;
    });
  }

  function recusarCampos(campos) {
    e.campos = campos;
    e.aviso = { codigo: "dados_invalidos", mensagem: "Confira os campos marcados." };
    abrirItensComErro();
    mudou();
  }

  // ── Rascunho e outras abas ──

  function restaurar() {
    const r = rascunho.abrir();
    if (!r) return false;
    abrirForm(r.form, r.original, r.catalogo ?? e.catalogoAtual);
    if (r.edicao) Object.assign(e, { tela: "cliente", edicao: r.edicao });
    return true;
  }

  /** Outra aba pode ter mexido no rascunho. Só avisa: quem decide é ela. */
  function conferirAba() {
    if (!e.form) return;
    guardar();
    aoMudar("aba");
  }

  async function usarOutraAba() {
    if (e.enviando || !await confirmar("Usar o que está na outra aba? O que está nesta tela será perdido.")) return;
    e.outraAba = null;
    if (!restaurar()) Object.assign(e, { tela: "lista", form: null, original: null, edicao: null, aviso: null, campos: {} });
    mudou();
  }

  async function ficarComEste() {
    if (e.outraAba === "mudou" && !await confirmar("Guardar o que está nesta tela? O rascunho da outra aba será apagado.")) return;
    rascunho.assumir();
    mudou();
  }

  /** Ao voltar ao app: lista e resumo em dia. O formulário aberto fica como está. */
  function voltouAoApp() {
    conferirAba();
    if (e.tela === "lista" && !e.enviando) return carregarLista();
    if (e.tela === "resumo" && !e.enviando) return atualizarResumo();
  }

  // ── Carga e lista ──

  /** pedidoId: o de /cadastro?pedido=ID, ou { fila, ovos } de /cadastro?fila=ID&ovos=1,2. Fica guardado até abrir, para sobreviver ao login e à falta de conexão.
   * chegou: veio de outra tela, e não de recarregar a aba. O pedido que estava só aberto fica para trás: começa na lista. */
  async function carregarInicio(pedidoId = null, chegou = false) {
    apagarRascunhosVencidos(guarda, agora());
    if (pedidoId) gravar(CHAVE_ABRIR, pedidoId);
    Object.assign(e, { tela: "carregando", aviso: null });
    aoMudar("tudo");
    try {
      [e.sessao, e.catalogoAtual] = await Promise.all([chamar("GET", "sessao"), chamar("GET", "catalogo")]);
      gravar(CHAVE_CATALOGO, { sessao: e.sessao, catalogo: e.catalogoAtual });
    } catch (erro) {
      // Sem internet, o rascunho ainda abre com o último catálogo desta aba.
      const copia = ler(CHAVE_CATALOGO);
      mostrarErro(erro);
      if (!copia?.catalogo) { e.tela = "falha"; return aoMudar("tudo"); }
      Object.assign(e, { sessao: copia.sessao, catalogoAtual: copia.catalogo });
    }
    e.catalogo ??= e.catalogoAtual;
    // Com um pedido sem mudança nesta aba, um rascunho guardado é de outra: fica quieto.
    const aberto = ler(CHAVE_TELA);
    const aviso = e.aviso;
    if ((!aberto || aberto.tela === "resumo") && restaurar()) {
      e.aviso = aviso;
      if (aberto) e.tela = "lista"; // o resumo abre por cima; o rascunho continua à mão
    } else e.tela = "lista";
    aoMudar("tudo");
    if (chegou) gravar(CHAVE_TELA, null);
    await Promise.all([carregarLista(), abrirDoLink(chegou ? null : aberto)]);
  }

  async function abrirDoLink(aberto) {
    const id = ler(CHAVE_ABRIR);
    if (!id) return aberto && buscarPedido(aberto.id, aberto.tela);
    if (id.fila) return abrirDaFila(id);
    e.tela = "lista"; // ver não mexe no rascunho: ele continua à mão na lista
    await buscarPedido(id);
  }

  /** Monta o pedido de quem está na fila com os ovos escolhidos. Nada é reservado até salvar. */
  async function abrirDaFila({ fila, ovos }) {
    const mesmo = e.form?.fila_id === fila && JSON.stringify(e.form.itens.map(i => i.ovo_pronto_id).filter(Boolean)) === JSON.stringify(ovos);
    if (mesmo || (temMudanca() && await recusouTrocar())) return gravar(CHAVE_ABRIR, null);
    Object.assign(e, { tela: "lista", enviando: true, aviso: null });
    aoMudar("tudo");
    try {
      const dados = await chamar("GET", "fila");
      const pessoa = dados.pessoas.find(p => p.id === fila), escolhidos = ovos.map(id => dados.ovos.find(o => o.id === id));
      gravar(CHAVE_ABRIR, null);
      if (!pessoa || escolhidos.includes(undefined)) {
        e.aviso = { codigo: "fila_mudou", mensagem: "A fila mudou: a pessoa já saiu ou o ovo já foi vendido. Volte à Pronta entrega e confira." };
      } else {
        const achados = pessoa.telefone ? (await chamar("GET", `clientes?busca=${pessoa.telefone}`)).clientes : [];
        abrirForm(formDaFila(pessoa, escolhidos, achados.find(c => c.telefone === pessoa.telefone) ?? null, chave(), e.catalogoAtual), null, e.catalogoAtual);
      }
    } catch (erro) {
      mostrarErro(erro);
      // Com o login expirado, abre sozinho depois de entrar.
      if (erro.codigo !== "nao_autenticado") {
        gravar(CHAVE_ABRIR, null);
        e.aviso.mensagem += " O pedido da fila não abriu: volte à Pronta entrega e escolha os ovos de novo.";
      }
    }
    e.enviando = false;
    mudou();
  }

  let vezLista = 0;

  async function carregarLista() {
    const vez = ++vezLista; // uma resposta antiga não pode cobrir a nova
    e.carregandoLista = true;
    e.erroLista = null;
    if (e.tela === "lista") aoMudar("lista");
    let pedidos = e.pedidos, erroLista = null;
    try {
      pedidos = (await chamar("GET", `pedidos?temporada=${encodeURIComponent(e.catalogoAtual.temporada)}`)).pedidos;
    } catch (erro) {
      erroLista = { codigo: erro.codigo, mensagem: erro.message };
    }
    if (vez !== vezLista) return;
    Object.assign(e, { pedidos, erroLista });
    e.carregandoLista = false;
    if (e.tela === "lista") aoMudar("lista");
  }

  function voltar() {
    if (e.enviando) return false;
    if (!temMudanca()) Object.assign(e, { form: null, original: null });
    // De "Ver todos os pedidos", o que acabou de ser salvo não pode ficar escondido por um filtro.
    if (e.tela === "salvo") Object.assign(e, { dia: "", busca: "", soPendentes: false });
    Object.assign(e, { tela: "lista", aviso: null, campos: {}, salvo: null });
    mudou();
    carregarLista();
    return true;
  }

  async function novo() {
    if (e.enviando || (temMudanca() && await recusouTrocar())) return;
    gravar(CHAVE_ABRIR, null);
    abrirForm(formVazio(chave()), null, e.catalogoAtual);
    mudou();
  }

  /** Só mostra: um rascunho, deste ou de outro pedido, continua guardado. */
  async function abrir(id) {
    if (!e.enviando) await buscarPedido(id);
  }

  /** tela: "resumo", "form" (edição) ou, ao recarregar a aba, "salvo". */
  async function buscarPedido(id, tela = "resumo") {
    e.enviando = true;
    e.aviso = null;
    aoMudar("tudo");
    try {
      const { pedido } = await chamar("GET", `pedidos/${id}`);
      const catalogo = pedido.temporada === e.catalogoAtual.temporada ? e.catalogoAtual
        : await chamar("GET", `catalogo?temporada=${encodeURIComponent(pedido.temporada)}`);
      if (tela === "resumo") mostrarResumo(pedido, catalogo);
      else if (tela === "salvo") Object.assign(e, { tela, catalogo, catalogoSalvo: catalogo, salvo: pedido, form: null, original: null });
      else abrirForm(formDoPedido(pedido, catalogo), pedido, catalogo);
      gravar(CHAVE_ABRIR, null);
    } catch (erro) {
      mostrarErro(erro);
      if (erro.codigo === "nao_encontrado") {
        gravar(CHAVE_ABRIR, null);
        e.aviso.mensagem = "Este pedido não existe ou foi excluído.";
      } else if (e.tela === "lista") e.aviso.pedido_id = id;
    }
    e.enviando = false;
    mudou();
  }

  function mostrarResumo(pedido, catalogo) {
    if (!temMudanca()) Object.assign(e, { form: null, original: null, edicao: null });
    Object.assign(e, { tela: "resumo", salvo: pedido, catalogoSalvo: catalogo, aviso: null, campos: {} });
  }

  /** O pedido em resumo tem mudanças que não foram salvas. */
  const rascunhoDoResumo = () => e.form?.pedido_id === e.salvo.id && temMudanca();

  /** Lê de novo sem travar a tela. Sem resposta, fica como está. */
  async function atualizarResumo() {
    const visto = e.salvo;
    const pedido = await chamar("GET", `pedidos/${visto.id}`).then(r => r.pedido, () => null);
    if (!pedido || e.tela !== "resumo" || e.salvo !== visto || e.enviando || JSON.stringify(pedido) === JSON.stringify(visto)) return;
    e.salvo = pedido;
    mudou();
  }

  /** Da edição ou de "Pedido salvo" para o resumo. O que mudou e não foi salvo continua no rascunho. */
  function verResumo() {
    if (e.enviando) return false;
    if (e.tela === "salvo") {
      Object.assign(e, { dia: "", busca: "", soPendentes: false }); // como em voltar()
      mostrarResumo(e.salvo, e.catalogoSalvo);
      mudou();
      return true;
    }
    mostrarResumo(e.original, e.catalogo);
    mudou();
    atualizarResumo();
    return true;
  }

  /** Do resumo para o formulário: o único caminho para mudar um pedido salvo. */
  async function editar() {
    if (e.tela !== "resumo" || e.enviando) return;
    if (rascunhoDoResumo()) return continuar();
    if (temMudanca() && await recusouTrocar()) return;
    abrirForm(formDoPedido(e.salvo, e.catalogoSalvo), e.salvo, e.catalogoSalvo);
    mudou();
  }

  function continuar() {
    gravar(CHAVE_ABRIR, null);
    Object.assign(e, { tela: e.edicao ? "cliente" : "form", aviso: null, salvo: null });
    mudou();
  }

  async function descartar() {
    if (e.enviando || !await confirmar("Descartar o rascunho?")) return;
    Object.assign(e, { form: null, original: null, edicao: null });
    mudou();
    // Um envio sem resposta pode ter gravado: mostra como ficou.
    if (e.tela === "resumo") await atualizarResumo();
  }

  async function recarregar() {
    if (e.tela === "resumo") return abrir(e.salvo.id);
    if (e.enviando || !await confirmar("Recarregar o pedido? O que você mudou aqui será perdido.")) return;
    return buscarPedido(e.form.pedido_id, "form");
  }

  /** Confere o pedido na API antes de perguntar: pagamento novo não muda a versão e precisa aparecer no aviso. */
  async function excluirPedido() {
    if (e.tela !== "resumo" || e.enviando) return;
    const { id, versao } = e.salvo;
    const caminho = `pedidos/${id}`;
    Object.assign(e, { enviando: true, aviso: null, campos: {} });
    mudou();
    const sair = mensagem => {
      e.pedidos = e.pedidos && e.pedidos.filter(p => p.id !== id);
      if (e.form?.pedido_id === id) Object.assign(e, { form: null, original: null, edicao: null });
      Object.assign(e, { tela: "lista", salvo: null, aviso: { codigo: "excluido_agora", mensagem } });
    };
    try {
      const { pedido } = await chamar("GET", caminho);
      e.salvo = pedido;
      if (pedido.versao !== versao) {
        e.aviso = { codigo: "conferir", mensagem: "Este pedido mudou desde que você abriu. Confira como ficou antes de cancelar." };
      } else {
        const nome = pedido.cliente?.nome ?? "sem cliente";
        const pago = pedido.pagamentos.length ? `\n\nATENÇÃO: devolva ao cliente os ${reais(pedido.pago_centavos)} já pagos.` : "";
        const nFeitos = pedido.itens.filter(i => i.status === "feito").length;
        const feitos = nFeitos ? `\n\n${nFeitos === 1 ? "1 ovo já feito vai" : `${nFeitos} ovos já feitos vão`} para a Pronta entrega.` : "";
        const nAFazer = pedido.itens.filter(i => i.status === "a_fazer").length;
        const aFazer = nAFazer ? `\n\n${nAFazer === 1 ? "1 ovo está “a fazer” e não vai" : `${nAFazer} ovos estão “a fazer” e não vão`} para a Pronta entrega. Se já estiver pronto, marque “Feito” antes.` : "";
        const perda = rascunhoDoResumo() ? "\n\nO que você mudou e não salvou também será perdido." : "";
        if (await confirmar(`Cancelar o pedido de ${nome}, no valor de ${reais(pedido.total_centavos)}?${feitos}${aFazer}${pago}${perda}`)) {
          await chamar("DELETE", `${caminho}?versao=${versao}`);
          sair(`Pedido de ${nome} cancelado.`);
        }
      }
    } catch (erro) {
      // Inclui a exclusão anterior cuja resposta se perdeu.
      if (erro.codigo === "nao_encontrado") sair("Este pedido já estava cancelado.");
      else {
        mostrarErro(erro);
        if (resultadoIncerto(erro)) {
          e.aviso = { codigo: "exclusao_incerta", mensagem: "Sem resposta. Não deu para confirmar o cancelamento. Toque em “Cancelar pedido” de novo para conferir." };
        }
      }
    }
    e.enviando = false;
    mudou();
    if (e.tela === "lista") await carregarLista();
  }

  // ── Cliente ──

  let esperaBusca, pedidoDeBusca = 0;

  function buscarClientes(texto, espera = esperaMs) {
    e.form.busca = texto;
    clearTimeout(esperaBusca);
    const vez = ++pedidoDeBusca; // uma resposta antiga não pode cobrir a nova
    const termo = termoDeBusca(texto);
    if (termo.length < 2) {
      e.clientes = { situacao: "parada", lista: [] };
      return mudou("clientes");
    }
    e.clientes = { situacao: "buscando", lista: e.clientes.lista };
    mudou("clientes");
    return new Promise(pronto => {
      esperaBusca = setTimeout(async () => {
        let resultado;
        try {
          resultado = { situacao: "pronta", lista: (await chamar("GET", `clientes?busca=${encodeURIComponent(termo)}`)).clientes };
        } catch (erro) {
          resultado = { situacao: "erro", lista: [], codigo: erro.codigo, mensagem: erro.message };
        }
        if (vez === pedidoDeBusca) { e.clientes = resultado; aoMudar("clientes"); }
        pronto();
      }, espera);
    });
  }

  /** Endereço e cidade do pedido seguem o cliente até serem digitados à mão. */
  function seguirCliente(c) {
    const f = e.form;
    if (!f.endereco_manual) f.endereco = c?.endereco ?? "";
    if (!f.cidade_manual) f.cidade = cidadeDaLista(c?.cidade);
  }

  function limparErrosDoCliente() {
    for (const c of Object.keys(e.campos)) if (/^cliente/.test(c)) delete e.campos[c];
    if (e.aviso?.codigo === "telefone_em_uso") e.aviso = null;
  }

  function usarCliente(c) {
    clearTimeout(esperaBusca);
    pedidoDeBusca++;
    Object.assign(e.form, { cliente: c, cliente_novo: null, busca: "" });
    e.clientes = { situacao: "parada", lista: [] };
    seguirCliente(c);
    limparErrosDoCliente();
    mudou();
  }

  function escolherCliente(id) {
    const c = e.clientes.lista.find(x => x.id === id);
    if (c) usarCliente(c);
  }

  function clienteNovo() {
    clearTimeout(esperaBusca);
    pedidoDeBusca++;
    const texto = e.form.busca.trim();
    const telefone = /\d/.test(texto) && /^[\d\s()+.-]+$/.test(texto);
    e.form.cliente_novo = { nome: telefone ? "" : texto, telefone: telefone ? mascaraTelefone(texto) : "", endereco: "", cidade: "" };
    e.form.cliente = null;
    seguirCliente(null);
    limparErrosDoCliente();
    mudou();
  }

  function trocarCliente() {
    Object.assign(e.form, { cliente: null, cliente_novo: null, busca: "" });
    e.clientes = { situacao: "parada", lista: [] };
    seguirCliente(null);
    limparErrosDoCliente();
    mudou();
  }

  async function usarClienteExistente() {
    const id = e.aviso?.cliente_id;
    if (!id || e.enviando) return;
    e.enviando = true;
    mudou();
    try {
      const { cliente } = await chamar("GET", `clientes/${id}`);
      // O endereço que acabou de ser digitado é mais recente que o do cadastro.
      if (textoOuNull(e.form.endereco)) e.form.endereco_manual = true;
      if (textoOuNull(e.form.cidade)) e.form.cidade_manual = true;
      e.aviso = null;
      usarCliente(cliente);
    } catch (erro) {
      mostrarErro(erro);
      e.aviso.cliente_id = id;
    }
    e.enviando = false;
    mudou();
  }

  // ── Correção do cadastro do cliente ──

  async function abrirCliente() {
    const id = e.form?.cliente?.id;
    if (!id || e.enviando) return;
    Object.assign(e, { enviando: true, aviso: null, campos: {} });
    mudou();
    try {
      const { cliente } = await chamar("GET", `clientes/${id}`);
      e.edicao = { original: cliente, campos: Object.fromEntries(CAMPOS_CLIENTE.map(c => [c, cliente[c] ?? ""])) };
      e.tela = "cliente";
    } catch (erro) { mostrarErro(erro); }
    e.enviando = false;
    mudou();
  }

  function sairDoCliente(aviso = null) {
    Object.assign(e, { tela: "form", edicao: null, aviso, campos: {} });
  }

  async function fecharCliente() {
    if (e.enviando) return false;
    if (montarAlteracaoCliente(e.edicao) && !await confirmar("Descartar o que você mudou no cadastro do cliente?")) return false;
    sairDoCliente();
    mudou();
    return true;
  }

  async function recarregarCliente() {
    if (e.enviando || !await confirmar("Recarregar o cadastro? O que você mudou aqui será perdido.")) return;
    return abrirCliente();
  }

  /** Leva o cadastro corrigido ao pedido aberto. O endereço de entrega só muda se ela quiser. */
  async function receberCliente(cliente, mudouEndereco) {
    const f = e.form;
    f.cliente = { ...f.cliente, ...cliente };
    if (e.original) e.original.cliente = f.cliente;
    const local = (endereco, cidade) => [endereco, cidade].map(textoOuNull).filter(Boolean).join(", ");
    const novo = local(cliente.endereco, cliente.cidade);
    const atual = local(f.endereco, f.cidade);
    const temEntrega = f.modalidade !== "retirada" || textoOuNull(f.endereco);
    if (!mudouEndereco || !temEntrega || novo === atual) return;
    if (await confirmar(`Usar o endereço novo também na entrega deste pedido?\n\nNo pedido: ${atual || "a combinar"}\nNo cadastro: ${novo || "vazio"}\n\nSe usar, salve o pedido depois.`)) {
      Object.assign(f, { endereco: cliente.endereco ?? "", cidade: cidadeDaLista(cliente.cidade) });
    }
  }

  async function salvarCliente() {
    const ed = e.edicao;
    if (!ed || e.enviando) return;
    const campos = validarCliente(ed);
    if (Object.keys(campos).length) return recusarCampos(campos);
    const corpo = montarAlteracaoCliente(ed);
    if (!corpo) { sairDoCliente(); return mudou(); }
    const caminho = `clientes/${ed.original.id}`;
    Object.assign(e, { enviando: true, aviso: null, campos: {} });
    mudou();
    let cliente;
    try {
      cliente = (await chamar("PATCH", caminho, corpo)).cliente;
    } catch (erro) {
      if (erro.codigo === "versao_desatualizada") {
        // Pode ser a nossa própria alteração, cuja resposta se perdeu.
        const atual = await chamar("GET", caminho).then(r => r.cliente, () => null);
        if (atual && !montarAlteracaoCliente(ed, atual)) cliente = atual;
      }
      if (!cliente) {
        mostrarErro(erro);
        if (erro.codigo === "telefone_em_uso") {
          const dono = await chamar("GET", `clientes/${erro.dados.cliente_id}`).then(r => r.cliente.nome, () => "outro cliente");
          e.campos = { telefone: `Este telefone já é de ${dono}.` };
          e.aviso = { codigo: "dados_invalidos", mensagem: "Outro cliente já tem este telefone. Confira o número." };
        }
      }
    }
    if (cliente) {
      sairDoCliente({ codigo: "cliente_salvo", mensagem: "Cadastro do cliente salvo." });
      await receberCliente(cliente, "endereco" in corpo || "cidade" in corpo);
    }
    e.enviando = false;
    mudou();
  }

  // ── Campos do pedido ──

  function escolher(campo, valor) {
    const f = e.form;
    // A taxa some na retirada, mas volta se o toque foi engano.
    if (campo === "modalidade" && valor !== f.modalidade) {
      if (valor === "retirada") Object.assign(f, { taxa: "", taxa_guardada: f.taxa });
      // Sem taxa ainda, entra a padrão da tela de Parâmetros.
      else f.taxa ||= f.taxa_guardada || (e.catalogo.taxa_entrega_centavos ? textoCentavos(e.catalogo.taxa_entrega_centavos) : "");
    }
    f[campo] = valor;
    delete e.campos[campo];
    mudou();
  }

  function escolherPagamento(campo, valor) {
    const pg = e.form.pagamento;
    pg[campo] = valor;
    if (campo === "tipo" && valor) {
      if (!pg.data_manual) pg.data = hoje();
      // Se ela cancelar e recomeçar depois de um envio sem resposta, a chave continua a mesma.
      if (e.form.pedido_id) pg.chave ??= chave();
    }
    for (const c of Object.keys(e.campos)) if (c.startsWith("pagamento")) delete e.campos[c];
    mudou();
  }

  /** O sinal padrão (50%, se não houver outro) sobre o total do pedido, sem passar do que falta. Centavo ímpar arredonda para cima. */
  function pagarSinal() {
    const { total, faltante } = totaisDoForm(e.form, e.original);
    const sinal = Math.min(Math.ceil(total * percentualDoSinal(e.catalogo) / 100), e.original ? Math.max(faltante, 0) : total);
    if (sinal > 0) return digitar("pagamento.valor", textoCentavos(sinal));
    e.campos["pagamentos.0.valor_centavos"] = total > 0 ? "Este pedido já está pago." : "Escolha os ovos antes, para saber o total.";
    mudou();
  }

  const acharItem = uid => e.form.itens.find(i => i.uid === uid);
  const itemOriginal = i => (i.id && e.original?.itens.find(o => o.id === i.id)) || null;

  function aplicarPreco(i) {
    if (i.preco_manual) return;
    const s = sugerirPreco(i, e.catalogo);
    i.preco = s === null ? "" : textoCentavos(s);
  }


  function mudarItem(uid, campo, valor) { mudarCampos(uid, { [campo]: valor }); }

  /** No meio a meio, a mesma lista marca até 2: tocar em um marcado desmarca, e um terceiro troca o segundo. */
  function mudarRecheio(uid, id) {
    const i = acharItem(uid);
    if (!i.meio) return mudarItem(uid, "recheio_id", id);
    const antes = [i.recheio_id, i.recheio2_id].filter(r => r != null);
    const [recheio_id = null, recheio2_id = null] = antes.includes(id) ? antes.filter(r => r !== id) : [...antes.slice(0, 1), id];
    mudarCampos(uid, { recheio_id, recheio2_id });
  }

  function mudarCampos(uid, novos) {
    const i = acharItem(uid);
    const n = e.form.itens.indexOf(i);
    Object.assign(i, novos);
    if (novos.meio === false) i.recheio2_id = null;
    seguirRecheio(i, novos, e.catalogo);
    aplicarPreco(i);
    if (i.docinhos !== undefined) delete e.campos[`itens.${n}.docinhos`];
    for (const campo of Object.keys(novos)) delete e.campos[`itens.${n}.${campo}`];
    if ("meio" in novos) for (const campo of ["recheio_id", "recheio2_id"]) delete e.campos[`itens.${n}.${campo}`];
    if (i.preco) delete e.campos[`itens.${n}.preco_centavos`];
    mudou();
  }

  const mudarDocinho = (uid, id, passo) => mudarCampos(uid, somarDocinho(acharItem(uid), id, passo, e.catalogo));
  const semDocinhos = uid => mudarCampos(uid, trocarDocinhos(acharItem(uid), {}, e.catalogo));

  function usarPrecoDaTabela(uid) {
    const i = acharItem(uid);
    const s = sugerirPreco(i, e.catalogo);
    if (s === null) return;
    i.preco = textoCentavos(s);
    if (!i.id) i.preco_manual = false;
    delete e.campos[`itens.${e.form.itens.indexOf(i)}.preco_centavos`];
    mudou();
  }

  /** As chaves de erro usam a posição do ovo; se a ordem muda, elas deixam de valer. */
  function limparErrosDosItens() {
    for (const c of Object.keys(e.campos)) if (c.startsWith("itens")) delete e.campos[c];
  }

  function adicionarItem() {
    const f = e.form;
    f.itens.forEach(i => { i.aberto = false; });
    f.itens.push(itemVazio(f.proximo_uid++));
    mudou();
  }

  function duplicarItem(uid) {
    const f = e.form;
    const i = acharItem(uid);
    limparErrosDosItens();
    const copia = { ...i, uid: f.proximo_uid++, id: null, aberto: true, preco_manual: lerCentavos(i.preco) !== sugerirPreco(i, e.catalogo) };
    f.itens.forEach(x => { x.aberto = false; });
    f.itens.splice(f.itens.indexOf(i) + 1, 0, copia);
    mudou();
  }

  async function removerItem(uid) {
    if (e.form.itens.length < 2 || !await confirmar("Remover este ovo?")) return;
    e.form.itens = e.form.itens.filter(i => i.uid !== uid);
    limparErrosDosItens();
    mudou();
  }

  function alternarItem(uid) { const i = acharItem(uid); i.aberto = !i.aberto; mudou(); }

  /** Grava na hora, como na Produção: a situação não faz parte do que o Salvar envia. */
  async function mudarSituacao(uid, status) {
    const i = acharItem(uid), antes = itemOriginal(i);
    if (!antes || e.enviando || antes.status === status) return;
    // Só a situação: se outra pessoa mudou o pedido, a versão antiga continua valendo para dar 409 ao salvar.
    const receber = pedido => {
      for (const o of e.original.itens) o.status = pedido.itens.find(x => x.id === o.id)?.status ?? o.status;
    };
    Object.assign(e, { enviando: true, aviso: null });
    mudou();
    try { receber((await chamar("PATCH", `itens/${i.id}`, { status, status_anterior: antes.status })).pedido); }
    catch (erro) {
      mostrarErro(erro);
      if (["versao_desatualizada", "nao_encontrado"].includes(erro.codigo)) {
        e.aviso = { codigo: "situacao_mudou", mensagem: "A situação deste ovo já tinha mudado em outro aparelho. Confira e toque de novo." };
        await chamar("GET", `pedidos/${e.form.pedido_id}`).then(r => receber(r.pedido), () => {});
      }
    }
    e.enviando = false;
    mudou();
  }

  /** Texto digitado. caminho: "endereco", "cliente_novo.nome", "pagamento.valor", "itens.<uid>.preco". */
  function digitar(caminho, valor) {
    const f = e.form;
    const [grupo, a] = caminho.split(".");
    let erro = caminho;
    if (grupo === "itens") {
      const i = acharItem(Number(a));
      i.preco = valor;
      // Apagar o preço de um ovo novo volta ao da tabela.
      i.preco_manual = !!i.id || !!valor.trim();
      aplicarPreco(i);
      erro = `itens.${f.itens.indexOf(i)}.preco_centavos`;
    } else if (grupo === "cliente_novo") {
      f.cliente_novo[a] = valor;
      seguirCliente(f.cliente_novo);
      erro = `cliente.${a}`;
    } else if (grupo === "edicao") {
      e.edicao.campos[a] = valor;
      erro = a;
    } else if (grupo === "pagamento") {
      f.pagamento[a] = valor;
      if (a === "data") f.pagamento.data_manual = true;
      erro = `pagamentos.0.${a === "valor" ? "valor_centavos" : a}`;
    } else {
      f[grupo] = valor;
      if (grupo === "endereco" || grupo === "cidade") f[`${grupo}_manual`] = true;
      erro = { endereco: "endereco_entrega", taxa: "taxa_entrega_centavos" }[grupo] ?? grupo;
    }
    delete e.campos[erro];
    mudou("campos");
  }

  /** Toque numa cidade: escolhe ou, se já era a escolhida, tira. `caminho` como em digitar(). */
  function escolherCidade(caminho, valor) {
    const [grupo, campo] = caminho.split(".");
    const atual = grupo === "edicao" ? e.edicao.campos[campo] : campo ? e.form[grupo][campo] : e.form[grupo];
    digitar(caminho, mesmaCidade(atual, valor) ? "" : valor);
    mudou();
  }

  // ── Salvar ──

  function concluir(pedido) {
    Object.assign(e, { tela: "salvo", salvo: pedido, catalogoSalvo: e.catalogo, daFila: !!e.form?.fila_id, form: null, original: null, aviso: null, campos: {} });
  }

  /**
   * O envio anterior tinha gravado, mas sem o que mudou depois. Abre a edição do pedido salvo com as
   * mudanças preenchidas; salvar de novo manda só a diferença, por PATCH.
   */
  function adotar(pedido) {
    const f = e.form;
    let mensagem = "Este pedido já tinha sido gravado, antes de a conexão cair ou em outra aba, sem as últimas mudanças. Elas continuam na tela: confira e salve de novo.";
    if (!mesmoCliente(f, pedido)) {
      const c = f.cliente_novo ?? f.cliente;
      mensagem += ` O cliente gravado foi ${pedido.cliente?.nome ?? "outro"} e não muda por aqui. Você tinha informado: ${[c.nome, c.telefone].filter(Boolean).join(", ")}.`;
    }
    // Pagamento diferente do gravado fica preenchido, para ser adicionado ou cancelado.
    const pg = f.pagamento.tipo ? montarPagamento(f, null) : null;
    const falta = totalDoForm(f) - pedido.pago_centavos;
    if (pg && (pedido.pagamentos.some(p => mesmoPagamento(p, pg)) || (f.pagamento.tipo === "total" && falta <= 0))) {
      f.pagamento = pagamentoVazio();
    } else if (pg) {
      f.pagamento.chave = chave();
      mensagem += " O pagamento preenchido ainda não foi gravado.";
    }
    Object.assign(f, {
      pedido_id: pedido.id, versao: pedido.versao, incerto: false,
      cliente: pedido.cliente, cliente_novo: null, itens: casarItens(f.itens, pedido.itens),
    });
    e.original = pedido;
    e.aviso = { codigo: "ja_gravado", mensagem };
  }

  /** O pedido desta chave foi gravado e depois excluído: só com um toque dela vira outro pedido. */
  function salvarComoNovo() {
    if (e.enviando || e.form.pedido_id) return;
    Object.assign(e.form, { chave_envio: chave(), incerto: false });
    return salvar();
  }

  async function salvar() {
    const f = e.form;
    if (!f || e.enviando) return;
    const campos = validar(f, e.original, e.catalogo);
    if (Object.keys(campos).length) return recusarCampos(campos);
    if (f.pedido_id && !f.incerto && !montarAlteracao(f, e.original, e.catalogo)) { concluir(e.original); return mudou(); }

    // Marcado antes de enviar: se a aba recarregar no meio, o rascunho sabe que pode já ter gravado.
    const incertoAntes = f.incerto;
    f.incerto = true;
    if (f.pedido_id) lembrarEnvio(incertoAntes);
    Object.assign(e, { enviando: true, aviso: null, campos: {} });
    mudou();
    try {
      if (f.pedido_id) concluir(await enviarAlteracao(incertoAntes));
      else {
        const { pedido } = await chamar("POST", "pedidos", montarCriacao(f, e.catalogo.temporada));
        // A chave pode já ter gravado outro conteúdo, num envio sem resposta ou em outra aba.
        if (jaGravado(f, pedido, e.catalogo)) concluir(pedido);
        else adotar(pedido);
      }
    } catch (erro) {
      if (!resultadoIncerto(erro)) f.incerto = incertoAntes;
      mostrarErro(erro);
      if (!f.pedido_id && erro.codigo === "nao_encontrado") {
        e.aviso = { codigo: "excluido", mensagem: "Este pedido já tinha sido gravado e depois foi excluído." };
      }
    }
    e.enviando = false;
    mudou();
  }

  /** Guarda como está a tela neste envio, para reconhecê-lo no pedido gravado se a resposta se perder. */
  function lembrarEnvio(incertoAntes) {
    const { enviados, ...tela } = e.form;
    e.form.enviados = [...(incertoAntes ? enviados : []), JSON.parse(JSON.stringify(tela))];
  }

  async function enviarAlteracao(incertoAntes) {
    const f = e.form;
    const caminho = `pedidos/${f.pedido_id}`;
    // Depois de um envio sem resposta, vai mesmo sem diferença: a versão diz se aquele envio entrou.
    const corpo = () => montarAlteracao(f, e.original, e.catalogo) ?? { versao: f.versao };
    try { return (await chamar("PATCH", caminho, corpo())).pedido; }
    catch (erro) {
      if (erro.codigo !== "versao_desatualizada" || !incertoAntes) throw erro;
      const { pedido } = await chamar("GET", caminho);
      if (!reconhecerEnvio(pedido)) throw erro;
      if (!montarAlteracao(f, pedido, e.catalogo)) return pedido;
      f.incerto = true;
      lembrarEnvio(false);
      guardar();
      return (await chamar("PATCH", caminho, corpo())).pedido;
    }
  }

  /**
   * O pedido gravado é exatamente o de um envio nosso cuja resposta se perdeu? Então a edição passa a partir
   * dele, com o que mudou na tela depois. Qualquer diferença é de outra pessoa: devolve false.
   */
  function reconhecerEnvio(pedido) {
    const f = e.form;
    const enviado = [f, ...f.enviados].find(x => jaGravado(x, pedido, e.catalogo));
    if (!enviado) return false;
    const ids = new Map(casarItens(enviado.itens, pedido.itens).map(i => [i.uid, i.id]));
    for (const i of f.itens) if (!i.id && ids.get(i.uid)) Object.assign(i, { id: ids.get(i.uid), preco_manual: true });
    Object.assign(f, { versao: pedido.versao, incerto: false, enviados: [] });
    e.original = pedido;
    receberPagamentos(pedido);
    return true;
  }

  // ── Pagamentos de pedido salvo ──

  /** Só os pagamentos: se outra pessoa mudou o pedido, a versão antiga continua valendo para dar 409. */
  function receberPagamentos(pedido) {
    const o = e.original;
    o.pagamentos = pedido.pagamentos;
    o.pago_centavos = pedido.pago_centavos;
    o.faltante_centavos = o.total_centavos - o.pago_centavos;

    // O pagamento da tela já está na lista: terminou, mesmo que a resposta dele tenha se perdido.
    const pg = e.form.pagamento;
    const gravado = pg.chave && pedido.pagamentos.find(p => p.chave_envio === pg.chave);
    if (!gravado) return;
    const valor = pg.tipo === "total" && pg.enviado?.tipo === "total" ? pg.enviado.valor_centavos : valorDoPagamento(e.form, o);
    const igual = !pg.tipo || mesmoPagamento(gravado, { valor_centavos: valor, metodo: pg.metodo, data: pg.data });
    e.form.pagamento = pagamentoVazio();
    if (igual) return;
    const como = [reais(gravado.valor_centavos), gravado.metodo, gravado.data && dataBr(gravado.data)].filter(Boolean).join(" · ");
    e.aviso = {
      codigo: "pagamento_ja_gravado",
      mensagem: `Este pagamento já tinha sido gravado antes da última mudança: ${como}. Se estiver errado, remova da lista e adicione de novo.`,
    };
  }

  /** "Tudo que falta" vale pelo pedido de agora, não pelo de quando a tela abriu. Devolve o valor, ou null para parar. */
  async function conferirFaltante(caminho, esperado) {
    const { pedido } = await chamar("GET", caminho);
    receberPagamentos(pedido);
    if (!e.form.pagamento.tipo) return null; // era o nosso, que já tinha entrado
    const falta = pedido.faltante_centavos;
    if (falta === esperado) return falta;
    if (falta <= 0) {
      e.form.pagamento = pagamentoVazio();
      e.aviso = { codigo: "conferir", mensagem: "Este pedido já está todo pago. Confira a lista de pagamentos." };
      return null;
    }
    return await confirmar(`Este pedido mudou desde que você abriu.\n\nPago agora: ${reais(pedido.pago_centavos)}\nFalta agora: ${reais(falta)}\n\nRegistrar um pagamento de ${reais(falta)}?`)
      ? falta : null;
  }

  async function adicionarPagamento() {
    const f = e.form;
    if (!f?.pedido_id || e.enviando) return;
    const campos = validarPagamento(f, e.original);
    if (Object.keys(campos).length) return recusarCampos(campos);
    const pg = f.pagamento;
    const corpo = { chave_envio: pg.chave, ...montarPagamento(f, e.original) };
    const caminho = `pedidos/${f.pedido_id}`;
    const incertoAntes = pg.incerto;
    Object.assign(e, { enviando: true, aviso: null, campos: {} });
    mudou();
    try {
      if (pg.tipo === "total") corpo.valor_centavos = await conferirFaltante(caminho, corpo.valor_centavos);
      if (corpo.valor_centavos !== null) {
        Object.assign(pg, { incerto: true, enviado: { tipo: pg.tipo, valor_centavos: corpo.valor_centavos } });
        guardar();
        receberPagamentos((await chamar("POST", `${caminho}/pagamentos`, corpo)).pedido);
      }
    } catch (erro) {
      if (!resultadoIncerto(erro)) pg.incerto = incertoAntes;
      if (erro.codigo !== "nao_encontrado" || !await pagamentoRemovido(caminho)) {
        mostrarErro(erro);
        e.campos = Object.fromEntries(Object.entries(e.campos).map(([c, m]) => [`pagamentos.0.${c}`, m]));
      }
    }
    e.enviando = false;
    mudou();
  }

  /** 404 com o pedido de pé: esta chave já gravou um pagamento, que foi removido. Só outro toque lança de novo. */
  async function pagamentoRemovido(caminho) {
    const pedido = await chamar("GET", caminho).then(r => r.pedido, () => null);
    if (!pedido) return false;
    receberPagamentos(pedido);
    Object.assign(e.form.pagamento, { chave: chave(), incerto: false, enviado: null });
    e.aviso = {
      codigo: "pagamento_removido",
      mensagem: "Este pagamento já tinha sido gravado e depois foi removido. Para lançar outro, toque em “Adicionar pagamento”.",
    };
    return true;
  }

  async function removerPagamento(id) {
    if (e.enviando || !await confirmar("Remover este pagamento?")) return;
    Object.assign(e, { enviando: true, aviso: null });
    mudou();
    try {
      let pedido;
      try { pedido = (await chamar("DELETE", `pagamentos/${id}`)).pedido; }
      catch (erro) {
        // Já removido, talvez por um toque anterior cuja resposta se perdeu.
        if (erro.codigo !== "nao_encontrado") throw erro;
        pedido = (await chamar("GET", `pedidos/${e.form.pedido_id}`)).pedido;
      }
      receberPagamentos(pedido);
    } catch (erro) { mostrarErro(erro); }
    e.enviando = false;
    mudou();
  }

  return {
    estado: e, itemOriginal, temMudanca, rascunhoDoResumo,
    carregarInicio, carregarLista, voltar, novo, abrir, verResumo, editar, continuar, descartar, recarregar, excluirPedido,
    conferirAba, usarOutraAba, ficarComEste, voltouAoApp,
    abrirCliente, fecharCliente, recarregarCliente, salvarCliente,
    buscarClientes, escolherCliente, clienteNovo, trocarCliente, usarClienteExistente,
    escolher, escolherPagamento, escolherCidade, pagarSinal, digitar,
    mudarSituacao, mudarItem, mudarRecheio, mudarDocinho, semDocinhos, usarPrecoDaTabela, adicionarItem, duplicarItem, removerItem, alternarItem,
    salvar, salvarComoNovo, adicionarPagamento, removerPagamento,
  };
}

// ── 3. HTML ──────────────────────────────────────────────────────────────────

/** Botão com id estável, para o foco voltar a ele depois de redesenhar. */
function htmlBotao(acao, texto, { valor, campo, uid, marcado, classe = "", rotulo, desligado, desenhoDepois } = {}) {
  const id = ["b", acao, uid, campo, valor].filter(v => v !== undefined).join("-").replace(/[^\w-]/g, "_");
  const dado = (nome, v) => (v === undefined ? "" : ` data-${nome}="${escapeHtml(v)}"`);
  return `<button type="button" id="${id}" class="${classe}" data-acao="${acao}"${dado("valor", valor)}${dado("campo", campo)}${dado("uid", uid)}` +
    `${marcado === undefined ? "" : ` aria-pressed="${!!marcado}"`}${rotulo ? ` aria-label="${escapeHtml(rotulo)}"` : ""}${desligado ? " disabled" : ""}>${escapeHtml(texto)}${desenhoDepois ? icone(desenhoDepois) : ""}</button>`;
}

/** Chave de liga e desliga. */
const htmlInterruptor = (acao, texto, { uid, campo, ligado }) =>
  `<button type="button" id="b-${acao}-${uid}-${campo}" class="interruptor" role="switch" aria-checked="${!!ligado}" data-acao="${acao}" data-campo="${campo}" data-uid="${uid}"><i></i>${escapeHtml(texto)}</button>`;

/** Botão só com desenho, para a barra do topo. */
const htmlBotaoTopo = (acao, desenho, rotulo, desligado = false) =>
  `<button type="button" id="b-${acao}" class="icone" data-acao="${acao}" aria-label="${rotulo}"${desligado ? " disabled" : ""}>${icone(desenho)}</button>`;

const idErro = campo => `erro-${campo.replace(/\W/g, "-")}`;
const htmlErro = (campos, campo) => `<span class="cad-erro" id="${idErro(campo)}" data-erro="${campo}">${escapeHtml(campos[campo] ?? "")}</span>`;

function htmlGrupo(rotulo, campos, campoErro, botoes, extra = "", chave = "") {
  const id = `rotulo-${campoErro.replace(/\W/g, "-")}`;
  return `<div class="cad-campo" role="group" aria-labelledby="${id}" aria-describedby="${idErro(campoErro)}">
    <div class="cad-chaves"><span class="cad-rotulo" id="${id}">${escapeHtml(rotulo)}</span>${chave}</div><div class="cad-opcoes">${botoes.join("")}</div>${extra}${htmlErro(campos, campoErro)}</div>`;
}

function htmlCampo(rotulo, campos, campoErro, caminho, valor, atributos = "", extra = "", botao = "") {
  const id = `campo-${caminho.replace(/\W/g, "-")}`;
  const comum = `id="${id}" data-campo="${caminho}" aria-describedby="${idErro(campoErro)}"${campos[campoErro] ? ' aria-invalid="true"' : ""} ${atributos}`;
  const controle = /(^|\.)observacao$/.test(caminho)
    ? `<textarea rows="2" ${comum}>${escapeHtml(valor)}</textarea>`
    : `<input ${comum} value="${escapeHtml(valor ?? "")}">`;
  return `<div class="cad-campo"><label class="cad-rotulo" for="${id}">${escapeHtml(rotulo)}</label>${botao ? `<div class="cad-com-botao">${controle}${botao}</div>` : controle}${extra}${htmlErro(campos, campoErro)}</div>`;
}

/** Uma das cidades atendidas. A de um registro antigo que não está na lista (`antiga`) continua à mão. */
function htmlCidade(rotulo, campos, campoErro, caminho, valor, antiga) {
  const deFora = [...new Set([valor, antiga].map(textoOuNull))].filter(c => c && !cidadeDaLista(c));
  return htmlGrupo(rotulo, campos, campoErro, [...CIDADES, ...deFora].map(c =>
    htmlBotao("escolherCidade", c, { campo: caminho, valor: c, marcado: mesmaCidade(c, valor) })));
}

const htmlEntrar = () => htmlBotao("entrar", "Entrar de novo", { classe: "largo" });

function htmlAviso(e) {
  const a = e.aviso;
  if (!a) return "";
  const acao = {
    nao_autenticado: htmlEntrar,
    versao_desatualizada: () => (e.tela === "cliente"
      ? htmlBotao("recarregarCliente", "Recarregar o cadastro", { classe: "largo" })
      : htmlBotao("recarregar", "Recarregar o pedido", { classe: "largo" })),
    excluido: () => htmlBotao("salvarComoNovo", "Salvar como pedido novo", { classe: "largo" }),
    telefone_em_uso: () => (a.cliente_id ? htmlBotao("usarClienteExistente", "Usar o cliente existente", { classe: "largo" }) : ""),
  }[a.codigo]?.() ?? (a.pedido_id ? htmlBotao("abrir", "Tentar abrir de novo", { valor: a.pedido_id, classe: "largo" }) : "");
  const complemento = !e.form ? "" : {
    sem_conexao: " O que você preencheu está guardado.",
    nao_autenticado: " O que você preencheu está guardado.",
  }[a.codigo] ?? "";
  return `<div class="cad-aviso" role="alert">${escapeHtml(a.mensagem + complemento)}${acao}</div>`;
}

/** Vale para os rascunhos de pedido e de gasto. A página atualiza #outra-aba sem redesenhar o resto. */
function htmlOutraAba(e) {
  if (!e.outraAba) return "";
  const [mensagem, usar, ficar] = e.outraAba === "mudou"
    ? ["Há outro rascunho em outra aba. O desta tela não está sendo guardado.", "Usar o da outra aba", "Guardar este no lugar"]
    : ["Este rascunho foi salvo, descartado ou venceu em outra aba. O desta tela não está sendo guardado.", "Sair deste rascunho", "Continuar com este"];
  return `<div class="cad-aviso" role="alert">${escapeHtml(mensagem)}${htmlBotao("usarOutraAba", usar, { classe: "largo" })}${htmlBotao("ficarComEste", ficar, { classe: "largo" })}</div>`;
}
const htmlLugarOutraAba = e => `<div id="outra-aba" data-estado="${e.outraAba ?? ""}">${htmlOutraAba(e)}</div>`;

function htmlCartao(p) {
  const pendencias = p.pendencias.map(c => NOME_PENDENCIA[c] ?? c).join(", ");
  const quando = [p.turno, p.modalidade === "entrega" ? "Entrega" : "Retirada"].filter(Boolean).join(" · ");
  const n = p.itens.length;
  return `<button type="button" class="cad-cartao" id="pedido-${Number(p.id)}" data-acao="abrir" data-valor="${Number(p.id)}">
    <span><strong>${etiquetaPedido(p.numero)} ${escapeHtml(p.cliente?.nome ?? "Sem cliente")}</strong><strong class="valor">${escapeHtml(reais(p.total_centavos))}</strong></span>
    <span class="menor"><span>${prender(`${escapeHtml(quando)} · ${n} ${n === 1 ? "ovo" : "ovos"} · ${situacaoDoPedido(p.itens)}`)}</span>${p.faltante_centavos > 0 ? `<span class="valor cad-falta">Falta ${escapeHtml(reais(p.faltante_centavos))}</span>` : '<span class="pago">Pago</span>'}</span>
    ${pendencias ? `<span class="menor"><span class="cad-pendente">A combinar: ${escapeHtml(pendencias)}</span></span>` : ""}</button>`;
}

const pedidosDaLista = e => filtrarPedidos(e.pedidos, e.busca, e.soPendentes, e.dia);

function htmlFiltroDia(e) {
  const dias = new Map();
  for (const p of e.pedidos ?? []) dias.set(p.dia_entrega, (dias.get(p.dia_entrega) ?? 0) + 1);
  return htmlEscolhaDia({ dias: [...dias].map(([dia, quantidade]) => ({ dia, quantidade })), escolhido: e.dia, unidade: ["pedido", "pedidos"], todos: true });
}

/** Acompanham os filtros: mostram o total do que está na lista. */
function htmlNumeros(e) {
  if (!e.pedidos) return "";
  const n = numerosDosPedidos(pedidosDaLista(e));
  const numero = (nome, valor, classe = "") => `<div><dt>${nome}</dt><dd class="${classe}">${escapeHtml(valor)}</dd></div>`;
  const recebido = n.total > 0 ? Math.min(n.receber > 0 ? 99 : 100, Math.round((n.total - n.receber) / n.total * 100)) : null; // 100% só com tudo pago
  const barra = recebido === null ? "" : `<div class="cad-recebido"><div aria-hidden="true"><i style="width:${recebido}%"></i></div><span>${recebido}% recebido</span></div>`;
  return `<div class="cad-resumo"><dl>${numero("Pedidos", n.pedidos)}${numero("Ovos", n.ovos)}${numero("Vendido", reais(n.total))}${numero("A receber", reais(n.receber), n.receber ? "cad-falta" : "")}</dl>${barra}</div>`;
}

function htmlItensDaLista(e) {
  let html = "";
  if (e.erroLista) {
    html += `<div class="cad-aviso" role="alert">${escapeHtml(e.erroLista.mensagem)}${e.erroLista.codigo === "nao_autenticado" ? htmlEntrar() : htmlBotao("atualizar", "Tentar de novo", { classe: "largo" })}</div>`;
  }
  if (!e.pedidos) return html + (e.carregandoLista ? '<p class="cad-vazio" role="status">Carregando pedidos…</p>' : "");
  const lista = pedidosDaLista(e);
  const dias = new Map();
  for (const p of lista) dias.set(p.dia_entrega, [...(dias.get(p.dia_entrega) ?? []), p]);
  const grupos = [...dias].map(([dia, pedidos]) =>
    `<h2>${dia ? dataBr(dia) : "Sem dia combinado"} <span>${pedidos.length} ${pedidos.length === 1 ? "pedido" : "pedidos"}</span></h2>${pedidos.map(htmlCartao).join("")}`);
  return html + (grupos.join("") ||
    `<p class="cad-vazio">${e.pedidos.length ? "Nenhum pedido encontrado." : "Nenhum pedido nesta temporada ainda."}</p>`);
}

function htmlLista(e) {
  const f = e.form;
  const nome = f?.cliente?.nome ?? textoOuNull(f?.cliente_novo?.nome) ?? "sem cliente";
  return `<header class="topo">${menu("cadastro")}<h1>Pedidos</h1>
      ${htmlBotaoTopo("atualizar", "atualizar", "Atualizar lista")}</header>
    <main class="cad-corpo"${e.enviando ? " inert" : ""}>${htmlLugarOutraAba(e)}${htmlAviso(e)}
      <div id="numeros">${htmlNumeros(e)}</div>
      ${f ? `<section class="cad-rascunho"><h2>Rascunho: ${escapeHtml(nome)}</h2><div>${htmlBotao("continuar", "Continuar rascunho")}${htmlBotao("descartar", "Descartar", { classe: "perigo" })}</div></section>` : ""}
      <div class="cad-filtros cad-filtros-pedidos">${htmlBotao("novo", "+ Novo pedido", { classe: "principal" })}
      <div id="filtro-dia">${htmlFiltroDia(e)}</div>
      <button type="button" id="b-pendentes" class="interruptor moldura" role="switch" aria-checked="${e.soPendentes}" data-acao="pendentes">Pendentes<i></i></button>
      <input type="search" id="busca-lista" aria-label="Buscar pedido por nome ou número" placeholder="Nome ou número" autocomplete="off" value="${escapeHtml(e.busca)}"></div>
      <div id="lista-pedidos">${htmlItensDaLista(e)}</div></main>`;
}

function htmlClientes(e) {
  const c = e.clientes;
  if (c.situacao === "erro") {
    return `<p class="cad-dica" role="alert">${escapeHtml(c.mensagem)}</p>${c.codigo === "nao_autenticado" ? htmlEntrar() : htmlBotao("buscarDeNovo", "Buscar de novo", { classe: "largo" })}`;
  }
  const lista = c.lista.map(x => `<button type="button" class="cad-cartao" id="cliente-${Number(x.id)}" data-acao="escolherCliente" data-valor="${Number(x.id)}">
    <strong>${escapeHtml(x.nome)}</strong><span class="menor">${escapeHtml([x.telefone && mostrarTelefone(x.telefone), x.cidade].filter(Boolean).join(" · ") || "Sem telefone")}</span></button>`).join("");
  const situacao = { buscando: "Buscando…", pronta: c.lista.length ? "" : "Nenhum cliente encontrado." }[c.situacao] ?? "";
  return (situacao ? `<p class="cad-dica" role="status">${situacao}</p>` : "") + lista;
}

const ATRIBUTOS_TELEFONE = 'type="tel" inputmode="tel" placeholder="(00) 00000-0000"';

function htmlSecaoCliente(e) {
  const f = e.form;
  let corpo;
  if (f.pedido_id || f.cliente) {
    const c = f.cliente;
    corpo = `<div class="cad-lado"><div><strong>${escapeHtml(c?.nome ?? "Sem cliente")}</strong>
      <p class="cad-dica">${escapeHtml(c?.telefone ? mostrarTelefone(c.telefone) : "Sem telefone")}</p></div>${f.pedido_id ? "" : htmlBotao("trocarCliente", "Trocar")}</div>${htmlErro(e.campos, "cliente_id")}
      ${c?.id ? `<div class="cad-campo">${htmlBotao("abrirCliente", "Corrigir cadastro", { classe: "largo", rotulo: "Corrigir cadastro do cliente" })}</div>` : ""}`;
  } else if (f.cliente_novo) {
    const n = f.cliente_novo;
    corpo = '<div class="cad-pares">' + htmlCampo("Nome", e.campos, "cliente.nome", "cliente_novo.nome", n.nome, 'autocomplete="off" autocapitalize="words"') +
      htmlCampo("Telefone com DDD (opcional)", e.campos, "cliente.telefone", "cliente_novo.telefone", n.telefone, `${ATRIBUTOS_TELEFONE} autocomplete="off"`) +
      htmlCampo("Endereço (opcional)", e.campos, "cliente.endereco", "cliente_novo.endereco", n.endereco, 'autocomplete="off"') +
      htmlCidade("Cidade (opcional)", e.campos, "cliente.cidade", "cliente_novo.cidade", n.cidade) +
      `</div><div class="cad-campo">${htmlBotao("trocarCliente", "Buscar cliente já cadastrado", { classe: "largo" })}</div>`;
  } else {
    corpo = `<label class="cad-rotulo" for="busca-cliente">Buscar por nome ou telefone</label>
      <input type="search" id="busca-cliente" autocomplete="off" aria-describedby="${idErro("cliente_id")}"${e.campos.cliente_id ? ' aria-invalid="true"' : ""} value="${escapeHtml(f.busca)}">
      ${htmlErro(e.campos, "cliente_id")}<div id="clientes" class="cad-campo">${htmlClientes(e)}</div>
      ${htmlBotao("clienteNovo", "+ Cliente novo", { classe: "largo" })}`;
  }
  return `<section><h2>Cliente${f.cliente_novo ? " novo" : ""}</h2>${corpo}</section>`;
}

function htmlSecaoEntrega(e) {
  const f = e.form;
  const quantidade = new Map();
  for (const p of e.pedidos ?? []) if (p.dia_entrega) quantidade.set(p.dia_entrega, (quantidade.get(p.dia_entrega) ?? 0) + 1);
  const combinar = (campo, marcado) => htmlBotao("escolher", "A combinar", { campo, valor: "", marcado });
  const modo = (valor, texto) => htmlBotao("escolher", texto, { campo: "modalidade", valor, marcado: f.modalidade === valor });
  const entrega = f.modalidade === "entrega";
  return `<section><h2>Entrega</h2>
    <div class="cad-campo"><span class="cad-rotulo">Dia</span>${htmlEscolhaDia({
      dias: [...quantidade].map(([dia, n]) => ({ dia, quantidade: n })), escolhido: f.dia_entrega === null ? "sem" : f.dia_entrega, unidade: ["pedido", "pedidos"],
      livre: { titulo: "Dia da entrega", mes: e.catalogo.data_pascoa.slice(0, 7), destaque: diasDaSemanaSanta(e.catalogo.data_pascoa) },
      atributos: `aria-describedby="${idErro("dia_entrega")}"`,
    })}${htmlErro(e.campos, "dia_entrega")}</div>
    ${htmlGrupo("Turno", e.campos, "turno", [combinar("turno", f.turno === null), ...TURNOS.map(t => htmlBotao("escolher", t, { campo: "turno", valor: t, marcado: f.turno === t }))])}
    ${htmlGrupo("Como recebe", e.campos, "modalidade", [modo("entrega", "Entrega"), modo("retirada", "Retirada")])}
    <div class="cad-parte" id="parte-entrega" data-parte>${entrega ? '<div class="cad-pares">' + htmlCampo("Endereço de entrega", e.campos, "endereco_entrega", "endereco", f.endereco, 'placeholder="A combinar" autocomplete="off"') +
      htmlCidade("Cidade", e.campos, "cidade", "cidade", f.cidade, e.original?.cidade) + "</div>" : ""}${entrega || f.taxa ? htmlCampo("Taxa de entrega (opcional)", e.campos, "taxa_entrega_centavos", "taxa", f.taxa, 'inputmode="decimal" placeholder="0,00" autocomplete="off"') : ""}</div>
    ${htmlCampo("Observação (opcional)", e.campos, "observacao", "observacao", f.observacao, "", '<p class="cad-dica">Só para uso interno: não vai na mensagem do WhatsApp.</p>')}</section>`;
}

function htmlDicaPreco(i, original, catalogo) {
  const s = precoASugerir(i, original, catalogo);
  if (s !== null) return htmlBotao("usarPreco", `Usar preço da tabela: ${reais(s)}`, { uid: i.uid });
  return i.tipo_ovo && i.recheio_id && !i.preco && sugerirPreco(i, catalogo) === null ? "Sem preço na tabela. Digite o valor." : "";
}

/** Recolhida, mostra só o resumo. Aberta, um contador por docinho. */
function htmlDocinhos(e, i, campoErro) {
  const cat = e.catalogo, padrao = docinhosPadrao(i, cat), aberta = i.docinhos_aberto || !!e.campos[campoErro];
  const total = Object.values(i.docinhos ?? {}).reduce((s, n) => s + n, 0);
  const resumo = i.docinhos !== undefined ? textoDocinhos(cat, i) || "Sem docinhos"
    : i.tipo_ovo && i.recheio_id ? "Escolha as quantidades" : "Vêm com o tipo e o recheio";
  const linha = ({ id, nome }) => {
    const q = i.docinhos?.[id] ?? 0;
    return `<div class="cad-docinho${q ? " tem" : ""}" role="group" aria-label="${escapeHtml(nome)}"><span>${escapeHtml(nome)}</span>
      ${htmlBotao("mudarDocinho", "−", { uid: i.uid, campo: -1, valor: id, rotulo: `Menos ${nome}`, desligado: q <= 0 })}<output aria-live="polite">${q}</output>
      ${htmlBotao("mudarDocinho", "+", { uid: i.uid, campo: 1, valor: id, rotulo: `Mais ${nome}`, desligado: q >= MAXIMO_DE_DOCINHOS })}</div>`;
  };
  const acoes = [
    i.docinhos === undefined || total ? htmlBotao("semDocinhos", "Sem docinhos", { uid: i.uid }) : "",
    i.docinhos_manual && padrao ? htmlBotao("docinhosPadrao", "Usar o padrão do recheio", { uid: i.uid }) : "",
  ].join("");
  return `<div class="cad-campo cad-docinhos" role="group" aria-label="Docinhos" aria-describedby="${idErro(campoErro)}">
    <button type="button" id="b-ligarItem-${i.uid}-docinhos_aberto" class="cad-docinhos-topo" data-acao="ligarItem" data-campo="docinhos_aberto" data-uid="${i.uid}" aria-expanded="${aberta}">
      <span><span class="cad-rotulo">Docinhos${i.docinhos_manual && padrao ? " · mudado à mão" : ""}</span>${escapeHtml(resumo)}</span><span class="seta">${icone("avancar")}</span></button>
    ${aberta ? `<div class="cad-docinhos-lista">${(cat.docinho_unidades ?? []).map(linha).join("")}</div>${acoes && `<div class="cad-ovo-acoes">${acoes}</div>`}` : ""}
    ${htmlErro(e.campos, campoErro)}</div>`;
}

/** `acoes`: Duplicar e Remover. A tela Pronta entrega usa o mesmo formulário, sem elas. */
function htmlItem(e, i, n, original, acoes = true) {
  const cat = e.catalogo;
  const campo = c => `itens.${n}.${c}`;
  const total = e.form.itens.length;
  const preco = lerCentavos(i.preco);
  const titulo = `<button type="button" class="cad-ovo-titulo" id="ovo-${i.uid}" data-acao="alternarItem" data-uid="${i.uid}" aria-expanded="${i.aberto}">
    <span>Ovo ${n + 1}<span class="resumo">${prender(escapeHtml(resumoDoItem(i, cat)))}</span></span><span>${preco === null || Number.isNaN(preco) ? "" : escapeHtml(reais(preco))}<span class="seta">${icone("avancar")}</span></span></button>`;
  // Só ovo salvo tem situação. Fica à vista mesmo com o ovo fechado.
  const situacao = i.id && original ? `<div class="cad-situacao" role="group" aria-label="Situação do ovo ${n + 1}">${SITUACOES.map(([valor, nome]) =>
    htmlBotao("mudarSituacao", nome, { uid: i.uid, valor, marcado: original.status === valor })).join("")}</div>` : "";
  if (!i.aberto) return `<div class="cad-ovo">${titulo}${situacao}</div>`;
  const campoPreco = htmlCampo("Preço (R$)", e.campos, campo("preco_centavos"), `itens.${i.uid}.preco`, i.preco, 'inputmode="decimal" autocomplete="off"', `<div class="cad-dica" id="dica-preco-${i.uid}">${htmlDicaPreco(i, original, cat)}</div>`);
  const remover = total > 1 ? htmlBotao("removerItem", "Remover", { uid: i.uid, classe: "perigo", rotulo: `Remover ovo ${n + 1}` }) : "";
  const observacao = i.observacao ? `<p class="cad-dica">Observação do ovo: ${escapeHtml(i.observacao)}</p>` : "";
  if (ovoJaPronto(i)) {
    return `<div class="cad-ovo">${titulo}<p class="cad-dica">Ovo já pronto, da Pronta entrega: só o preço muda.</p>${campoPreco}${observacao}${remover && `<div class="cad-ovo-acoes">${remover}</div>`}</div>`;
  }

  const opcoes = (grupo, c) => {
    const botao = (id, nome) => htmlBotao("mudarItem", nome, { uid: i.uid, campo: c, valor: id ?? "", marcado: i[c] === id });
    const lista = cat[grupo].map(o => botao(o.id, o.nome));
    // Opção que saiu do catálogo continua visível e marcada. A salva fica à mão mesmo depois de trocar.
    for (const id of new Set([i[c], original?.[c]])) {
      if (id != null && !acharOpcao(cat, grupo, id)) lista.push(botao(id, nomeOpcao(cat, grupo, id)));
    }
    return lista;
  };
  // Uma lista só para os dois recheios. Os que saíram do catálogo continuam à mão, como em opcoes().
  const marcados = [i.recheio_id, i.recheio2_id].filter(id => id != null);
  const deFora = [...marcados, original?.recheio_id, original?.recheio2_id].filter(id => id != null && !acharOpcao(cat, "recheios", id));
  const recheios = [...cat.recheios.map(o => o.id), ...new Set(deFora)].map(id =>
    htmlBotao("mudarRecheio", nomeOpcao(cat, "recheios", id), { uid: i.uid, valor: id, marcado: marcados.includes(id) }));
  const embalagem = (valor, nome) => htmlBotao("mudarItem", nome, { uid: i.uid, campo: "infantil", valor, marcado: i.infantil === valor });
  return `<div class="cad-ovo">${titulo}${situacao}
    <div class="cad-pares tres">${htmlGrupo("Embalagem", e.campos, campo("infantil"), [embalagem(1, "Infantil"), embalagem(0, "Normal")])}
    ${htmlGrupo("Tipo", e.campos, campo("tipo_ovo"), TIPOS_OVO.map(t => htmlBotao("mudarItem", t, { uid: i.uid, campo: "tipo_ovo", valor: t, marcado: i.tipo_ovo === t })))}
    ${htmlGrupo("Chocolate", e.campos, campo("chocolate_id"), opcoes("chocolates", "chocolate_id"))}</div>
    ${htmlGrupo("Casca", e.campos, campo("casca_id"), opcoes("cascas", "casca_id"))}
    ${htmlGrupo(i.meio ? `${marcados.length} de 2 recheios` : "Recheio", e.campos, campo("recheio_id"), recheios, htmlErro(e.campos, campo("recheio2_id")),
      htmlInterruptor("ligarItem", "Meio a meio", { uid: i.uid, campo: "meio", ligado: i.meio }))}
    ${htmlDocinhos(e, i, campo("docinhos"))}
    ${campoPreco}${observacao}
    ${acoes ? `<div class="cad-ovo-acoes">${htmlBotao("duplicarItem", "Duplicar", { uid: i.uid, rotulo: `Duplicar ovo ${n + 1}` })}${remover}</div>` : ""}</div>`;
}

const percentualDoSinal = catalogo => catalogo.sinal_percentual ?? 50;

function htmlSecaoPagamento(e) {
  const f = e.form, p = f.pagamento, o = e.original;
  const tipo = (valor, texto) => htmlBotao("escolherPagamento", texto, { campo: "tipo", valor, marcado: p.tipo === (valor || null) });
  const salvos = (o?.pagamentos ?? []).map(g => `<div class="cad-pagamento"><span>${escapeHtml([reais(g.valor_centavos), g.metodo, g.data && dataBr(g.data)].filter(Boolean).join(" · "))}</span>
    ${htmlBotao("removerPagamento", "Remover", { valor: g.id, classe: "perigo", rotulo: `Remover pagamento de ${reais(g.valor_centavos)}` })}</div>`).join("");
  return `<section><h2>Pagamento</h2>${salvos}
    ${htmlGrupo(o ? "Adicionar pagamento" : "Já pagou?", e.campos, "pagamento", o
      ? [tipo("", "Nenhum"), tipo("sinal", "Outro valor"), tipo("total", "Tudo que falta")]
      : [tipo("", "Ainda não"), tipo("sinal", "Sinal"), tipo("total", "Total")])}
    <div class="cad-parte" id="parte-valor" data-parte>${p.tipo === "sinal" ? htmlCampo("Valor (R$)", e.campos, "pagamentos.0.valor_centavos", "pagamento.valor", p.valor, 'inputmode="decimal" autocomplete="off"', "",
      htmlBotao("pagarSinal", `${percentualDoSinal(e.catalogo)}%`, { rotulo: `Preencher com ${percentualDoSinal(e.catalogo)}% do total` })) : ""}</div>
    ${p.tipo === "total" ? htmlErro(e.campos, "pagamentos.0.valor_centavos") : ""}
    <div class="cad-parte" id="parte-metodo" data-parte>${p.tipo ? htmlGrupo("Método", e.campos, "pagamentos.0.metodo", METODOS.map(m => htmlBotao("escolherPagamento", m, { campo: "metodo", valor: m, marcado: p.metodo === m }))) +
      `<div class="cad-campo"><span class="cad-rotulo">Data do pagamento</span>${htmlEscolhaDia({
        id: "data-pagamento", escolhido: p.data || undefined, unidade: ["pagamento", "pagamentos"],
        livre: { titulo: "Data do pagamento", mes: hojeEmSaoPaulo().slice(0, 7), destaque: [], ate: hojeEmSaoPaulo() },
        atributos: `aria-describedby="${idErro("pagamentos.0.data")}"`,
      })}${htmlErro(e.campos, "pagamentos.0.data")}</div>` : ""}${p.tipo && o ? `<div class="cad-campo">${htmlBotao("adicionarPagamento", "Adicionar pagamento", { classe: "largo" })}</div>` : ""}</div></section>`;
}

function htmlBlocosTotais(total, pago, faltante) {
  const bloco = (nome, v, classe = "") => `<span>${nome}<strong class="${classe}">${escapeHtml(reais(v))}</strong></span>`;
  return bloco("Total", total) + bloco("Pago", pago) +
    (faltante < 0 ? bloco("Pago a mais", -faltante) : bloco("Falta", faltante, faltante ? "cad-falta" : ""));
}

function htmlTotais(e) {
  const t = totaisDoForm(e.form, e.original);
  return htmlBlocosTotais(t.total, t.pago, t.faltante);
}

function htmlForm(e, itemOriginal) {
  const f = e.form;
  const corpo = `<div class="cad-colunas"><div>${htmlSecaoCliente(e)}
    <section><h2>Ovos</h2>${f.itens.map((i, n) => htmlItem(e, i, n, itemOriginal(i))).join("")}${f.pedido_id ? '<p class="cad-dica cad-dica-situacao">A situação do ovo é gravada na hora, sem precisar salvar.</p>' : ""}${htmlErro(e.campos, "itens")}${htmlBotao("adicionarItem", "+ Outro ovo", { classe: "largo cad-adicionar" })}</section></div>
    <div>${htmlSecaoEntrega(e)}${htmlSecaoPagamento(e)}</div></div>`;
  // Erro da API em campo que não está na tela ainda precisa ser lido.
  const soltos = Object.entries(e.campos).filter(([c]) => !corpo.includes(`data-erro="${escapeHtml(c)}"`));
  return `<header class="topo">${htmlBotaoTopo("voltar", "voltar", f.pedido_id ? "Voltar para o resumo" : "Voltar para a lista", e.enviando)}<h1>${f.pedido_id ? `Editar pedido${e.original?.numero ? ` ${escapeHtml(e.original.numero)}` : ""}` : "Novo pedido"}</h1></header>
    <main class="cad-corpo estreito duas"${e.enviando ? " inert" : ""}>${corpo}</main>
    <footer class="cad-rodape">${htmlLugarOutraAba(e)}<div id="aviso">${htmlAviso(e)}${soltos.length ? `<ul class="cad-aviso">${soltos.map(([, m]) => `<li>${escapeHtml(m)}</li>`).join("")}</ul>` : ""}</div>
      <div class="cad-totais" id="totais">${htmlTotais(e)}</div>
      ${htmlBotao("salvar", e.enviando ? "Enviando…" : e.aviso?.codigo === "sem_conexao" ? "Tentar salvar de novo" : "Salvar pedido", { classe: "principal", desligado: e.enviando })}</footer>`;
}

function htmlCliente(e) {
  const c = e.edicao.campos;
  const campo = (nome, rotulo, atributos) => htmlCampo(rotulo, e.campos, nome, `edicao.${nome}`, nome === "telefone" ? mascaraTelefone(c[nome]) : c[nome], `${atributos} autocomplete="off"`);
  return `<header class="topo">${htmlBotaoTopo("fecharCliente", "voltar", "Voltar para o pedido", e.enviando)}<h1>Corrigir cliente</h1></header>
    <main class="cad-corpo estreito"${e.enviando ? " inert" : ""}><section>
      <div class="cad-pares">${campo("nome", "Nome", 'autocapitalize="words"')}
      ${campo("telefone", "Telefone com DDD (opcional)", ATRIBUTOS_TELEFONE)}
      ${campo("endereco", "Endereço (opcional)", "")}
      ${htmlCidade("Cidade (opcional)", e.campos, "cidade", "edicao.cidade", c.cidade, e.edicao.original.cidade)}</div>
      ${campo("observacao", "Observação sobre o cliente (opcional)", "")}</section></main>
    <footer class="cad-rodape">${htmlLugarOutraAba(e)}<div id="aviso">${htmlAviso(e)}</div>
      ${htmlBotao("salvarCliente", e.enviando ? "Enviando…" : "Salvar cadastro", { classe: "principal", desligado: e.enviando })}</footer>`;
}

/** Enviar ou copiar a confirmação. `recolhido`: o texto só aparece com um toque. */
function htmlWhatsApp(e, recolhido) {
  const p = e.salvo;
  const texto = textoWhatsApp(p, e.catalogoSalvo ?? e.catalogo, e.sessao?.pix_chave);
  const link = linkWhatsApp(p.cliente?.telefone, texto);
  const copia = `${htmlBotao("copiar", "Copiar texto", { classe: link ? "largo" : "largo cad-whatsapp" })}
      <p class="cad-dica cad-copia" id="copia" role="status"></p>
      <div class="cad-texto" id="texto-whatsapp">${escapeHtml(texto)}</div>`;
  return `${link ? `<a class="botao largo cad-whatsapp" id="link-whatsapp" href="${escapeHtml(link)}" target="_blank" rel="noopener">Confirmar no WhatsApp</a>` : '<p class="cad-dica">Cliente sem telefone. Copie o texto e cole na conversa.</p>'}
      ${recolhido ? `<details class="cad-mensagem"><summary id="ver-mensagem">Ver a mensagem<span class="seta">${icone("avancar")}</span></summary><div class="cad-pilha">${copia}</div></details>` : copia}`;
}

function htmlSalvo(e) {
  const p = e.salvo;
  return `<header class="topo">${menu("cadastro")}<h1 tabindex="-1" id="titulo-salvo" class="cad-salvo">${icone("feito")}Pedido${p.numero ? ` ${escapeHtml(p.numero)}` : ""} salvo</h1></header>
    <main class="cad-corpo estreito"><section class="cad-pilha">
      ${p.pendencias.length ? `<p class="cad-pendente">A combinar: ${escapeHtml(p.pendencias.map(c => NOME_PENDENCIA[c] ?? c).join(", "))}</p>` : ""}
      ${htmlWhatsApp(e, false)}
      ${e.daFila ? '<a class="botao largo" id="link-fila" href="/fila">Voltar à Pronta entrega</a>' : ""}
      ${htmlBotao("novo", "+ Novo pedido", { classe: "largo" })}
      ${htmlBotao("verResumo", "Ver este pedido", { classe: "largo" })}
      ${htmlBotao("voltar", "Ver todos os pedidos", { classe: "largo principal" })}</section></main>`;
}

/** O pedido como está gravado, só para ler. Nada aqui muda o pedido sem passar por Editar ou por uma pergunta. */
function htmlResumo(e, temRascunho) {
  const p = e.salvo, cat = e.catalogoSalvo;
  const linha = (nome, valor, combinar = false) => (valor || combinar
    ? `<div><dt>${nome}</dt><dd${valor ? "" : ' class="cad-pendente"'}>${escapeHtml(valor || "A combinar")}</dd></div>` : "");
  const ovos = p.itens.map((i, n) => `<div class="cad-ovo"><div class="cad-ovo-resumo"><strong>Ovo ${n + 1}</strong>
      <span class="selo-situacao" data-valor="${escapeHtml(i.status)}">${escapeHtml(SITUACOES.find(([valor]) => valor === i.status)?.[1] ?? "")}</span><strong class="valor">${escapeHtml(reais(i.preco_centavos))}</strong></div>
      <p>${prender(escapeHtml(resumoDoItem(i, cat)))}</p>${i.observacao ? `<p class="cad-dica">Observação do ovo: ${escapeHtml(i.observacao)}</p>` : ""}</div>`).join("");
  const pagamentos = p.pagamentos.map(g => `<p class="cad-pagamento">${escapeHtml([reais(g.valor_centavos), g.metodo, g.data && dataBr(g.data)].filter(Boolean).join(" · "))}</p>`).join("");
  const entrega = p.modalidade === "entrega";
  return `<header class="topo">${htmlBotaoTopo("voltar", "voltar", "Voltar para a lista", e.enviando)}<h1 tabindex="-1" id="titulo-resumo">Pedido${p.numero ? ` ${escapeHtml(p.numero)}` : ""}</h1>
      ${temRascunho ? "" : htmlBotao("editar", "Editar", { classe: "cad-editar", rotulo: "Editar pedido", desligado: e.enviando })}</header>
    <main class="cad-corpo estreito duas"${e.enviando ? " inert" : ""}><div id="aviso">${htmlAviso(e)}</div>
      ${temRascunho ? `<section class="cad-mudancas"><h2>Mudanças não salvas</h2><p>Você começou a editar este pedido e não salvou. Abaixo está o que vale hoje.</p>
        <div class="cad-pilha cad-campo">${htmlBotao("editar", "Continuar editando", { classe: "principal" })}${htmlBotao("descartar", "Descartar mudanças", { classe: "perigo" })}</div></section>` : ""}
      <div class="cad-colunas"><div><section><h2>Cliente</h2><strong>${escapeHtml(p.cliente?.nome ?? "Sem cliente")}</strong>
        <p class="cad-dica">${escapeHtml(p.cliente?.telefone ? mostrarTelefone(p.cliente.telefone) : "Sem telefone")}</p></section>
      <section><h2>Ovos</h2>${ovos}</section></div>
      <div><section><h2>Entrega</h2><dl class="cad-dados">
        ${linha("Dia", p.dia_entrega && dataBr(p.dia_entrega), true)}${linha("Turno", p.turno, true)}${linha("Como recebe", entrega ? "Entrega" : "Retirada")}
        ${entrega ? linha("Endereço", [p.endereco_entrega, p.endereco_entrega && p.cidade].filter(Boolean).join(", "), true) : ""}
        ${linha("Taxa de entrega", p.taxa_entrega_centavos ? reais(p.taxa_entrega_centavos) : "")}${linha("Observação", p.observacao)}</dl></section>
      <section><h2>Pagamento</h2>${pagamentos || '<p class="cad-dica">Nenhum pagamento registrado.</p>'}
        <div class="cad-totais">${htmlBlocosTotais(p.total_centavos, p.pago_centavos, p.faltante_centavos)}</div></section>
      <section class="cad-pilha">${htmlWhatsApp(e, true)}</section>
      ${htmlBotao("excluirPedido", "Cancelar pedido", { classe: "largo perigo" })}</div></div></main>`;
}

function htmlTela(e, itemOriginal, temRascunho = false) {
  if (e.tela === "form") return htmlForm(e, itemOriginal);
  if (e.tela === "cliente") return htmlCliente(e);
  if (e.tela === "salvo") return htmlSalvo(e);
  if (e.tela === "resumo") return htmlResumo(e, temRascunho);
  if (e.tela === "lista") return htmlLista(e);
  if (e.tela === "falha") return `<header class="topo">${menu("cadastro")}<h1>Pedidos</h1></header><main class="cad-corpo"><div class="cad-vazio">${htmlAviso(e)}${htmlBotao("comecar", "Tentar de novo", { classe: "largo" })}</div></main>`;
  return '<p class="cad-vazio" role="status">Carregando…</p>';
}

// ── 4. PÁGINA ────────────────────────────────────────────────────────────────

/** Tira da tela os erros que já não estão em `campos`, sem redesenhar. */
function apagarErrosCorrigidos(raiz, campos) {
  for (const erro of raiz.querySelectorAll("[data-erro]")) {
    if (campos[erro.dataset.erro] || !erro.textContent) continue;
    erro.textContent = "";
    raiz.querySelector(`[aria-describedby="${erro.id}"]`)?.removeAttribute("aria-invalid");
  }
}

/** Mostra ou tira o aviso de outra aba, sem redesenhar. */
function atualizarOutraAba(e) {
  const lugar = document.getElementById("outra-aba");
  if (lugar && lugar.dataset.estado !== (e.outraAba ?? "")) lugar.outerHTML = htmlLugarOutraAba(e);
}

function mostrarPrimeiroErro(raiz) {
  [...raiz.querySelectorAll("[data-erro]")].find(x => x.textContent)?.parentElement.scrollIntoView({ block: "center" });
}

function iniciar() {
  const raiz = document.getElementById("cadastro");
  const el = id => document.getElementById(id);
  const cad = criarCadastro({ guarda: guardaDoModo(localStorage), sessao: guardaDoModo(sessionStorage), aoMudar: desenhar, confirmar: perguntar });
  const e = cad.estado;
  let telaAnterior, avisoAnterior, nivelVisto = null;

  // Histórico: lista (0) → resumo, pedido salvo ou pedido novo (1) → edição (2) → cadastro do cliente (mais 1).
  // Assim o botão voltar do celular desce uma tela por vez, em vez de sair da página.
  const nivelAtual = () => history.state?.nivel ?? 0;
  const nivelDoForm = () => (e.form?.pedido_id ? 2 : 1);
  const nivelDaTela = () => ({ resumo: 1, salvo: 1, form: nivelDoForm(), cliente: nivelDoForm() + 1 }[e.tela] ?? 0);
  let descendo = false; // history.go() só termina no popstate

  function subirHistorico() {
    for (let n = nivelAtual() + 1; n <= nivelDaTela(); n++) history.pushState({ nivel: n }, "");
  }
  function acertarHistorico() {
    if (descendo || e.enviando || e.tela === "carregando" || e.tela === "falha") return;
    const sobra = nivelAtual() - nivelDaTela();
    if (sobra > 0) { descendo = true; history.go(-sobra); }
    else subirHistorico();
  }

  // Onde a lista estava ao abrir um pedido, para voltar ao mesmo ponto. O navegador não ajuda: a página é uma só.
  history.scrollRestoration = "manual";
  let parada = { y: 0 }; // { y, id, topo }: o cartão tocado e a altura dele na tela
  function guardarParada(id) {
    const cartao = el(`pedido-${id}`);
    parada = { y: window.scrollY, id, topo: cartao?.getBoundingClientRect().top };
  }
  /** Pelo cartão, e não só pela rolagem: um aviso ou rascunho novo no topo empurra a lista. */
  function voltarAParada() {
    window.scrollTo(0, parada.y);
    const cartao = parada.id && el(`pedido-${parada.id}`);
    if (!cartao) return;
    window.scrollBy(0, cartao.getBoundingClientRect().top - parada.topo);
    cartao.focus({ preventScroll: true });
  }

  function desenhar(parte) {
    if (parte === "lista" && el("lista-pedidos")) {
      // A busca fica de fora, para não fechar o teclado.
      const noDia = document.activeElement?.id === "dia";
      el("filtro-dia").innerHTML = htmlFiltroDia(e);
      if (noDia) el("dia").focus({ preventScroll: true });
      el("numeros").innerHTML = htmlNumeros(e);
      el("lista-pedidos").innerHTML = htmlItensDaLista(e);
      return;
    }
    if (parte === "clientes" && el("clientes")) { el("clientes").innerHTML = htmlClientes(e); return; }
    if (parte === "aba") return atualizarOutraAba(e);
    if (parte === "campos") return atualizarCampos();
    const foco = document.activeElement?.id;
    redesenhar(raiz, htmlTela(e, cad.itemOriginal, e.tela === "resumo" && cad.rascunhoDoResumo()));
    if (e.tela !== telaAnterior) {
      const veioDoCliente = telaAnterior === "cliente";
      telaAnterior = e.tela;
      if (e.tela === "lista") voltarAParada();
      else window.scrollTo(0, 0);
      if (e.tela === "form" && !e.form.pedido_id && !e.form.cliente && !e.form.cliente_novo) el("busca-cliente")?.focus();
      if (e.tela === "form" && veioDoCliente) el("b-abrirCliente")?.focus({ preventScroll: true });
      if (e.tela === "salvo" || e.tela === "resumo") el(`titulo-${e.tela}`).focus({ preventScroll: true });
      if (e.tela !== "carregando" && e.tela !== "falha") {
        // Pedido salvo não desliza: ali quem se move é o ✓.
        if (nivelVisto !== null && e.tela !== "salvo") deslizar(raiz.querySelector("main"), Math.sign(nivelDaTela() - nivelVisto));
        nivelVisto = nivelDaTela();
      }
    } else if (foco) el(foco)?.focus({ preventScroll: true });
    if (e.aviso && e.aviso !== avisoAnterior) mostrarPrimeiroErro(raiz);
    avisoAnterior = e.aviso;
    acertarHistorico();
  }

  /** Durante a digitação nada é redesenhado, para não fechar o teclado: só o que depende do valor. */
  function atualizarCampos() {
    const f = e.form;
    atualizarOutraAba(e);
    apagarErrosCorrigidos(raiz, e.campos);
    if (e.tela !== "form") return;
    el("totais").innerHTML = htmlTotais(e);
    for (const i of f.itens) {
      const dica = el(`dica-preco-${i.uid}`);
      if (dica) dica.innerHTML = htmlDicaPreco(i, cad.itemOriginal(i), e.catalogo);
    }
    for (const campo of raiz.querySelectorAll("[data-campo]:is(input, textarea)")) {
      if (campo === document.activeElement) continue;
      const [grupo, chave] = campo.dataset.campo.split(".");
      const valor = grupo === "itens" ? f.itens.find(i => i.uid === Number(chave))?.preco : chave ? f[grupo]?.[chave] : f[grupo];
      if (campo.value !== (valor ?? "")) campo.value = valor ?? "";
    }
  }

  async function copiar() {
    const alvo = el("texto-whatsapp");
    try {
      await navigator.clipboard.writeText(alvo.textContent);
      el("copia").textContent = "Texto copiado.";
    } catch {
      getSelection().selectAllChildren(alvo);
      el("copia").textContent = "Texto selecionado. Toque e segure para copiar.";
    }
  }

  const valorDoBotao = ({ campo, valor }) => (valor === "" ? null : /_id$|^infantil$/.test(campo) ? Number(valor) : valor);
  const acoes = {
    copiar,
    entrar: () => location.reload(), // o Access mostra o login e volta para cá; o rascunho fica no aparelho
    comecar: () => cad.carregarInicio(), atualizar: cad.carregarLista,
    pendentes: () => { e.soPendentes = !e.soPendentes; el("b-pendentes").setAttribute("aria-checked", e.soPendentes); desenhar("lista"); }, // sem redesenhar a chave, ela desliza
    voltar: () => { if (nivelAtual()) history.back(); else cad.voltar(); },
    abrir: d => cad.abrir(Number(d.valor)),
    escolherCliente: d => cad.escolherCliente(Number(d.valor)),
    clienteNovo: () => { cad.clienteNovo(); el(e.form.cliente_novo.nome ? "campo-cliente_novo-telefone" : "campo-cliente_novo-nome").focus(); },
    trocarCliente: () => { cad.trocarCliente(); el("busca-cliente").focus(); },
    buscarDeNovo: () => cad.buscarClientes(e.form.busca, 0),
    escolher: d => cad.escolher(d.campo, valorDoBotao(d)),
    escolherCidade: d => cad.escolherCidade(d.campo, d.valor),
    escolherPagamento: d => { cad.escolherPagamento(d.campo, valorDoBotao(d)); if (d.valor === "sinal") el("campo-pagamento-valor").focus(); },
    mudarSituacao: d => cad.mudarSituacao(Number(d.uid), d.valor),
    mudarItem: d => cad.mudarItem(Number(d.uid), d.campo, valorDoBotao(d)),
    mudarRecheio: d => cad.mudarRecheio(Number(d.uid), Number(d.valor)),
    mudarDocinho: d => cad.mudarDocinho(Number(d.uid), Number(d.valor), Number(d.campo)),
    semDocinhos: d => cad.semDocinhos(Number(d.uid)),
    docinhosPadrao: d => cad.mudarItem(Number(d.uid), "docinhos_manual", false),
    ligarItem: d => {
      const i = e.form.itens.find(x => x.uid === Number(d.uid));
      cad.mudarItem(i.uid, d.campo, !i[d.campo]);
    },
    usarPreco: d => cad.usarPrecoDaTabela(Number(d.uid)),
    alternarItem: d => cad.alternarItem(Number(d.uid)),
    duplicarItem: d => cad.duplicarItem(Number(d.uid)),
    removerItem: d => cad.removerItem(Number(d.uid)),
    removerPagamento: d => cad.removerPagamento(Number(d.valor)),
  };
  for (const nome of ["usarOutraAba", "excluirPedido", "verResumo", "editar", "novo", "continuar", "descartar", "recarregar", "usarClienteExistente", "adicionarItem", "adicionarPagamento", "pagarSinal", "salvar", "salvarComoNovo", "abrirCliente", "fecharCliente", "recarregarCliente", "salvarCliente", "ficarComEste"]) {
    acoes[nome] = () => cad[nome]();
  }

  raiz.addEventListener("click", ev => {
    const b = ev.target.closest("[data-acao]");
    if (!b || b.disabled) return;
    if (e.tela === "lista") guardarParada(b.dataset.acao === "abrir" ? Number(b.dataset.valor) : null);
    acoes[b.dataset.acao](b.dataset);
  });
  raiz.addEventListener("input", ev => {
    const c = ev.target;
    if (c.id === "busca-lista") { e.busca = c.value; desenhar("lista"); }
    else if (c.id === "busca-cliente") cad.buscarClientes(c.value);
    else if (c.dataset.campo) {
      const [grupo, campo] = c.dataset.campo.split(".");
      if (campo === "telefone") mascararCampo(c, grupo === "edicao" ? e.edicao.campos.telefone : e.form.cliente_novo.telefone);
      cad.digitar(c.dataset.campo, c.value);
    }
  });
  raiz.addEventListener("escolher-dia", ev => {
    if (e.tela === "lista") { e.dia = ev.detail; return desenhar("lista"); }
    if (ev.target.id !== "data-pagamento") return cad.escolher("dia_entrega", ev.detail === "sem" ? null : ev.detail);
    cad.digitar("pagamento.data", ev.detail);
    desenhar("tudo");
  });
  raiz.addEventListener("focusout", () => { if (e.tela === "form") setTimeout(() => e.tela === "form" && el("totais") && atualizarCampos()); });
  window.addEventListener("popstate", () => {
    if (descendo) { descendo = false; return acertarHistorico(); }
    if (nivelAtual() >= nivelDaTela()) return;
    if (e.enviando) return subirHistorico();
    if (e.tela === "cliente") {
      // Se vai perguntar, o cadastro do cliente volta já ao histórico; ao sair dele, desenhar() acerta de novo.
      if (montarAlteracaoCliente(e.edicao)) subirHistorico();
      cad.fecharCliente();
    } else if (e.tela === "form" && e.form.pedido_id) cad.verResumo();
    else cad.voltar();
  });

  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") cad.voltouAoApp(); });
  // O navegador pode guardar a página inteira e devolvê-la no "voltar": pedido só aberto também dá lugar à lista.
  window.addEventListener("pageshow", ev => {
    if (!ev.persisted) return;
    if (["salvo", "resumo"].includes(e.tela) && !e.enviando) cad.voltar();
    else cad.voltouAoApp();
  });
  window.addEventListener("storage", ev => { if (!ev.key || ev.key === CHAVE_RASCUNHO) cad.conferirAba(); });

  // O link vale uma vez: sai do endereço para não reabrir o pedido a cada recarga.
  const link = new URLSearchParams(location.search), pedido = link.get("pedido"), fila = link.get("fila"), ovos = link.get("ovos");
  if (pedido !== null || fila !== null) history.replaceState(history.state, "", location.pathname);
  const ehId = v => /^[1-9]\d{0,14}$/.test(v ?? "");
  cad.carregarInicio(ehId(pedido) ? Number(pedido)
    : ehId(fila) && ovos?.split(",").every(ehId) ? { fila: Number(fila), ovos: ovos.split(",").map(Number) } : null,
  performance.getEntriesByType("navigation")[0]?.type !== "reload");
}

if (typeof document !== "undefined" && document.getElementById("cadastro")) iniciar();
