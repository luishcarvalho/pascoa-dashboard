// Cadastro de pedidos pelo celular. Carregar depois de comum.js. Contrato em docs/api.md.
//
//   1. Funções puras: valores, datas, preço, corpo das requisições e texto do WhatsApp
//   2. criarCadastro(): estado e fluxos, sem DOM (testável com fetch simulado)
//   3. html*(): estado → HTML; todo dado passa por escapeHtml()
//   4. iniciar(): liga o estado à página
//
// gastos.html também carrega este arquivo, só pelas funções comuns (valores, campos, limite de espera).

const TIPOS_OVO = ["Colher", "Trufado"];
const TURNOS = ["Manhã", "Tarde", "Noite"];
const METODOS = ["Pix", "Dinheiro", "Cartão"];
const NOME_PENDENCIA = { dia_entrega: "dia", turno: "turno", endereco_entrega: "endereço" };
const CAMPOS_ITEM = ["tipo_ovo", "chocolate_id", "casca_id", "recheio_id", "recheio2_id", "docinho_id", "infantil", "preco_centavos", "observacao"];
const CHAVE_RASCUNHO = "cadastro_rascunho";
const CHAVE_CATALOGO = "cadastro_catalogo";
const CHAVE_ABRIR = "cadastro_abrir"; // pedido de /cadastro?pedido=ID que ainda não abriu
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

function itemVazio(uid) {
  return {
    uid, id: null, tipo_ovo: null, chocolate_id: null, casca_id: null, recheio_id: null, recheio2_id: null,
    docinho_id: null, infantil: 0, observacao: null, preco: "", preco_manual: false, meio: false, aberto: true,
  };
}

function pagamentoVazio(hoje) {
  return { tipo: null, valor: "", metodo: "Pix", data: hoje, incerto: false };
}

function formVazio(chave, hoje) {
  return {
    pedido_id: null, versao: null, chave_envio: chave, incerto: false,
    cliente: null, cliente_novo: null, busca: "",
    dia_entrega: null, outra_data: false, turno: null, modalidade: null,
    endereco: "", endereco_manual: false, cidade: "", cidade_manual: false,
    taxa: "", observacao: "",
    itens: [itemVazio(1)], proximo_uid: 2, pagamento: pagamentoVazio(hoje),
  };
}

function formDoPedido(p, catalogo, hoje) {
  return {
    ...formVazio(null, hoje),
    pedido_id: p.id, versao: p.versao, cliente: p.cliente,
    dia_entrega: p.dia_entrega ?? null,
    outra_data: !!p.dia_entrega && !diasDaSemanaSanta(catalogo.data_pascoa).includes(p.dia_entrega),
    turno: p.turno ?? null, modalidade: p.modalidade,
    endereco: p.endereco_entrega ?? "", endereco_manual: true, cidade: p.cidade ?? "", cidade_manual: true,
    taxa: p.taxa_entrega_centavos ? textoCentavos(p.taxa_entrega_centavos) : "",
    observacao: p.observacao ?? "",
    itens: p.itens.map((i, n) => ({
      ...itemVazio(n + 1), id: i.id,
      tipo_ovo: i.tipo_ovo, chocolate_id: i.chocolate_id ?? null, casca_id: i.casca_id ?? null,
      recheio_id: i.recheio_id ?? null, recheio2_id: i.recheio2_id ?? null, docinho_id: i.docinho_id ?? null,
      infantil: i.infantil ? 1 : 0, observacao: i.observacao ?? null,
      preco: textoCentavos(i.preco_centavos), preco_manual: true, meio: i.recheio2_id != null, aberto: false,
    })),
    proximo_uid: p.itens.length + 1,
  };
}

function camposDoItem(i) {
  return {
    tipo_ovo: i.tipo_ovo, chocolate_id: i.chocolate_id, casca_id: i.casca_id,
    recheio_id: i.recheio_id, recheio2_id: i.recheio2_id, docinho_id: i.docinho_id,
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
  if (f.pagamento.tipo === "total") return totalDoForm(f) - (original?.pago_centavos ?? 0);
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
    itens: f.itens.map(camposDoItem),
    pagamentos: f.pagamento.tipo ? [montarPagamento(f, null)] : [],
  };
}

function diferenca(novo, antigo) {
  return Object.fromEntries(Object.entries(novo).filter(([c, v]) => !Object.is(v, antigo[c])));
}

/**
 * Corpo de PATCH /api/pedidos/:id só com o que mudou, ou null se nada mudou.
 * Omitir o que não mudou preserva opções inativas e qualquer campo que a tela não edita.
 */
function montarAlteracao(f, original, catalogo) {
  const antes = formDoPedido(original, catalogo, null);
  const corpo = diferenca(camposDoPedido(f), camposDoPedido(antes));
  const itens = f.itens.map(i => {
    const antigo = i.id && antes.itens.find(a => a.id === i.id);
    return antigo ? { id: i.id, ...diferenca(camposDoItem(i), camposDoItem(antigo)) } : camposDoItem(i);
  });
  const mudouItens = itens.length !== antes.itens.length || itens.some(i => !i.id || Object.keys(i).length > 1);
  if (mudouItens) corpo.itens = itens;
  return Object.keys(corpo).length ? { versao: f.versao, ...corpo } : null;
}

/** Dá aos ovos sem id o id do ovo salvo na mesma posição, se ele ainda não estiver em uso. */
function casarItens(itens, salvos) {
  const usados = new Set(itens.map(i => i.id).filter(Boolean));
  return itens.map((i, n) => {
    const id = salvos[n]?.id;
    if (i.id || !id || usados.has(id)) return i;
    usados.add(id);
    return { ...i, id, preco_manual: true };
  });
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
  if (!(valor > 0)) campos["pagamentos.0.valor_centavos"] = p.tipo === "total" ? "Não há valor a pagar." : "Digite um valor, como 35 ou 35,50.";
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
        campos["cliente.telefone"] = "Use DDD e número, com 10 ou 11 dígitos.";
      }
    } else if (!f.cliente) campos.cliente_id = "Escolha ou cadastre o cliente.";
  }
  if (!f.modalidade) campos.modalidade = "Escolha entrega ou retirada.";
  if (Number.isNaN(lerCentavos(f.taxa))) campos.taxa_entrega_centavos = "Digite um valor, como 5 ou 5,50.";
  if (!f.itens.length) campos.itens = "Adicione ao menos um ovo.";
  const antes = original ? formDoPedido(original, catalogo, null).itens : [];
  f.itens.forEach((i, n) => {
    const antigo = i.id && antes.find(a => a.id === i.id);
    // Ovo salvo e intacto não vai no envio: não trava dados antigos incompletos.
    if (antigo && !Object.keys(diferenca(camposDoItem(i), camposDoItem(antigo))).length && i.meio === antigo.meio) return;
    if (!i.tipo_ovo) campos[`itens.${n}.tipo_ovo`] = "Escolha o tipo.";
    if (!i.chocolate_id && !(antigo && !antigo.chocolate_id)) campos[`itens.${n}.chocolate_id`] = "Escolha o chocolate.";
    if (!i.recheio_id && !(antigo && !antigo.recheio_id)) campos[`itens.${n}.recheio_id`] = "Escolha o recheio.";
    if (i.meio && !i.recheio2_id) campos[`itens.${n}.recheio2_id`] = "Escolha a segunda metade.";
    else if (i.meio && i.recheio2_id === i.recheio_id) campos[`itens.${n}.recheio2_id`] = "As metades são iguais. Escolha outro recheio.";
    const preco = lerCentavos(i.preco);
    if (preco === null || Number.isNaN(preco)) campos[`itens.${n}.preco_centavos`] = "Digite o preço, como 70 ou 70,50.";
  });
  if (!original && f.pagamento.tipo) Object.assign(campos, validarPagamento(f, null));
  if (original && f.pagamento.tipo) campos.pagamento = "Toque em “Adicionar pagamento” ou cancele antes de salvar.";
  return campos;
}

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
  if (textoOuNull(telefone) && !telefoneValido(telefone)) campos.telefone = "Use DDD e número, com 10 ou 11 dígitos.";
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
    i.docinho_id && `docinho ${nomeOpcao(catalogo, "docinhos", i.docinho_id)}`,
    i.infantil && "infantil",
  ];
  return partes.filter(Boolean).join(" · ") || "Escolha as opções";
}

