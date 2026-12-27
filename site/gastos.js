// Gastos pelo celular. Carregar depois de comum.js e cadastro.js, de onde vêm os valores em centavos,
// os campos em HTML, o rascunho e o limite de espera. Contrato em docs/api.md.
//
//   1. Funções puras
//   2. criarGastos(): estado e fluxos, sem DOM (testável com fetch simulado)
//   3. html*(): estado → HTML; todo dado passa por escapeHtml()
//   4. iniciarGastos(): liga o estado à página

const SEM_CATEGORIA = "sem"; // só em gasto importado
const DETALHES_GASTO = ["quantidade", "unitario", "volume", "parcelas", "banco", "desconto", "observacao"];
/** Campo da tela → campo da API, quando o nome muda. */
const CAMPO_API_GASTO = { valor: "valor_total_centavos", unitario: "valor_unitario_centavos" };

// ── 1. FUNÇÕES PURAS ─────────────────────────────────────────────────────────

/** "24", "1,5", "0.5" e "1.500" (mil e quinhentos) → número. Vazio → null; inválido → NaN. */
function lerQuantidade(texto) {
  const s = String(texto ?? "").trim();
  if (!s) return null;
  if (/^[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/.test(s)) return Number(s.replace(/\./g, "").replace(",", "."));
  return /^\d{1,9}([.,]\d+)?$/.test(s) ? Number(s.replace(",", ".")) : NaN;
}

/** O contrário de lerQuantidade: sempre com vírgula, para o ponto não virar milhar. */
function textoQuantidade(n) {
  return n == null ? "" : String(n).replace(".", ",");
}

function lerParcelas(texto) {
  const s = String(texto ?? "").trim();
  if (!s) return null;
  return /^\d{1,3}$/.test(s) && Number(s) >= 1 ? Number(s) : NaN;
}

function gastoVazio(hoje, chave = null) {
  return {
    id: null, versao: null, chave_envio: chave, incerto: false, detalhes: false,
    enviados: [], // correções sem resposta: como estava a tela em cada envio
    categoria: null, produto: "", valor: "", loja: "", metodo: null, data: hoje,
    quantidade: "", unitario: "", volume: "", parcelas: "", banco: "", desconto: "", observacao: "",
  };
}

function formDoGasto(g) {
  const centavos = v => (v == null ? "" : textoCentavos(v));
  const f = {
    ...gastoVazio(""), id: g.id, versao: g.versao,
    categoria: g.categoria ?? null, produto: g.produto ?? "", valor: centavos(g.valor_total_centavos),
    loja: g.loja ?? "", metodo: g.metodo ?? null, data: g.data ?? "",
    quantidade: textoQuantidade(g.quantidade), unitario: centavos(g.valor_unitario_centavos), volume: g.volume ?? "",
    parcelas: textoQuantidade(g.parcelas), banco: g.banco ?? "", desconto: g.desconto ?? "", observacao: g.observacao ?? "",
  };
  f.detalhes = DETALHES_GASTO.some(c => f[c]);
  return f;
}

/** Os campos como a API os grava. */
function camposDoGasto(f) {
  return {
    data: f.data || null, categoria: f.categoria, produto: textoOuNull(f.produto), volume: textoOuNull(f.volume), loja: textoOuNull(f.loja),
    quantidade: lerQuantidade(f.quantidade), valor_unitario_centavos: lerCentavos(f.unitario), valor_total_centavos: lerCentavos(f.valor),
    metodo: f.metodo, parcelas: lerParcelas(f.parcelas), banco: textoOuNull(f.banco), desconto: textoOuNull(f.desconto),
    observacao: textoOuNull(f.observacao),
  };
}

/** Corpo de PATCH /api/gastos/:id só com o que mudou, ou null. */
function montarAlteracaoGasto(f, original) {
  const corpo = diferenca(camposDoGasto(f), camposDoGasto(formDoGasto(original)));
  return Object.keys(corpo).length ? { versao: f.versao, ...corpo } : null;
}

/** Quantidade × valor unitário em centavos, só quando dá um total diferente do digitado. */
function sugerirTotal(f) {
  const quantidade = lerQuantidade(f.quantidade), unitario = lerCentavos(f.unitario);
  if (!(quantidade > 0) || !(unitario > 0)) return null;
  // toFixed tira a sobra binária: 1,005 × 100 é 100,49999… em ponto flutuante.
  const total = Math.round(Number((quantidade * unitario).toFixed(4)));
  return total === lerCentavos(f.valor) ? null : total;
}

function validarGasto(f) {
  const c = camposDoGasto(f), campos = {};
  if (!c.categoria) campos.categoria = "Escolha a categoria.";
  if (c.valor_total_centavos === null || Number.isNaN(c.valor_total_centavos)) campos.valor_total_centavos = "Digite o valor total, como 35 ou 35,50.";
  if (Number.isNaN(c.quantidade)) campos.quantidade = "Digite um número, como 2 ou 1,5.";
  if (Number.isNaN(c.valor_unitario_centavos)) campos.valor_unitario_centavos = "Digite um valor, como 6 ou 6,50.";
  if (Number.isNaN(c.parcelas)) campos.parcelas = "Digite um número inteiro, a partir de 1.";
  return campos;
}

function filtrarGastos(gastos, busca, categoria) {
  const termo = semAcento(busca);
  return gastos.filter(g => (!categoria || (g.categoria ?? SEM_CATEGORIA) === categoria) &&
    [g.produto, g.loja, g.observacao].some(v => semAcento(v).includes(termo)));
}

const somarGastos = gastos => gastos.reduce((s, g) => s + g.valor_total_centavos, 0);
const nomeDoGasto = g => g.produto ?? g.categoria ?? "Gasto sem nome";

// ── 2. ESTADO E FLUXOS ───────────────────────────────────────────────────────

/** aoMudar(parte): "tudo", "lista", "campos" (digitação) ou "aba" (aviso de outra aba). guarda segue a interface de localStorage. */
function criarGastos({ guarda, aoMudar = () => {}, confirmar = () => true, chave = gerarChave, hoje = hojeEmSaoPaulo, agora = Date.now, limiteMs = LIMITE_MS }) {
  const e = {
    tela: "lista", temporada: null, gastos: null, carregando: false, erroLista: null, busca: "", categoria: null,
    form: null, original: null, enviando: false, aviso: null, campos: {},
    outraAba: null, // "mudou" ou "sumiu": outra aba mexeu no rascunho, e o desta tela não está sendo guardado
  };
  const chamar = (...args) => apiComLimite(limiteMs, ...args);

  const rascunho = criarRascunho(guarda, CHAVE_RASCUNHO_GASTO, agora);
  function guardar() { e.outraAba = rascunho.gravar(temMudanca() ? { form: e.form, original: e.original } : null); }
  const mudou = (parte = "tudo") => { guardar(); aoMudar(parte); };

  function temMudanca() {
    const f = e.form;
    if (!f) return false;
    if (f.incerto) return true;
    if (e.original) return !!montarAlteracaoGasto(f, e.original);
    // Só a data, que já vem preenchida, não é um gasto começado.
    return Object.keys(diferenca(camposDoGasto(f), camposDoGasto(gastoVazio(f.data)))).length > 0;
  }

  const recusouTrocar = async () => !await confirmar("Há um gasto que não foi salvo. Descartar e continuar?");

  function mostrarErro(erro) {
    const conhecido = erro instanceof ErroDaApi;
    if (!conhecido) console.error(erro);
    e.campos = conhecido ? erro.campos : {};
    e.aviso = conhecido ? { codigo: erro.codigo, mensagem: erro.message } : { codigo: "erro_interno", mensagem: "Algo deu errado. Tente de novo." };
    abrirDetalhesComErro();
  }

  function abrirDetalhesComErro() {
    if (e.form && DETALHES_GASTO.some(c => e.campos[CAMPO_API_GASTO[c] ?? c])) e.form.detalhes = true;
  }

  // ── Lista ──

  let vezLista = 0;

  /** Lê a lista da API. Uma resposta antiga não cobre a nova nem o que foi gravado depois dela. */
  async function lerLista() {
    const vez = ++vezLista;
    const [catalogo, { gastos }] = await Promise.all([
      e.temporada ? null : chamar("GET", "catalogo"),
      chamar("GET", e.temporada ? `gastos?temporada=${encodeURIComponent(e.temporada)}` : "gastos"),
    ]);
    if (catalogo) e.temporada = catalogo.temporada;
    if (vez === vezLista) { e.gastos = gastos; e.erroLista = null; }
    return gastos;
  }

  async function carregar() {
    const primeira = !e.temporada; // a primeira carga também traz a temporada, que fica no título
    e.carregando = true;
    e.erroLista = null;
    if (e.tela === "lista") aoMudar("lista");
    try { await lerLista(); }
    catch (erro) { e.erroLista = { codigo: erro.codigo, mensagem: erro.message }; }
    e.carregando = false;
    if (e.tela === "lista") aoMudar(primeira ? "tudo" : "lista");
  }

  async function carregarInicio() {
    apagarRascunhosVencidos(guarda, agora());
    restaurar();
    aoMudar("tudo");
    await carregar();
  }

  // ── Rascunho e outras abas (como no cadastro) ──

  function restaurar() {
    const r = rascunho.abrir();
    if (r) Object.assign(e, { tela: "form", form: r.form, original: r.original, aviso: null, campos: {} });
    return !!r;
  }

  function conferirAba() {
    if (!e.form) return;
    guardar();
    aoMudar("aba");
  }

  async function usarOutraAba() {
    if (e.enviando || !await confirmar("Usar o que está na outra aba? O que está nesta tela será perdido.")) return;
    if (!restaurar()) Object.assign(e, { tela: "lista", form: null, original: null, aviso: null, campos: {} });
    mudou();
  }

  async function ficarComEste() {
    if (e.outraAba === "mudou" && !await confirmar("Guardar o que está nesta tela? O rascunho da outra aba será apagado.")) return;
    rascunho.assumir();
    mudou();
  }

  function voltouAoApp() {
    conferirAba();
    if (e.tela === "lista" && !e.enviando) return carregar();
  }

  // ── Navegação ──

  function abrirForm(form, original) {
    Object.assign(e, { tela: "form", form, original, aviso: null, campos: {} });
    mudou();
  }

  async function novo() {
    if (!e.enviando && !(temMudanca() && await recusouTrocar())) abrirForm(gastoVazio(hoje(), chave()), null);
  }

  async function abrir(id) {
    if (e.enviando) return;
    if (e.form?.id === id) return continuar();
    const g = e.gastos.find(x => x.id === id);
    if (g && !(temMudanca() && await recusouTrocar())) abrirForm(formDoGasto(g), g);
  }

  function continuar() { Object.assign(e, { tela: "form", aviso: null }); aoMudar("tudo"); }

  function voltar() {
    if (e.enviando) return false;
    if (!temMudanca()) Object.assign(e, { form: null, original: null });
    Object.assign(e, { tela: "lista", aviso: null, campos: {} });
    mudou();
    carregar();
    return true;
  }

  async function descartar() {
    if (e.enviando || !await confirmar("Descartar o que não foi salvo?")) return;
    Object.assign(e, { form: null, original: null });
    mudou();
    return carregar(); // um envio sem resposta pode ter entrado
  }

  async function recarregar() {
    if (e.enviando || !await confirmar("Recarregar o gasto? O que você mudou aqui será perdido.")) return;
    Object.assign(e, { enviando: true, aviso: null });
    mudou();
    try {
      const g = (await lerLista()).find(x => x.id === e.form.id);
      if (g) Object.assign(e, { form: formDoGasto(g), original: g, campos: {} });
      else e.aviso = { codigo: "nao_encontrado", mensagem: "Este gasto foi excluído." };
    } catch (erro) { mostrarErro(erro); }
    e.enviando = false;
    mudou();
  }

  // ── Campos ──

  function digitar(campo, valor) {
    e.form[campo] = valor;
    delete e.campos[CAMPO_API_GASTO[campo] ?? campo];
    mudou("campos");
  }

  /** Categoria ou método. Tocar de novo no método marcado desmarca. */
  function escolher(campo, valor) {
    e.form[campo] = campo === "metodo" && e.form.metodo === valor ? null : valor;
    delete e.campos[campo];
    mudou();
  }

  function alternarDetalhes() { e.form.detalhes = !e.form.detalhes; mudou(); }

  function usarTotal() {
    const total = sugerirTotal(e.form);
    if (total === null) return;
    e.form.valor = textoCentavos(total);
    delete e.campos.valor_total_centavos;
    mudou();
  }

  // ── Salvar e excluir ──

  /** Põe na lista o que acabou de ser gravado, sem esperar a recarga. */
  function atualizarNaLista(gasto) {
    vezLista++;
    if (!e.gastos) return;
    const existe = e.gastos.some(g => g.id === gasto.id);
    e.gastos = existe ? e.gastos.map(g => (g.id === gasto.id ? gasto : g)) : [gasto, ...e.gastos];
  }

  function concluir(mensagem) {
    Object.assign(e, { tela: "lista", form: null, original: null, campos: {}, aviso: { codigo: "ok", mensagem } });
  }

  async function enviarNovo() {
    const f = e.form;
    // Marcado antes de enviar: se a aba recarregar no meio, o rascunho sabe que pode já ter gravado.
    const incertoAntes = f.incerto;
    f.incerto = true;
    guardar();
    try {
      return (await chamar("POST", "gastos", { chave_envio: f.chave_envio, temporada: e.temporada, ...camposDoGasto(f) })).gasto;
    } catch (erro) {
      if (!resultadoIncerto(erro)) f.incerto = incertoAntes;
      throw erro;
    }
  }

  /**
   * Devolve o gasto gravado, ou null se ela precisa conferir antes. Num reenvio, a API devolve o que o primeiro
   * envio gravou: o formulário passa a editar esse gasto, e o que mudou depois vai por PATCH.
   */
  async function lancar() {
    const f = e.form;
    const gasto = await enviarNovo();
    if (!montarAlteracaoGasto(f, gasto)) return gasto;
    Object.assign(f, { id: gasto.id, versao: gasto.versao, incerto: false });
    e.original = gasto;
    guardar();
    if (gasto.versao === 1) return alterar();
    // Alguém já corrigiu o gasto gravado: gravar por cima sem perguntar apagaria essa correção.
    e.aviso = {
      codigo: "ja_gravado",
      mensagem: "Este gasto já tinha sido gravado e depois foi corrigido em outro lugar. O que você preencheu continua na tela: confira e salve de novo.",
    };
    return null;
  }

  /** O gasto desta chave foi gravado e depois excluído: só com um toque dela vira outro gasto. */
  function salvarComoNovo() {
    if (e.enviando || e.form.id) return;
    Object.assign(e.form, { chave_envio: chave(), incerto: false });
    return salvar();
  }

  async function alterar() {
    const f = e.form;
    const incertoAntes = f.incerto;
    const diferente = montarAlteracaoGasto(f, e.original);
    if (!diferente && !incertoAntes) return e.original;
    // Marcado e lembrado antes de enviar, para reconhecer este envio se a resposta se perder.
    const { enviados, ...tela } = f;
    Object.assign(f, { incerto: true, enviados: [...(incertoAntes ? enviados : []), { ...tela }] });
    guardar();
    // Depois de um envio sem resposta, vai mesmo sem diferença: a versão diz se aquele envio entrou.
    try { return (await chamar("PATCH", `gastos/${f.id}`, diferente ?? { versao: f.versao })).gasto; }
    catch (erro) {
      if (!resultadoIncerto(erro)) f.incerto = incertoAntes;
      if (erro.codigo !== "versao_desatualizada") throw erro;
      const atual = (await lerLista()).find(g => g.id === f.id);
      if (atual && !montarAlteracaoGasto(f, atual)) return atual;
      // Só segue se o gravado é exatamente o de um envio nosso; qualquer diferença é de outra pessoa.
      if (!atual || !f.enviados.some(x => !montarAlteracaoGasto(x, atual))) throw erro;
      Object.assign(f, { versao: atual.versao, incerto: false, enviados: [] });
      e.original = atual;
      return alterar();
    }
  }

  async function salvar() {
    const f = e.form;
    if (!f || e.enviando) return;
    e.campos = validarGasto(f);
    if (Object.keys(e.campos).length) {
      e.aviso = { codigo: "dados_invalidos", mensagem: "Confira os campos marcados." };
      abrirDetalhesComErro();
      return mudou();
    }
    Object.assign(e, { enviando: true, aviso: null });
    mudou();
    try {
      const gasto = f.id ? await alterar() : await lancar();
      if (gasto) {
        atualizarNaLista(gasto);
        concluir(`Gasto salvo: ${nomeDoGasto(gasto)}, ${reais(gasto.valor_total_centavos)}.`);
      }
    } catch (erro) {
      mostrarErro(erro);
      if (erro.codigo === "nao_encontrado") {
        e.aviso = f.id
          ? { codigo: "nao_encontrado", mensagem: "Este gasto foi excluído." }
          : { codigo: "excluido", mensagem: "Este gasto já tinha sido gravado e depois foi excluído." };
      }
    }
    e.enviando = false;
    mudou();
    if (e.tela === "lista") await carregar();
  }

  async function excluir() {
    const f = e.form, o = e.original;
    if (!f?.id || e.enviando) return;
    if (!await confirmar(`Excluir o gasto ${nomeDoGasto(o)}, de ${reais(o.valor_total_centavos)}?`)) return;
    Object.assign(e, { enviando: true, aviso: null, campos: {} });
    mudou();
    const sair = mensagem => {
      vezLista++;
      e.gastos = e.gastos && e.gastos.filter(g => g.id !== f.id);
      concluir(mensagem);
    };
    try {
      await chamar("DELETE", `gastos/${f.id}?versao=${f.versao}`);
      sair(`Gasto excluído: ${nomeDoGasto(o)}.`);
    } catch (erro) {
      // Inclui a exclusão anterior cuja resposta se perdeu.
      if (erro.codigo === "nao_encontrado") sair("Este gasto já estava excluído.");
      else {
        mostrarErro(erro);
        if (resultadoIncerto(erro)) e.aviso = { codigo: "exclusao_incerta", mensagem: "Sem resposta. Não deu para confirmar a exclusão. Toque em “Excluir gasto” de novo para conferir." };
      }
    }
    e.enviando = false;
    mudou();
    if (e.tela === "lista") await carregar();
  }

  return {
    estado: e, temMudanca, carregarInicio, carregar, novo, abrir, continuar, voltar, descartar, recarregar,
    conferirAba, usarOutraAba, ficarComEste, voltouAoApp,
    digitar, escolher, alternarDetalhes, usarTotal, salvar, salvarComoNovo, excluir,
  };
}

// ── 3. HTML ──────────────────────────────────────────────────────────────────

function htmlAvisoGasto(e) {
  const a = e.aviso;
  if (!a) return "";
  const guardado = e.form && ["sem_conexao", "nao_autenticado"].includes(a.codigo) ? " O que você preencheu está guardado." : "";
  const acao = a.codigo === "nao_autenticado" ? htmlEntrar()
    : a.codigo === "versao_desatualizada" ? htmlBotao("recarregar", "Recarregar o gasto", { classe: "largo" })
    : a.codigo === "excluido" ? htmlBotao("salvarComoNovo", "Lançar como gasto novo", { classe: "largo" }) : "";
  return `<div class="cad-aviso" role="${a.codigo === "ok" ? "status" : "alert"}">${escapeHtml(a.mensagem + guardado)}${acao}</div>`;
}

function htmlCartaoGasto(g) {
  const quando = [g.data ? dataBr(g.data) : "Sem data", g.loja, g.metodo].filter(Boolean).join(" · ");
  const cor = corDaCategoria(g.categoria);
  return `<button type="button" class="cad-cartao gas-cartao" style="--cor:var(--${cor})" id="gasto-${Number(g.id)}" data-acao="abrir" data-valor="${Number(g.id)}">
    <span><strong>${g.produto ? "" : quadradinho(cor)}${escapeHtml(nomeDoGasto(g))}</strong><strong class="valor">${escapeHtml(reais(g.valor_total_centavos))}</strong></span>
    <span class="menor">${escapeHtml(quando)}</span>${g.produto ? `<span class="menor gas-categoria">${quadradinho(cor)}${escapeHtml(g.categoria ?? "Sem categoria")}</span>` : ""}</button>`;
}

/** Total em destaque e uma barra com a parte de cada categoria. Com filtro, a barra é a parte dele na temporada. */
function htmlResumoDosGastos(todos, lista, filtrando) {
  const total = somarGastos(todos);
  const partes = [...CATEGORIAS_GASTO, null].map(c => ({
    nome: c ?? "Sem categoria", cor: corDaCategoria(c),
    valor: somarGastos(lista.filter(g => (CATEGORIAS_GASTO.includes(g.categoria) ? g.categoria : null) === c)),
  }));
  return `<div class="gas-resumo"><p><span>${filtrando ? "Total deste filtro" : "Total da temporada"}</span><span>${lista.length} ${lista.length === 1 ? "gasto" : "gastos"}</span></p>
    <strong>${escapeHtml(reais(somarGastos(lista)))}</strong>${total > 0 ? htmlBarra(partes, total, reais) : ""}
    ${filtrando ? `<small>de ${escapeHtml(reais(total))} na temporada</small>` : ""}</div>`;
}

const htmlResumoDaTela = e => (e.gastos?.length
  ? htmlResumoDosGastos(e.gastos, filtrarGastos(e.gastos, e.busca, e.categoria), !!(e.categoria || semAcento(e.busca))) : "");

function htmlListaDeGastos(e) {
  let html = "";
  if (e.erroLista) {
    html += `<div class="cad-aviso" role="alert">${escapeHtml(e.erroLista.mensagem)}${e.erroLista.codigo === "nao_autenticado" ? htmlEntrar() : htmlBotao("atualizar", "Tentar de novo", { classe: "largo" })}</div>`;
  }
  if (!e.gastos) return html + (e.carregando ? '<p class="cad-vazio" role="status">Carregando gastos…</p>' : "");
  const lista = filtrarGastos(e.gastos, e.busca, e.categoria);
  return html + (lista.map(htmlCartaoGasto).join("") || `<p class="cad-vazio">${e.gastos.length ? "Nenhum gasto encontrado." : "Nenhum gasto nesta temporada ainda."}</p>`);
}

function htmlTelaLista(e) {
  const f = e.form;
  const opcao = (valor, nome) => `<option value="${escapeHtml(valor)}"${(e.categoria ?? "") === valor ? " selected" : ""}>${escapeHtml(nome)}</option>`;
  const semCategoria = e.categoria === SEM_CATEGORIA || e.gastos?.some(g => !g.categoria);
  return `<header class="topo">${menu("gastos")}<h1>Gastos</h1>
      ${htmlBotaoTopo("atualizar", "atualizar", "Atualizar lista")}</header>
    <main class="cad-corpo">${htmlLugarOutraAba(e)}${htmlAvisoGasto(e)}
      <div id="resumo-gastos">${htmlResumoDaTela(e)}</div>
      ${f ? `<section class="cad-rascunho"><h2>Não salvo: ${escapeHtml(textoOuNull(f.produto) ?? f.categoria ?? "gasto")}</h2><div>${htmlBotao("continuar", "Continuar")}${htmlBotao("descartar", "Descartar", { classe: "perigo" })}</div></section>` : ""}
      <div class="cad-filtros gas-filtros">${htmlBotao("novo", "+ Novo gasto", { classe: "principal" })}
      <input type="search" id="busca-gasto" aria-label="Buscar por produto, loja ou observação" placeholder="Buscar produto ou loja" autocomplete="off" value="${escapeHtml(e.busca)}">
      <select id="filtro-categoria" aria-label="Filtrar por categoria">${opcao("", "Todas as categorias")}${CATEGORIAS_GASTO.map(c => opcao(c, c)).join("")}${semCategoria ? opcao(SEM_CATEGORIA, "Sem categoria") : ""}</select></div>
      <div id="lista-gastos">${htmlListaDeGastos(e)}</div></main>`;
}

function htmlSugestaoTotal(f) {
  const total = sugerirTotal(f);
  return total === null ? "" : htmlBotao("usarTotal", `Usar como valor total: ${reais(total)}`);
}

function htmlFormGasto(e) {
  const f = e.form;
  const campo = (nome, rotulo, atributos = "", extra = "") =>
    htmlCampo(rotulo, e.campos, CAMPO_API_GASTO[nome] ?? nome, nome, f[nome], `autocomplete="off" ${atributos}`, extra);
  const opcoes = (nome, valores) => valores.map(v => htmlBotao("escolher", v, { campo: nome, valor: v, marcado: f[nome] === v }));
  const detalhes = !f.detalhes ? "" : `<div class="cad-pares">${campo("quantidade", "Quantidade", 'inputmode="decimal"') +
    campo("unitario", "Valor unitário (R$)", 'inputmode="decimal"', `<div class="cad-dica" id="dica-total">${htmlSugestaoTotal(f)}</div>`) +
    campo("volume", "Volume", 'placeholder="Ex.: 395 g"') + campo("parcelas", "Parcelas", 'inputmode="numeric"') +
    campo("banco", "Banco") + campo("desconto", "Desconto")}</div>${campo("observacao", "Observação")}`;
  const corpo = `<section>
      ${htmlGrupo("Categoria", e.campos, "categoria", opcoes("categoria", CATEGORIAS_GASTO))}
      <div class="cad-pares">${campo("produto", "Produto (opcional)")}
      ${campo("valor", "Valor total (R$)", 'inputmode="decimal"')}
      ${campo("loja", "Loja (opcional)")}
      <div class="cad-campo"><span class="cad-rotulo">Data</span>${htmlEscolhaDia({
        id: "data-gasto", escolhido: f.data || undefined, unidade: ["gasto", "gastos"],
        livre: { titulo: "Data do gasto", mes: hojeEmSaoPaulo().slice(0, 7), destaque: [], ate: hojeEmSaoPaulo() },
        atributos: `aria-describedby="${idErro("data")}"`,
      })}${htmlErro(e.campos, "data")}</div></div>
      ${htmlGrupo("Método (opcional)", e.campos, "metodo", opcoes("metodo", METODOS))}
    <button type="button" class="largo gas-mais" id="b-alternarDetalhes" data-acao="alternarDetalhes" aria-expanded="${f.detalhes}">Mais detalhes<span class="seta">${icone("avancar")}</span></button>${detalhes}</section>
    ${f.id ? htmlBotao("excluir", "Excluir gasto", { classe: "largo perigo" }) : ""}`;
  // Erro da API em campo que não está na tela ainda precisa ser lido.
  const soltos = Object.entries(e.campos).filter(([c]) => !corpo.includes(`data-erro="${escapeHtml(c)}"`));
  return `<header class="topo">${htmlBotaoTopo("voltar", "voltar", "Voltar para a lista", e.enviando)}<h1>${f.id ? "Corrigir gasto" : "Novo gasto"}</h1></header>
    <main class="cad-corpo estreito"${e.enviando ? " inert" : ""}>${corpo}</main>
    <footer class="cad-rodape">${htmlLugarOutraAba(e)}<div id="aviso">${htmlAvisoGasto(e)}${soltos.length ? `<ul class="cad-aviso">${soltos.map(([, m]) => `<li>${escapeHtml(m)}</li>`).join("")}</ul>` : ""}</div>
      ${htmlBotao("salvar", e.enviando ? "Enviando…" : e.aviso?.codigo === "sem_conexao" ? "Tentar salvar de novo" : "Salvar gasto", { classe: "principal", desligado: e.enviando })}</footer>`;
}

function htmlTelaGastos(e) {
  return e.tela === "form" ? htmlFormGasto(e) : htmlTelaLista(e);
}

// ── 4. PÁGINA ────────────────────────────────────────────────────────────────

function iniciarGastos() {
  const raiz = document.getElementById("gastos");
  const el = id => document.getElementById(id);
  const gas = criarGastos({ guarda: guardaDoModo(localStorage), aoMudar: desenhar, confirmar: perguntar });
  const e = gas.estado;
  let telaAnterior, avisoAnterior;

  function desenhar(parte) {
    if (parte === "lista" && el("lista-gastos")) {
      el("resumo-gastos").innerHTML = htmlResumoDaTela(e);
      el("lista-gastos").innerHTML = htmlListaDeGastos(e);
      return;
    }
    if (parte === "aba") return atualizarOutraAba(e);
    if (parte === "campos") {
      // Sem redesenhar, para não fechar o teclado.
      atualizarOutraAba(e);
      apagarErrosCorrigidos(raiz, e.campos);
      if (el("dica-total")) el("dica-total").innerHTML = htmlSugestaoTotal(e.form);
      return;
    }
    const foco = document.activeElement?.id;
    redesenhar(raiz, htmlTelaGastos(e));
    if (e.tela !== telaAnterior) {
      if (telaAnterior) deslizar(raiz.querySelector("main"), e.tela === "form" ? 1 : -1);
      telaAnterior = e.tela;
      window.scrollTo(0, 0);
      // O botão voltar do celular leva à lista em vez de sair da página.
      if (e.tela === "form" && !history.state?.gastos) history.pushState({ gastos: true }, "");
    } else if (foco) el(foco)?.focus({ preventScroll: true });
    if (e.aviso && e.aviso !== avisoAnterior) mostrarPrimeiroErro(raiz);
    avisoAnterior = e.aviso;
  }

  /** Depois de salvar ou excluir, a lista já está na tela: tira do histórico a página do formulário. */
  const depois = acao => async () => {
    await acao();
    if (e.tela === "lista" && history.state?.gastos) history.back();
  };
  const acoes = {
    entrar: () => location.reload(), // o Access mostra o login e volta para cá; o rascunho fica no aparelho
    atualizar: gas.carregar, novo: gas.novo, continuar: gas.continuar, descartar: gas.descartar, recarregar: gas.recarregar,
    alternarDetalhes: gas.alternarDetalhes, usarTotal: gas.usarTotal,
    salvar: depois(gas.salvar), salvarComoNovo: depois(gas.salvarComoNovo), excluir: depois(gas.excluir),
    usarOutraAba: depois(gas.usarOutraAba), ficarComEste: gas.ficarComEste,
    voltar: () => (history.state?.gastos ? history.back() : gas.voltar()),
    abrir: d => gas.abrir(Number(d.valor)),
    escolher: d => gas.escolher(d.campo, d.valor),
  };

  raiz.addEventListener("click", ev => {
    const b = ev.target.closest("[data-acao]");
    if (b && !b.disabled) acoes[b.dataset.acao](b.dataset);
  });
  raiz.addEventListener("input", ev => {
    const c = ev.target;
    if (c.id === "busca-gasto") { e.busca = c.value; desenhar("lista"); }
    else if (c.id === "filtro-categoria") { e.categoria = c.value || null; desenhar("lista"); }
    else if (c.dataset.campo) gas.digitar(c.dataset.campo, c.value);
  });
  raiz.addEventListener("escolher-dia", ev => { gas.digitar("data", ev.detail); desenhar("tudo"); });
  window.addEventListener("popstate", () => {
    if (e.tela === "form" && !gas.voltar()) history.pushState({ gastos: true }, "");
  });

  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") gas.voltouAoApp(); });
  window.addEventListener("pageshow", ev => { if (ev.persisted) gas.voltouAoApp(); });
  window.addEventListener("storage", ev => { if (!ev.key || ev.key === CHAVE_RASCUNHO_GASTO) gas.conferirAba(); });

  gas.carregarInicio();
}

if (typeof document !== "undefined" && document.getElementById("gastos")) iniciarGastos();