function filtrarPedidos(pedidos, busca, soPendentes) {
  const termo = semAcento(busca);
  return pedidos.filter(p => (!soPendentes || p.pendencias.length) && semAcento(p.cliente?.nome).includes(termo));
}

/** Mensagem de confirmação para o cliente. */
function textoWhatsApp(p, catalogo, pixChave) {
  const dinheiro = c => reais(c).replace(/\u00a0/g, " ");
  // Para o cliente, uma opção que saiu do catálogo aparece só pelo nome, e nunca como número.
  const nome = (grupo, id) => acharOpcao(catalogo, grupo, id)?.nome ?? nomeInativo(catalogo, grupo, id) ?? "já combinado";
  const linhas = [`Oi${p.cliente ? `, ${p.cliente.nome.split(/\s+/)[0]}` : ""}! Este é o resumo do seu pedido de Páscoa:`, ""];
  p.itens.forEach((i, n) => {
    const partes = [`${n + 1}. Ovo ${i.tipo_ovo}`];
    if (i.chocolate_id) partes.push(`chocolate ${nome("chocolates", i.chocolate_id)}`);
    if (i.recheio2_id) partes.push(`meio ${nome("recheios", i.recheio_id)} e meio ${nome("recheios", i.recheio2_id)}`);
    else if (i.recheio_id) partes.push(`recheio ${nome("recheios", i.recheio_id)}`);
    if (i.casca_id) partes.push(`casca ${nome("cascas", i.casca_id)}`);
    if (i.docinho_id) partes.push(`docinho ${nome("docinhos", i.docinho_id)}`);
    if (i.infantil) partes.push("infantil");
    linhas.push(`${partes.join(", ")}: ${dinheiro(i.preco_centavos)}`);
  });
  linhas.push("");
  linhas.push(`Dia: ${p.dia_entrega ? dataBr(p.dia_entrega) : "a combinar"}`);
  linhas.push(`Turno: ${p.turno ?? "a combinar"}`);
  linhas.push(p.modalidade === "entrega"
    ? `Entrega: ${p.endereco_entrega ? [p.endereco_entrega, p.cidade].filter(Boolean).join(", ") : "endereço a combinar"}`
    : "Retirada no local");
  if (p.observacao) linhas.push(`Observação: ${p.observacao}`);
  linhas.push("");
  if (p.taxa_entrega_centavos) linhas.push(`Taxa de entrega: ${dinheiro(p.taxa_entrega_centavos)}`);
  linhas.push(`Total: ${dinheiro(p.total_centavos)}`);
  if (p.pago_centavos) linhas.push(`Pago: ${dinheiro(p.pago_centavos)}`);
  linhas.push(p.faltante_centavos > 0 ? `Falta: ${dinheiro(p.faltante_centavos)}` : "Pagamento completo");
  if (p.faltante_centavos > 0 && pixChave) linhas.push(`Chave Pix: ${pixChave}`);
  linhas.push("", p.pendencias.length
    ? `Ainda falta combinar: ${p.pendencias.map(c => NOME_PENDENCIA[c] ?? c).join(", ")}. Está tudo certo com o resto?`
    : "Está tudo certo?");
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

/**
 * aoMudar(parte) avisa a página: "tudo", "lista", "clientes" ou "campos" (digitação).
 * guarda segue a interface de sessionStorage.
 */
function criarCadastro({ guarda, aoMudar = () => {}, confirmar = () => true, chave = gerarChave, hoje = hojeEmSaoPaulo, limiteMs = LIMITE_MS, esperaMs = 300 }) {
  const e = {
    tela: "carregando", sessao: null, catalogo: null,
    pedidos: null, carregandoLista: false, erroLista: null, busca: "", soPendentes: false,
    form: null, original: null, enviando: false, aviso: null, campos: {},
    clientes: { situacao: "parada", lista: [] },
    salvo: null,
    edicao: null, // cadastro do cliente em correção, por cima do pedido: { original, campos }
  };

  const chamar = (...args) => apiComLimite(limiteMs, ...args);

  function ler(nome) {
    try { return JSON.parse(guarda.getItem(nome)); } catch { return null; }
  }
  function gravar(nome, valor) {
    try { valor ? guarda.setItem(nome, JSON.stringify(valor)) : guarda.removeItem(nome); } catch { /* sem espaço: segue só em memória */ }
  }
  const guardar = () => gravar(CHAVE_RASCUNHO, e.form && { v: 1, form: e.form, original: e.original, edicao: e.edicao });
  const mudou = (parte = "tudo") => { guardar(); aoMudar(parte); };

  function abrirForm(form, original) {
    clearTimeout(esperaBusca);
    pedidoDeBusca++;
    Object.assign(e, { tela: "form", form, original, aviso: null, campos: {}, salvo: null, edicao: null, clientes: { situacao: "parada", lista: [] } });
  }

  function temMudanca() {
    const f = e.form;
    if (!f) return false;
    if (f.incerto || f.pagamento.incerto || (e.edicao && montarAlteracaoCliente(e.edicao))) return true;
    if (e.original) return !!f.pagamento.tipo || !!montarAlteracao(f, e.original, e.catalogo);
    const t = e.catalogo.temporada;
    return !!textoOuNull(f.busca) || JSON.stringify(montarCriacao(f, t)) !== JSON.stringify(montarCriacao(formVazio(f.chave_envio, hoje()), t));
  }

  const podeTrocar = () => !temMudanca() || confirmar("Há um rascunho que não foi salvo. Descartar e continuar?");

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

  // ── Carga e lista ──

  /** pedidoId: o de /cadastro?pedido=ID. Fica guardado até abrir, para sobreviver ao login e à falta de conexão. */
  async function carregarInicio(pedidoId = null) {
    if (pedidoId) gravar(CHAVE_ABRIR, pedidoId);
    Object.assign(e, { tela: "carregando", aviso: null });
    aoMudar("tudo");
    try {
      [e.sessao, e.catalogo] = await Promise.all([chamar("GET", "sessao"), chamar("GET", "catalogo")]);
      gravar(CHAVE_CATALOGO, { sessao: e.sessao, catalogo: e.catalogo });
    } catch (erro) {
      // Sem internet, o rascunho ainda abre com o último catálogo desta aba.
      const copia = ler(CHAVE_CATALOGO);
      mostrarErro(erro);
      if (!copia?.catalogo) { e.tela = "falha"; return aoMudar("tudo"); }
      Object.assign(e, { sessao: copia.sessao, catalogo: copia.catalogo });
    }
    const rascunho = ler(CHAVE_RASCUNHO);
    if (rascunho?.v === 1 && rascunho.form) {
      const aviso = e.aviso;
      abrirForm(rascunho.form, rascunho.original);
      e.aviso = aviso;
      if (rascunho.edicao) Object.assign(e, { tela: "cliente", edicao: rascunho.edicao });
    } else e.tela = "lista";
    aoMudar("tudo");
    await Promise.all([carregarLista(), abrirDoLink()]);
  }

  async function abrirDoLink() {
    const id = ler(CHAVE_ABRIR);
    if (!id) return;
    // Mesmo pedido, ou ela preferiu o rascunho: segue nele.
    if (e.form?.pedido_id === id || !podeTrocar()) return gravar(CHAVE_ABRIR, null);
    e.tela = "lista"; // se não abrir, o rascunho continua à mão na lista
    await buscarPedido(id);
  }

  async function carregarLista() {
    e.carregandoLista = true;
    e.erroLista = null;
    if (e.tela === "lista") aoMudar("lista");
    try {
      e.pedidos = (await chamar("GET", `pedidos?temporada=${encodeURIComponent(e.catalogo.temporada)}`)).pedidos;
    } catch (erro) {
      e.erroLista = { codigo: erro.codigo, mensagem: erro.message };
    }
    e.carregandoLista = false;
    if (e.tela === "lista") aoMudar("lista");
  }

  function voltar() {
    if (e.enviando) return false;
    if (!temMudanca()) Object.assign(e, { form: null, original: null });
    Object.assign(e, { tela: "lista", aviso: null, campos: {}, salvo: null });
    mudou();
    carregarLista();
    return true;
  }

  function novo() {
    if (e.enviando || !podeTrocar()) return;
    gravar(CHAVE_ABRIR, null);
    abrirForm(formVazio(chave(), hoje()), null);
    mudou();
  }

  async function abrir(id) {
    if (e.enviando) return;
    if (e.form?.pedido_id === id) return continuar();
    if (!podeTrocar()) return;
    await buscarPedido(id);
  }

  async function buscarPedido(id) {
    e.enviando = true;
    e.aviso = null;
    aoMudar("tudo");
    try {
      const { pedido } = await chamar("GET", `pedidos/${id}`);
      abrirForm(formDoPedido(pedido, e.catalogo, hoje()), pedido);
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

  function continuar() {
    gravar(CHAVE_ABRIR, null);
    Object.assign(e, { tela: "form", aviso: null });
    aoMudar("tudo");
  }

  function descartar() {
    if (e.enviando || !confirmar("Descartar o rascunho?")) return;
    Object.assign(e, { form: null, original: null });
    mudou();
  }

  function recarregar() {
    if (e.enviando || !confirmar("Recarregar o pedido? O que você mudou aqui será perdido.")) return;
    return buscarPedido(e.form.pedido_id);
  }

  /** Confere o pedido na API antes de perguntar: pagamento novo não muda a versão e precisa aparecer no aviso. */
  async function excluirPedido() {
    const f = e.form;
    if (!f?.pedido_id || e.enviando) return;
    const caminho = `pedidos/${f.pedido_id}`;
    Object.assign(e, { enviando: true, aviso: null, campos: {} });
    mudou();
    const sair = mensagem => {
      e.pedidos = e.pedidos && e.pedidos.filter(p => p.id !== f.pedido_id);
      Object.assign(e, { tela: "lista", form: null, original: null, aviso: { codigo: "excluido_agora", mensagem } });
    };
    try {
      const { pedido } = await chamar("GET", caminho);
      receberPagamentos(pedido);
      if (pedido.versao !== f.versao) {
        e.aviso = { codigo: "versao_desatualizada", mensagem: "Outra pessoa alterou este pedido. Recarregue e confira antes de excluir." };
      } else {
        const nome = pedido.cliente?.nome ?? "sem cliente";
        const pago = pedido.pagamentos.length ? `\n\nATENÇÃO: há ${reais(pedido.pago_centavos)} em pagamento registrado neste pedido.` : "";
        const perda = temMudanca() ? "\n\nO que você mudou e não salvou também será perdido." : "";
        if (confirmar(`Excluir o pedido de ${nome}, no valor de ${reais(pedido.total_centavos)}?${pago}${perda}`)) {
          await chamar("DELETE", `${caminho}?versao=${f.versao}`);
          sair(`Pedido de ${nome} excluído.`);
        }
      }
    } catch (erro) {
      // Inclui a exclusão anterior cuja resposta se perdeu.
      if (erro.codigo === "nao_encontrado") sair("Este pedido já estava excluído.");
      else {
        mostrarErro(erro);
        if (resultadoIncerto(erro)) {
          e.aviso = { codigo: "exclusao_incerta", mensagem: "Sem resposta. Não deu para confirmar a exclusão. Toque em “Excluir pedido” de novo para conferir." };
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
    if (!f.cidade_manual) f.cidade = c?.cidade ?? "";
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
    e.form.cliente_novo = { nome: telefone ? "" : texto, telefone: telefone ? texto : "", endereco: "", cidade: "" };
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

  function fecharCliente() {
    if (e.enviando) return false;
    if (montarAlteracaoCliente(e.edicao) && !confirmar("Descartar o que você mudou no cadastro do cliente?")) return false;
    sairDoCliente();
    mudou();
    return true;
  }

  function recarregarCliente() {
    if (e.enviando || !confirmar("Recarregar o cadastro? O que você mudou aqui será perdido.")) return;
    return abrirCliente();
  }

  /** Leva o cadastro corrigido ao pedido aberto. O endereço de entrega só muda se ela quiser. */
  function receberCliente(cliente, mudouEndereco) {
    const f = e.form;
    f.cliente = { ...f.cliente, ...cliente };
    if (e.original) e.original.cliente = f.cliente;
    const local = (endereco, cidade) => [endereco, cidade].map(textoOuNull).filter(Boolean).join(", ");
    const novo = local(cliente.endereco, cliente.cidade);
    const atual = local(f.endereco, f.cidade);
    const temEntrega = f.modalidade !== "retirada" || textoOuNull(f.endereco);
    if (!mudouEndereco || !temEntrega || novo === atual) return;
    if (confirmar(`Usar o endereço novo também na entrega deste pedido?\n\nNo pedido: ${atual || "a combinar"}\nNo cadastro: ${novo || "vazio"}\n\nSe usar, salve o pedido depois.`)) {
      Object.assign(f, { endereco: cliente.endereco ?? "", cidade: cliente.cidade ?? "" });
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
      receberCliente(cliente, "endereco" in corpo || "cidade" in corpo);
    }
    e.enviando = false;
    mudou();
  }

  // ── Campos do pedido ──

  function escolher(campo, valor) {
    const f = e.form;
    if (campo === "dia_entrega") f.outra_data = false;
    if (campo === "modalidade" && valor === "retirada") f.taxa = "";
    f[campo] = valor;
    delete e.campos[campo];
    mudou();
  }

  function outraData() { Object.assign(e.form, { outra_data: true, dia_entrega: null }); mudou(); }

  function escolherPagamento(campo, valor) {
    e.form.pagamento[campo] = valor;
    for (const c of Object.keys(e.campos)) if (c.startsWith("pagamento")) delete e.campos[c];
    mudou();
  }

  const acharItem = uid => e.form.itens.find(i => i.uid === uid);
  const itemOriginal = i => (i.id && e.original?.itens.find(o => o.id === i.id)) || null;

  function aplicarPreco(i) {
    if (i.preco_manual) return;
    const s = sugerirPreco(i, e.catalogo);
    i.preco = s === null ? "" : textoCentavos(s);
  }

  const ehInfantil = i => [i.recheio_id, i.recheio2_id].some(id => acharOpcao(e.catalogo, "recheios", id)?.infantil) ? 1 : 0;

  function mudarItem(uid, campo, valor) {
    const i = acharItem(uid);
    const n = e.form.itens.indexOf(i);
    // "Infantil" acompanha o recheio enquanto não for mudado à mão.
    const acompanha = i.infantil === ehInfantil(i);
    i[campo] = valor;
    if (campo === "meio" && !valor) i.recheio2_id = null;
    if (/recheio|meio/.test(campo) && acompanha) i.infantil = ehInfantil(i);
    aplicarPreco(i);
    delete e.campos[`itens.${n}.${campo}`];
    if (campo === "meio") delete e.campos[`itens.${n}.recheio2_id`];
    if (i.preco) delete e.campos[`itens.${n}.preco_centavos`];
    mudou();
  }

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

  function removerItem(uid) {
    if (e.form.itens.length < 2 || !confirmar("Remover este ovo?")) return;
    e.form.itens = e.form.itens.filter(i => i.uid !== uid);
    limparErrosDosItens();
    mudou();
  }

  function alternarItem(uid) { const i = acharItem(uid); i.aberto = !i.aberto; mudou(); }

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
      erro = `pagamentos.0.${a === "valor" ? "valor_centavos" : a}`;
    } else {
      f[grupo] = grupo === "dia_entrega" ? valor || null : valor;
      if (grupo === "endereco" || grupo === "cidade") f[`${grupo}_manual`] = true;
      erro = { endereco: "endereco_entrega", taxa: "taxa_entrega_centavos" }[grupo] ?? grupo;
    }
    delete e.campos[erro];
    mudou("campos");
  }

  // ── Salvar ──

  function concluir(pedido) {
    Object.assign(e, { tela: "salvo", salvo: pedido, form: null, original: null, aviso: null, campos: {} });
  }

  /**
   * O envio anterior tinha gravado, mas sem o que mudou depois. Abre a edição do pedido salvo com as
   * mudanças preenchidas; salvar de novo manda só a diferença, por PATCH.
   */
  function adotar(pedido) {
    const f = e.form;
    let mensagem = "O pedido já tinha sido gravado antes de a conexão cair, sem as últimas mudanças. Elas continuam na tela: confira e salve de novo.";
    if (!mesmoCliente(f, pedido)) {
      const c = f.cliente_novo ?? f.cliente;
      mensagem += ` O cliente gravado foi ${pedido.cliente?.nome ?? "outro"} e não muda por aqui. Você tinha informado: ${[c.nome, c.telefone].filter(Boolean).join(", ")}.`;
    }
    // Pagamento diferente do gravado fica preenchido, para ser adicionado ou cancelado.
    const pg = f.pagamento.tipo ? montarPagamento(f, null) : null;
    const falta = totalDoForm(f) - pedido.pago_centavos;
    if (pg && (pedido.pagamentos.some(p => mesmoPagamento(p, pg)) || (f.pagamento.tipo === "total" && falta <= 0))) {
      f.pagamento = pagamentoVazio(hoje());
    } else if (pg) mensagem += " O pagamento preenchido ainda não foi gravado.";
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
    const corpo = f.pedido_id ? montarAlteracao(f, e.original, e.catalogo) : montarCriacao(f, e.catalogo.temporada);
    if (!corpo) { concluir(e.original); return mudou(); }

    // Marcado antes de enviar: se a aba recarregar no meio, o rascunho sabe que pode já ter gravado.
    const incertoAntes = f.incerto;
    f.incerto = true;
    Object.assign(e, { enviando: true, aviso: null, campos: {} });
    mudou();
    try {
      const { pedido } = f.pedido_id
        ? await chamar("PATCH", `pedidos/${f.pedido_id}`, corpo)
        : await chamar("POST", "pedidos", corpo);
      if (!f.pedido_id && incertoAntes && !jaGravado(f, pedido, e.catalogo)) adotar(pedido);
      else concluir(pedido);
    } catch (erro) {
      if (!resultadoIncerto(erro)) f.incerto = incertoAntes;
      if (!(erro.codigo === "versao_desatualizada" && incertoAntes && await conferirGravado())) {
        mostrarErro(erro);
        if (!f.pedido_id && erro.codigo === "nao_encontrado") {
          e.aviso = { codigo: "excluido", mensagem: "Este pedido já tinha sido gravado e depois foi excluído." };
        }
      }
    }
    e.enviando = false;
    mudou();
  }

  /** 409 depois de um envio sem resposta pode ser a nossa própria alteração, que tinha entrado. */
  async function conferirGravado() {
    try {
      const { pedido } = await chamar("GET", `pedidos/${e.form.pedido_id}`);
      if (!jaGravado(e.form, pedido, e.catalogo)) return false;
      concluir(pedido);
      return true;
    } catch { return false; }
  }

  // ── Pagamentos de pedido salvo ──

  /** Só os pagamentos: se outra pessoa mudou o pedido, a versão antiga continua valendo para dar 409. */
  function receberPagamentos(pedido) {
    const o = e.original;
    o.pagamentos = pedido.pagamentos;
    o.pago_centavos = pedido.pago_centavos;
    o.faltante_centavos = o.total_centavos - o.pago_centavos;
  }

  async function adicionarPagamento() {
    const f = e.form;
    if (!f?.pedido_id || e.enviando) return;
    const campos = validarPagamento(f, e.original);
    if (Object.keys(campos).length) return recusarCampos(campos);
    const corpo = montarPagamento(f, e.original);
    const caminho = `pedidos/${f.pedido_id}`;
    const incertoAntes = f.pagamento.incerto;
    f.pagamento.incerto = true;
    Object.assign(e, { enviando: true, aviso: null, campos: {} });
    mudou();
    try {
      let pedido;
      if (incertoAntes) {
        // Esta rota não tem chave_envio: antes de repetir, confere se o anterior entrou.
        const atual = (await chamar("GET", caminho)).pedido;
        const conhecidos = new Set(e.original.pagamentos.map(p => p.id));
        const chegou = atual.pagamentos.some(p => !conhecidos.has(p.id) && mesmoPagamento(p, corpo));
        const outros = atual.pagamentos.some(p => !conhecidos.has(p.id));
        if (chegou) pedido = atual;
        else if (outros) {
          receberPagamentos(atual);
          f.pagamento.incerto = false;
          e.aviso = { codigo: "conferir", mensagem: "Este pedido recebeu outro pagamento. Confira a lista antes de adicionar mais um." };
        }
      }
      if (!e.aviso) {
        pedido ??= (await chamar("POST", `${caminho}/pagamentos`, corpo)).pedido;
        receberPagamentos(pedido);
        f.pagamento = pagamentoVazio(hoje());
      }
    } catch (erro) {
      if (!resultadoIncerto(erro)) f.pagamento.incerto = incertoAntes;
      mostrarErro(erro);
      e.campos = Object.fromEntries(Object.entries(e.campos).map(([c, m]) => [`pagamentos.0.${c}`, m]));
    }
    e.enviando = false;
    mudou();
  }

  async function removerPagamento(id) {
    if (e.enviando || !confirmar("Remover este pagamento?")) return;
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
    estado: e, itemOriginal, temMudanca,
    carregarInicio, carregarLista, voltar, novo, abrir, continuar, descartar, recarregar, excluirPedido,
    abrirCliente, fecharCliente, recarregarCliente, salvarCliente,
    buscarClientes, escolherCliente, clienteNovo, trocarCliente, usarClienteExistente,
    escolher, outraData, escolherPagamento, digitar,
    mudarItem, usarPrecoDaTabela, adicionarItem, duplicarItem, removerItem, alternarItem,
    salvar, salvarComoNovo, adicionarPagamento, removerPagamento,
  };
}

// ── 3. HTML ──────────────────────────────────────────────────────────────────

/** Botão com id estável, para o foco voltar a ele depois de redesenhar. */
function htmlBotao(acao, texto, { valor, campo, uid, marcado, classe = "", rotulo, desligado } = {}) {
  const id = ["b", acao, uid, campo, valor].filter(v => v !== undefined).join("-").replace(/[^\w-]/g, "_");
  const dado = (nome, v) => (v === undefined ? "" : ` data-${nome}="${escapeHtml(v)}"`);
  return `<button type="button" id="${id}" class="${classe}" data-acao="${acao}"${dado("valor", valor)}${dado("campo", campo)}${dado("uid", uid)}` +
    `${marcado === undefined ? "" : ` aria-pressed="${!!marcado}"`}${rotulo ? ` aria-label="${escapeHtml(rotulo)}"` : ""}${desligado ? " disabled" : ""}>${escapeHtml(texto)}</button>`;
}

const idErro = campo => `erro-${campo.replace(/\W/g, "-")}`;
const htmlErro = (campos, campo) => `<span class="cad-erro" id="${idErro(campo)}" data-erro="${campo}">${escapeHtml(campos[campo] ?? "")}</span>`;

function htmlGrupo(rotulo, campos, campoErro, botoes, extra = "") {
  const id = `rotulo-${campoErro.replace(/\W/g, "-")}`;
  return `<div class="cad-campo" role="group" aria-labelledby="${id}" aria-describedby="${idErro(campoErro)}">
    <span class="cad-rotulo" id="${id}">${escapeHtml(rotulo)}</span><div class="cad-opcoes">${botoes.join("")}</div>${extra}${htmlErro(campos, campoErro)}</div>`;
}

function htmlCampo(rotulo, campos, campoErro, caminho, valor, atributos = "", extra = "") {
  const id = `campo-${caminho.replace(/\W/g, "-")}`;
  const comum = `id="${id}" data-campo="${caminho}" aria-describedby="${idErro(campoErro)}"${campos[campoErro] ? ' aria-invalid="true"' : ""} ${atributos}`;
  const controle = /(^|\.)observacao$/.test(caminho)
    ? `<textarea rows="2" ${comum}>${escapeHtml(valor)}</textarea>`
    : `<input ${comum} value="${escapeHtml(valor ?? "")}">`;
  return `<div class="cad-campo"><label class="cad-rotulo" for="${id}">${escapeHtml(rotulo)}</label>${controle}${extra}${htmlErro(campos, campoErro)}</div>`;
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

function htmlCartao(p) {
  const pendencias = p.pendencias.map(c => NOME_PENDENCIA[c] ?? c).join(", ");
  const quando = [p.dia_entrega && dataBr(p.dia_entrega), p.turno, p.modalidade === "entrega" ? "Entrega" : "Retirada"].filter(Boolean).join(" · ");
  const n = p.itens.length;
  return `<button type="button" class="cad-cartao" id="pedido-${Number(p.id)}" data-acao="abrir" data-valor="${Number(p.id)}">
    <span><strong>${escapeHtml(p.cliente?.nome ?? "Sem cliente")}</strong><strong class="valor">${escapeHtml(reais(p.total_centavos))}</strong></span>
    <span class="menor"><span>${escapeHtml(quando)} · ${n} ${n === 1 ? "ovo" : "ovos"}</span>${p.faltante_centavos > 0 ? `<span class="valor cad-falta">falta ${escapeHtml(reais(p.faltante_centavos))}</span>` : "<span>pago</span>"}</span>
    ${pendencias ? `<span class="menor"><span class="cad-pendente">A combinar: ${escapeHtml(pendencias)}</span></span>` : ""}</button>`;
}

function htmlItensDaLista(e) {
  let html = "";
  if (e.erroLista) {
    html += `<div class="cad-aviso" role="alert">${escapeHtml(e.erroLista.mensagem)}${e.erroLista.codigo === "nao_autenticado" ? htmlEntrar() : htmlBotao("atualizar", "Tentar de novo", { classe: "largo" })}</div>`;
  }
  if (!e.pedidos) return html + (e.carregandoLista ? '<p class="cad-vazio" role="status">Carregando pedidos…</p>' : "");
  const lista = filtrarPedidos(e.pedidos, e.busca, e.soPendentes);
  return html + (lista.map(htmlCartao).join("") ||
    `<p class="cad-vazio">${e.pedidos.length ? "Nenhum pedido encontrado." : "Nenhum pedido nesta temporada ainda."}</p>`);
}

function htmlLista(e) {
  const f = e.form;
  const nome = f?.cliente?.nome ?? textoOuNull(f?.cliente_novo?.nome) ?? "sem cliente";
  return `${menu("cadastro")}<header class="cad-topo"><h1>Pedidos ${escapeHtml(e.catalogo.temporada)}</h1>
      ${htmlBotao("tema", "◐", { classe: "icone", rotulo: "Alternar tema claro e escuro" })}
      ${htmlBotao("atualizar", "↻", { classe: "icone", rotulo: "Atualizar lista" })}</header>
    <main class="cad-corpo"${e.enviando ? " inert" : ""}>${htmlAviso(e)}
      ${f ? `<section><h2>Rascunho: ${escapeHtml(nome)}</h2><div class="cad-pilha">${htmlBotao("continuar", "Continuar rascunho", { classe: "principal" })}${htmlBotao("descartar", "Descartar", { classe: "perigo" })}</div></section>` : ""}
      ${htmlBotao("novo", "+ Novo pedido", { classe: f ? "largo" : "principal" })}
      <div class="cad-filtros"><input type="search" id="busca-lista" aria-label="Buscar pedido por nome" placeholder="Buscar por nome" autocomplete="off" value="${escapeHtml(e.busca)}">
      ${htmlBotao("pendentes", "Pendentes", { marcado: e.soPendentes })}</div>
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
    corpo = htmlCampo("Nome", e.campos, "cliente.nome", "cliente_novo.nome", n.nome, 'autocomplete="off" autocapitalize="words"') +
      htmlCampo("Telefone com DDD (opcional)", e.campos, "cliente.telefone", "cliente_novo.telefone", n.telefone, 'type="tel" inputmode="tel" autocomplete="off"') +
      htmlCampo("Endereço (opcional)", e.campos, "cliente.endereco", "cliente_novo.endereco", n.endereco, 'autocomplete="off"') +
      htmlCampo("Cidade (opcional)", e.campos, "cliente.cidade", "cliente_novo.cidade", n.cidade, 'autocomplete="off" autocapitalize="words"') +
      `<div class="cad-campo">${htmlBotao("trocarCliente", "Buscar cliente já cadastrado", { classe: "largo" })}</div>`;
  } else {
    corpo = `<label class="cad-rotulo" for="busca-cliente">Buscar por nome ou telefone</label>
      <input type="search" id="busca-cliente" autocomplete="off" aria-describedby="${idErro("cliente_id")}" value="${escapeHtml(f.busca)}">
      ${htmlErro(e.campos, "cliente_id")}<div id="clientes" class="cad-campo">${htmlClientes(e)}</div>
      ${htmlBotao("clienteNovo", "+ Cliente novo", { classe: "largo" })}`;
  }
  return `<section><h2>Cliente${f.cliente_novo ? " novo" : ""}</h2>${corpo}</section>`;
}

function htmlSecaoEntrega(e) {
  const f = e.form;
  const dia = d => htmlBotao("escolher", dataBr(d), { campo: "dia_entrega", valor: d, marcado: !f.outra_data && f.dia_entrega === d });
  const combinar = (campo, marcado) => htmlBotao("escolher", "A combinar", { campo, valor: "", marcado });
  const modo = (valor, texto) => htmlBotao("escolher", texto, { campo: "modalidade", valor, marcado: f.modalidade === valor });
  const entrega = f.modalidade === "entrega";
  return `<section><h2>Entrega</h2>
    ${htmlGrupo("Dia", e.campos, "dia_entrega", [
      combinar("dia_entrega", !f.outra_data && !f.dia_entrega), ...diasDaSemanaSanta(e.catalogo.data_pascoa).map(dia),
      htmlBotao("outraData", "Outra data", { marcado: f.outra_data }),
    ], f.outra_data ? `<label class="cad-rotulo cad-campo" for="campo-dia_entrega">Outra data</label><input type="date" id="campo-dia_entrega" data-campo="dia_entrega" value="${escapeHtml(f.dia_entrega ?? "")}">` : "")}
    ${htmlGrupo("Turno", e.campos, "turno", [combinar("turno", !f.turno), ...TURNOS.map(t => htmlBotao("escolher", t, { campo: "turno", valor: t, marcado: f.turno === t }))])}
    ${htmlGrupo("Como recebe", e.campos, "modalidade", [modo("entrega", "Entrega"), modo("retirada", "Retirada")])}
    ${entrega ? htmlCampo("Endereço de entrega", e.campos, "endereco_entrega", "endereco", f.endereco, 'placeholder="A combinar" autocomplete="off"') +
      htmlCampo("Cidade", e.campos, "cidade", "cidade", f.cidade, 'autocomplete="off" autocapitalize="words"') : ""}
    ${entrega || f.taxa ? htmlCampo("Taxa de entrega (opcional)", e.campos, "taxa_entrega_centavos", "taxa", f.taxa, 'inputmode="decimal" placeholder="0,00" autocomplete="off"') : ""}
    ${htmlCampo("Observação (opcional)", e.campos, "observacao", "observacao", f.observacao)}</section>`;
}

function htmlDicaPreco(i, original, catalogo) {
  const s = precoASugerir(i, original, catalogo);
  if (s !== null) return htmlBotao("usarPreco", `Usar preço da tabela: ${reais(s)}`, { uid: i.uid });
  return i.tipo_ovo && i.recheio_id && !i.preco && sugerirPreco(i, catalogo) === null ? "Sem preço na tabela. Digite o valor." : "";
}

function htmlItem(e, i, n, original) {
  const cat = e.catalogo;
  const campo = c => `itens.${n}.${c}`;
  const total = e.form.itens.length;
  const preco = lerCentavos(i.preco);
  const titulo = `<button type="button" class="cad-ovo-titulo" id="ovo-${i.uid}" data-acao="alternarItem" data-uid="${i.uid}" aria-expanded="${i.aberto}">
    <span>Ovo ${n + 1}<span class="resumo">${escapeHtml(resumoDoItem(i, cat))}</span></span><span>${preco === null || Number.isNaN(preco) ? "" : escapeHtml(reais(preco))} ${i.aberto ? "▴" : "▾"}</span></button>`;
  if (!i.aberto) return `<div class="cad-ovo">${titulo}</div>`;

  const opcoes = (grupo, c, nenhum) => {
    const botao = (id, nome) => htmlBotao("mudarItem", nome, { uid: i.uid, campo: c, valor: id ?? "", marcado: i[c] === id });
    const lista = cat[grupo].map(o => botao(o.id, o.nome));
    // Opção que saiu do catálogo continua visível e marcada. A salva fica à mão mesmo depois de trocar.
    for (const id of new Set([i[c], original?.[c]])) {
      if (id != null && !acharOpcao(cat, grupo, id)) lista.push(botao(id, nomeOpcao(cat, grupo, id)));
    }
    if (nenhum) lista.unshift(botao(null, nenhum));
    return lista;
  };
  const liga = (c, texto) => htmlBotao("ligarItem", texto, { uid: i.uid, campo: c, marcado: i[c] });
  return `<div class="cad-ovo">${titulo}
    ${htmlGrupo("Tipo", e.campos, campo("tipo_ovo"), TIPOS_OVO.map(t => htmlBotao("mudarItem", t, { uid: i.uid, campo: "tipo_ovo", valor: t, marcado: i.tipo_ovo === t })))}
    ${htmlGrupo("Chocolate", e.campos, campo("chocolate_id"), opcoes("chocolates", "chocolate_id"))}
    ${htmlGrupo(i.meio ? "Recheio: primeira metade" : "Recheio", e.campos, campo("recheio_id"), opcoes("recheios", "recheio_id"))}
    <div class="cad-campo cad-opcoes">${liga("meio", "Meio a meio")}${liga("infantil", "Infantil")}</div>${htmlErro(e.campos, campo("infantil"))}
    ${i.meio ? htmlGrupo("Recheio: segunda metade", e.campos, campo("recheio2_id"), opcoes("recheios", "recheio2_id")) : ""}
    ${htmlGrupo("Docinho (opcional)", e.campos, campo("docinho_id"), opcoes("docinhos", "docinho_id", "Nenhum"))}
    ${htmlGrupo("Casca (opcional)", e.campos, campo("casca_id"), opcoes("cascas", "casca_id", "Nenhuma"))}
    ${htmlCampo("Preço (R$)", e.campos, campo("preco_centavos"), `itens.${i.uid}.preco`, i.preco, 'inputmode="decimal" autocomplete="off"', `<div class="cad-dica" id="dica-preco-${i.uid}">${htmlDicaPreco(i, original, cat)}</div>`)}
    ${i.observacao ? `<p class="cad-dica">Observação do ovo: ${escapeHtml(i.observacao)}</p>` : ""}
    <div class="cad-ovo-acoes">${htmlBotao("duplicarItem", "Duplicar", { uid: i.uid, rotulo: `Duplicar ovo ${n + 1}` })}${total > 1 ? htmlBotao("removerItem", "Remover", { uid: i.uid, classe: "perigo", rotulo: `Remover ovo ${n + 1}` }) : ""}</div></div>`;
}

function htmlSecaoPagamento(e) {
  const f = e.form, p = f.pagamento, o = e.original;
  const tipo = (valor, texto) => htmlBotao("escolherPagamento", texto, { campo: "tipo", valor, marcado: (p.tipo ?? "") === valor });
  const salvos = (o?.pagamentos ?? []).map(g => `<div class="cad-pagamento"><span>${escapeHtml([reais(g.valor_centavos), g.metodo, g.data && dataBr(g.data)].filter(Boolean).join(" · "))}</span>
    ${htmlBotao("removerPagamento", "Remover", { valor: g.id, classe: "perigo", rotulo: `Remover pagamento de ${reais(g.valor_centavos)}` })}</div>`).join("");
  return `<section><h2>Pagamento</h2>${salvos}
    ${htmlGrupo(o ? "Adicionar pagamento" : "Já pagou?", e.campos, "pagamento", o
      ? [tipo("", "Nenhum"), tipo("sinal", "Outro valor"), tipo("total", "Tudo que falta")]
      : [tipo("", "Ainda não"), tipo("sinal", "Sinal"), tipo("total", "Total")])}
    ${p.tipo === "sinal" ? htmlCampo("Valor (R$)", e.campos, "pagamentos.0.valor_centavos", "pagamento.valor", p.valor, 'inputmode="decimal" autocomplete="off"') : ""}
    ${p.tipo === "total" ? htmlErro(e.campos, "pagamentos.0.valor_centavos") : ""}
    ${p.tipo ? htmlGrupo("Método", e.campos, "pagamentos.0.metodo", METODOS.map(m => htmlBotao("escolherPagamento", m, { campo: "metodo", valor: m, marcado: p.metodo === m }))) +
      htmlCampo("Data", e.campos, "pagamentos.0.data", "pagamento.data", p.data, 'type="date"') : ""}
    ${p.tipo && o ? `<div class="cad-campo">${htmlBotao("adicionarPagamento", "Adicionar pagamento", { classe: "largo" })}</div>` : ""}</section>`;
}

function htmlTotais(e) {
  const t = totaisDoForm(e.form, e.original);
  const bloco = (nome, v, classe = "") => `<span>${nome}<strong class="${classe}">${escapeHtml(reais(v))}</strong></span>`;
  return bloco("Total", t.total) + bloco("Pago", t.pago) +
    (t.faltante < 0 ? bloco("Pago a mais", -t.faltante) : bloco("Falta", t.faltante, t.faltante ? "cad-falta" : ""));
}

function htmlForm(e, itemOriginal) {
  const f = e.form;
  const corpo = `${htmlSecaoCliente(e)}
    <section><h2>Ovos</h2>${f.itens.map((i, n) => htmlItem(e, i, n, itemOriginal(i))).join("")}${htmlErro(e.campos, "itens")}${htmlBotao("adicionarItem", "+ Outro ovo", { classe: "largo" })}</section>
    ${htmlSecaoEntrega(e)}${htmlSecaoPagamento(e)}
    ${f.pedido_id ? htmlBotao("excluirPedido", "Excluir pedido", { classe: "largo perigo" }) : ""}`;
  // Erro da API em campo que não está na tela ainda precisa ser lido.
  const soltos = Object.entries(e.campos).filter(([c]) => !corpo.includes(`data-erro="${escapeHtml(c)}"`));
  return `<header class="cad-topo">${htmlBotao("voltar", "‹", { classe: "icone", rotulo: "Voltar para a lista", desligado: e.enviando })}<h1>${f.pedido_id ? "Editar pedido" : "Novo pedido"}</h1></header>
    <main class="cad-corpo"${e.enviando ? " inert" : ""}>${corpo}</main>
    <footer class="cad-rodape"><div id="aviso">${htmlAviso(e)}${soltos.length ? `<ul class="cad-aviso">${soltos.map(([, m]) => `<li>${escapeHtml(m)}</li>`).join("")}</ul>` : ""}</div>
      <div class="cad-totais" id="totais">${htmlTotais(e)}</div>
      ${htmlBotao("salvar", e.enviando ? "Enviando…" : e.aviso?.codigo === "sem_conexao" ? "Tentar salvar de novo" : "Salvar pedido", { classe: "principal", desligado: e.enviando })}</footer>`;
}

function htmlCliente(e) {
  const c = e.edicao.campos;
  const campo = (nome, rotulo, atributos) => htmlCampo(rotulo, e.campos, nome, `edicao.${nome}`, c[nome], `${atributos} autocomplete="off"`);
  return `<header class="cad-topo">${htmlBotao("fecharCliente", "‹", { classe: "icone", rotulo: "Voltar para o pedido", desligado: e.enviando })}<h1>Corrigir cliente</h1></header>
    <main class="cad-corpo"${e.enviando ? " inert" : ""}><section>
      ${campo("nome", "Nome", 'autocapitalize="words"')}
      ${campo("telefone", "Telefone com DDD (opcional)", 'type="tel" inputmode="tel"')}
      ${campo("endereco", "Endereço (opcional)", "")}
      ${campo("cidade", "Cidade (opcional)", 'autocapitalize="words"')}
      ${campo("observacao", "Observação sobre o cliente (opcional)", "")}</section></main>
    <footer class="cad-rodape"><div id="aviso">${htmlAviso(e)}</div>
      ${htmlBotao("salvarCliente", e.enviando ? "Enviando…" : "Salvar cadastro", { classe: "principal", desligado: e.enviando })}</footer>`;
}

function htmlSalvo(e) {
  const p = e.salvo;
  const texto = textoWhatsApp(p, e.catalogo, e.sessao?.pix_chave);
  const link = linkWhatsApp(p.cliente?.telefone, texto);
  return `<header class="cad-topo"><h1 tabindex="-1" id="titulo-salvo">Pedido salvo ✓</h1></header>
    <main class="cad-corpo"><section class="cad-pilha">
      ${p.pendencias.length ? `<p class="cad-pendente">A combinar: ${escapeHtml(p.pendencias.map(c => NOME_PENDENCIA[c] ?? c).join(", "))}</p>` : ""}
      ${link ? `<a class="cad-botao principal" id="link-whatsapp" href="${escapeHtml(link)}" target="_blank" rel="noopener">Confirmar no WhatsApp</a>` : '<p class="cad-dica">Cliente sem telefone. Copie o texto e cole na conversa.</p>'}
      ${htmlBotao("copiar", "Copiar texto", { classe: link ? "largo" : "principal" })}
      <p class="cad-dica" id="copia" role="status"></p>
      <div class="cad-texto" id="texto-whatsapp">${escapeHtml(texto)}</div>
      ${htmlBotao("novo", "+ Novo pedido", { classe: "largo" })}
      ${htmlBotao("editarSalvo", "Editar este pedido", { classe: "largo" })}
      ${htmlBotao("voltar", "Ver todos os pedidos", { classe: "largo" })}</section></main>`;
}

function htmlTela(e, itemOriginal) {
  if (e.tela === "form") return htmlForm(e, itemOriginal);
  if (e.tela === "cliente") return htmlCliente(e);
  if (e.tela === "salvo") return htmlSalvo(e);
  if (e.tela === "lista") return htmlLista(e);
  if (e.tela === "falha") return `<main class="cad-corpo"><div class="cad-vazio">${htmlAviso(e)}${htmlBotao("comecar", "Tentar de novo", { classe: "largo" })}</div></main>`;
  return '<p class="cad-vazio" role="status">Carregando…</p>';
}

// ── 4. PÁGINA ────────────────────────────────────────────────────────────────

function alternarTema() {
  const novo = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", novo);
  localStorage.setItem("theme", novo);
}

/** Tira da tela os erros que já não estão em `campos`, sem redesenhar. */
function apagarErrosCorrigidos(raiz, campos) {
  for (const erro of raiz.querySelectorAll("[data-erro]")) {
    if (campos[erro.dataset.erro] || !erro.textContent) continue;
    erro.textContent = "";
    raiz.querySelector(`[aria-describedby="${erro.id}"]`)?.removeAttribute("aria-invalid");
  }
}

function mostrarPrimeiroErro(raiz) {
  [...raiz.querySelectorAll("[data-erro]")].find(x => x.textContent)?.parentElement.scrollIntoView({ block: "center" });
}

function iniciar() {
  const raiz = document.getElementById("cadastro");
  const el = id => document.getElementById(id);
  const cad = criarCadastro({ guarda: sessionStorage, aoMudar: desenhar, confirmar: m => window.confirm(m) });
  const e = cad.estado;
  let telaAnterior, avisoAnterior;

  function desenhar(parte) {
    if (parte === "lista" && el("lista-pedidos")) { el("lista-pedidos").innerHTML = htmlItensDaLista(e); return; }
    if (parte === "clientes" && el("clientes")) { el("clientes").innerHTML = htmlClientes(e); return; }
    if (parte === "campos") return atualizarCampos();
    const foco = document.activeElement?.id;
    raiz.innerHTML = htmlTela(e, cad.itemOriginal);
    if (e.tela !== telaAnterior) {
      const veioDoCliente = telaAnterior === "cliente";
      telaAnterior = e.tela;
      window.scrollTo(0, 0);
      // O botão voltar do celular leva à lista em vez de sair da página.
      if (["form", "cliente", "salvo"].includes(e.tela) && !history.state?.cadastro) history.pushState({ cadastro: true }, "");
      // O cadastro do cliente tem página própria no histórico: dele, o voltar leva ao pedido.
      if (e.tela === "cliente" && !history.state.cliente) history.pushState({ cadastro: true, cliente: true }, "");
      if (veioDoCliente && history.state?.cliente) history.back();
      if (e.tela === "form" && !e.form.pedido_id && !e.form.cliente && !e.form.cliente_novo) el("busca-cliente")?.focus();
      if (e.tela === "form" && veioDoCliente) el("b-abrirCliente")?.focus({ preventScroll: true });
      if (e.tela === "salvo") el("titulo-salvo").focus();
    } else if (foco) el(foco)?.focus({ preventScroll: true });
    if (e.aviso && e.aviso !== avisoAnterior) mostrarPrimeiroErro(raiz);
    avisoAnterior = e.aviso;
  }

  /** Durante a digitação nada é redesenhado, para não fechar o teclado: só o que depende do valor. */
  function atualizarCampos() {
    const f = e.form;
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

  const valorDoBotao = ({ campo, valor }) => (valor === "" ? null : /_id$/.test(campo) ? Number(valor) : valor);
  const acoes = {
    tema: alternarTema, copiar,
    entrar: () => location.reload(), // o Access mostra o login e volta para cá; o rascunho fica na aba
    comecar: () => cad.carregarInicio(), atualizar: cad.carregarLista,
    pendentes: () => { e.soPendentes = !e.soPendentes; desenhar("tudo"); },
    voltar: () => (history.state?.cadastro ? history.back() : cad.voltar()),
    editarSalvo: () => cad.abrir(e.salvo.id),
    abrir: d => cad.abrir(Number(d.valor)),
    excluirPedido: async () => {
      await cad.excluirPedido();
      // A lista já está na tela: tira do histórico a página do formulário.
      if (e.tela === "lista" && history.state?.cadastro) history.back();
    },
    escolherCliente: d => cad.escolherCliente(Number(d.valor)),
    clienteNovo: () => { cad.clienteNovo(); el(e.form.cliente_novo.nome ? "campo-cliente_novo-telefone" : "campo-cliente_novo-nome").focus(); },
    trocarCliente: () => { cad.trocarCliente(); el("busca-cliente").focus(); },
    buscarDeNovo: () => cad.buscarClientes(e.form.busca, 0),
    escolher: d => cad.escolher(d.campo, valorDoBotao(d)),
    escolherPagamento: d => { cad.escolherPagamento(d.campo, valorDoBotao(d)); if (d.valor === "sinal") el("campo-pagamento-valor").focus(); },
    mudarItem: d => cad.mudarItem(Number(d.uid), d.campo, valorDoBotao(d)),
    ligarItem: d => {
      const i = e.form.itens.find(x => x.uid === Number(d.uid));
      cad.mudarItem(i.uid, d.campo, d.campo === "meio" ? !i.meio : i.infantil ? 0 : 1);
    },
    usarPreco: d => cad.usarPrecoDaTabela(Number(d.uid)),
    alternarItem: d => cad.alternarItem(Number(d.uid)),
    duplicarItem: d => cad.duplicarItem(Number(d.uid)),
    removerItem: d => cad.removerItem(Number(d.uid)),
    removerPagamento: d => cad.removerPagamento(Number(d.valor)),
  };
  for (const nome of ["novo", "continuar", "descartar", "recarregar", "usarClienteExistente", "outraData", "adicionarItem", "adicionarPagamento", "salvar", "salvarComoNovo", "abrirCliente", "fecharCliente", "recarregarCliente", "salvarCliente"]) {
    acoes[nome] = () => cad[nome]();
  }

  raiz.addEventListener("click", ev => {
    const b = ev.target.closest("[data-acao]");
    if (b && !b.disabled) acoes[b.dataset.acao](b.dataset);
  });
  raiz.addEventListener("input", ev => {
    const c = ev.target;
    if (c.id === "busca-lista") { e.busca = c.value; desenhar("lista"); }
    else if (c.id === "busca-cliente") cad.buscarClientes(c.value);
    else if (c.dataset.campo) cad.digitar(c.dataset.campo, c.value);
  });
  raiz.addEventListener("focusout", () => { if (e.tela === "form") setTimeout(() => e.tela === "form" && el("totais") && atualizarCampos()); });
  window.addEventListener("popstate", () => {
    if (e.tela === "cliente") {
      if (!cad.fecharCliente()) history.pushState({ cadastro: true, cliente: true }, "");
      return;
    }
    if (history.state?.cadastro) return; // chegou à página do próprio pedido
    if (e.tela !== "form" && e.tela !== "salvo") return;
    if (!cad.voltar()) history.pushState({ cadastro: true }, "");
  });

  // O link vale uma vez: sai do endereço para não reabrir o pedido a cada recarga.
  const pedido = new URLSearchParams(location.search).get("pedido");
  if (pedido !== null) history.replaceState(history.state, "", location.pathname);
  cad.carregarInicio(/^[1-9]\d{0,14}$/.test(pedido ?? "") ? Number(pedido) : null);
}

if (typeof document !== "undefined" && document.getElementById("cadastro")) iniciar();
