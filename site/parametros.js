// Parâmetros do negócio. Carregar depois de comum.js e cadastro.js, de onde vêm os valores em centavos,
// os botões e o limite de espera. Contrato em docs/api.md.
//
// Cada campo da tela tem um caminho, igual ao que a API usa nos erros: "receitas.1.rende.Colher", "precos.Colher.normal".
//
//   1. Funções puras: API → campos, e campos mudados → corpo do PATCH
//   2. criarParametros(): estado e fluxos, sem DOM (testável com fetch simulado)
//   3. html*(): estado → HTML; todo dado passa por escapeHtml()
//   4. iniciarParametros(): liga o estado à página

const CHAVE_PARAMETROS = "parametros_rascunho";
const GRUPOS_PARAMETROS = [["receitas", "Receitas"], ["ovo", "Por ovo"], ["valores", "Valores"], ["cardapio", "Cardápio"]];
const CARDAPIO = [["recheios", "Recheios"], ["docinhos", "Docinhos"], ["cascas", "Cascas"], ["chocolates", "Chocolates"]];
const FAIXAS_PRECO = [["normal", "Normal"], ["premium", "Premium"]];
const NOME_DO_OVO = { Colher: "Ovo de colher", Trufado: "Ovo trufado" };
const VARIOS = { lata: "latas", caixa: "caixas", pacote: "pacotes", colher: "colheres" };

// ── 1. FUNÇÕES PURAS ─────────────────────────────────────────────────────────

const textoNumero = n => (n == null ? "" : String(n).replace(".", ","));

/** "2", "1,5" ou "0.5" → número. Vazio → null; inválido ou zero → NaN. */
function lerNumero(texto) {
  const s = String(texto ?? "").trim();
  if (!s) return null;
  const n = /^\d{1,6}([.,]\d{1,3})?$/.test(s) ? Number(s.replace(",", ".")) : NaN;
  return n > 0 ? n : NaN;
}

/** Resposta da API → { caminho: valor }. Os números ficam em texto, como são digitados. */
function camposDosParametros(p) {
  const campos = { taxa_entrega_centavos: p.taxa_entrega_centavos == null ? "" : textoCentavos(p.taxa_entrega_centavos), sinal_percentual: textoNumero(p.sinal_percentual), pix_chave: p.pix_chave ?? "" };
  for (const tipo of TIPOS_OVO) for (const [faixa] of FAIXAS_PRECO) campos[`precos.${tipo}.${faixa}`] = "";
  for (const x of p.precos) campos[`precos.${x.tipo_ovo}.${x.faixa}`] = textoCentavos(x.preco_centavos);
  for (const r of p.receitas) {
    for (const i of r.ingredientes) campos[`receitas.${r.id}.ingredientes.${i.ingrediente_id}`] = textoNumero(i.quantidade);
    for (const [tipo, n] of Object.entries(r.rende)) campos[`receitas.${r.id}.rende.${tipo}`] = textoNumero(n);
    if (r.categoria === "docinho") campos[`receitas.${r.id}.rendimento_unidades`] = textoNumero(r.rendimento_unidades);
  }
  for (const c of p.consumo) campos[`consumo.${c.id}`] = textoNumero(c.quantidade);
  for (const [lista] of CARDAPIO) for (const o of p[lista]) campos[`${lista}.${o.id}.ativo`] = o.ativo;
  for (const r of p.recheios) campos[`recheios.${r.id}.faixa`] = r.faixa;
  return campos;
}

/** Valor de um campo como vai para a API. Ingrediente fora da receita é null. */
function lerParametro(caminho, valor) {
  if (valor == null) return null;
  if (caminho === "pix_chave") return valor.trim() || null;
  if (/^(precos|taxa)/.test(caminho)) return lerCentavos(valor);
  return /\.(ativo|faixa)$/.test(caminho) ? valor : lerNumero(valor);
}

/** Caminhos com valor diferente do salvo. "75" e "75,00" são iguais. */
function caminhosMudados(campos, salvos) {
  return [...new Set([...Object.keys(salvos), ...Object.keys(campos)])].filter(c =>
    (campos[c] == null) !== (salvos[c] == null) || !Object.is(lerParametro(c, campos[c]), lerParametro(c, salvos[c])));
}

function validarParametros(campos, mudados) {
  const erros = {};
  for (const c of mudados) {
    if (campos[c] == null || /\.(ativo|faixa)$/.test(c)) continue; // null: ingrediente tirado da receita
    const v = lerParametro(c, campos[c]);
    if (/^(precos|taxa)/.test(c)) {
      if (Number.isNaN(v) || (v === null && c.startsWith("precos"))) erros[c] = "Digite um valor, como 75 ou 75,50.";
    } else if (c === "pix_chave") {
      if (v?.length > 77) erros[c] = "Confira a chave: o limite é de 77 caracteres.";
    } else if (c === "sinal_percentual") {
      if (!(Number.isInteger(v) && v >= 1 && v <= 100)) erros[c] = "Digite de 1 a 100.";
    } else if (c.endsWith(".rendimento_unidades")) {
      if (!(Number.isInteger(v) && v >= 1 && v <= 1000)) erros[c] = "Digite um número inteiro.";
    } else if (!(v > 0 && v <= 100000)) erros[c] = "Digite um número, como 2 ou 1,5.";
  }
  return erros;
}

/** Corpo do PATCH só com o que mudou e o que foi conferido ("receitas.1", "consumo.23"). */
function corpoDosParametros(p, campos, mudados, conferidos) {
  const corpo = { versao: p.versao, temporada: p.temporada };
  const valor = c => lerParametro(c, campos[c]);
  const item = (lista, id) => {
    corpo[lista] ??= [];
    let achado = corpo[lista].find(x => x.id === id);
    if (!achado) corpo[lista].push(achado = { id });
    return achado;
  };
  for (const c of [...mudados, ...conferidos]) {
    const [grupo, a, campo, b] = c.split(".");
    if (["taxa_entrega_centavos", "sinal_percentual", "pix_chave"].includes(grupo)) corpo[grupo] = valor(c);
    else if (grupo === "precos") (corpo.precos ??= []).push({ tipo_ovo: a, faixa: campo, preco_centavos: valor(c) });
    else if (grupo === "consumo") item(grupo, Number(a)).quantidade = valor(c);
    else {
      const x = item(grupo, Number(a));
      if (campo === "ingredientes") x.ingredientes = ingredientesDaReceita(campos, x.id).map(id => ({ ingrediente_id: id, quantidade: valor(`receitas.${a}.ingredientes.${id}`) }));
      else if (campo === "rende") (x.rende ??= {})[b] = valor(c);
      else if (campo) x[campo] = valor(c);
    }
  }
  return corpo;
}

/** Ids na ordem da lista de ingredientes da receita; os tirados ficam de fora. */
function ingredientesDaReceita(campos, receita) {
  const inicio = `receitas.${receita}.ingredientes.`;
  return Object.keys(campos).filter(c => c.startsWith(inicio) && campos[c] != null).map(c => Number(c.slice(inicio.length)));
}

/** Grupo da tela em que o campo aparece. */
function grupoDoCampo(caminho) {
  if (/^receitas/.test(caminho)) return "receitas";
  if (/^consumo/.test(caminho)) return "ovo";
  return /^(precos|taxa|sinal|pix)|\.faixa$/.test(caminho) ? "valores" : "cardapio";
}

const listaDeNomes = nomes => (nomes.length > 1 ? `${nomes.slice(0, -1).join(", ")} e ${nomes.at(-1)}` : nomes[0] ?? "");

// ── 2. ESTADO E FLUXOS ───────────────────────────────────────────────────────

/** aoMudar(parte): "tudo" ou "campos" (digitação). `guarda` segue a interface de sessionStorage. */
function criarParametros({ guarda, aoMudar = () => {}, confirmar = () => true, limiteMs = LIMITE_MS }) {
  const e = { grupo: "receitas", dados: null, salvos: {}, campos: {}, conferidos: [], erros: {}, aviso: null, carregando: false, enviando: false };
  const chamar = (...args) => apiComLimite(limiteMs, ...args);
  const mudados = () => caminhosMudados(e.campos, e.salvos);
  const contar = () => mudados().length + e.conferidos.length;

  /** O que ainda não foi salvo sobrevive a recarregar a página ou trocar de tela. */
  function guardar() {
    try {
      const c = mudados();
      if (contar()) guarda.setItem(CHAVE_PARAMETROS, JSON.stringify({ temporada: e.dados.temporada, versao: e.dados.versao, campos: c.map(k => [k, e.campos[k] ?? null]), conferidos: e.conferidos }));
      else guarda.removeItem(CHAVE_PARAMETROS);
    } catch { /* sem espaço ou bloqueado: só não guarda */ }
  }
  const mudou = (parte = "tudo") => { guardar(); aoMudar(parte); };

  function receber(dados) {
    const salvos = camposDosParametros(dados);
    Object.assign(e, { dados, salvos, campos: { ...salvos }, conferidos: [], erros: {} });
  }

  /** Põe de volta as mudanças da pessoa sobre os valores que acabaram de chegar. */
  function reaplicar(campos, conferidos) {
    for (const [c, v] of campos) if (c in e.salvos || /^receitas\.\d+\.ingredientes\.\d+$/.test(c)) e.campos[c] = v;
    const aConferir = caminhosAConferir(e.dados);
    e.conferidos = conferidos.filter(c => aConferir.includes(c));
  }

  function mostrarErro(erro) {
    const conhecido = erro instanceof ErroDaApi;
    if (!conhecido) console.error(erro);
    e.aviso = conhecido ? { codigo: erro.codigo, mensagem: erro.message } : { codigo: "erro_interno", mensagem: "Algo deu errado. Tente de novo." };
    if (conhecido) recusar(erro.campos, erro.message);
  }

  /** Mostra os erros e vai ao grupo do primeiro, se o aberto não tiver nenhum. */
  function recusar(erros, mensagem = "Confira os campos.") {
    e.erros = erros;
    const grupos = Object.keys(erros).map(grupoDoCampo);
    if (!grupos.length) return;
    if (!grupos.includes(e.grupo)) e.grupo = grupos[0];
    e.aviso = { codigo: "dados_invalidos", mensagem };
  }

  async function carregar() {
    if (e.enviando || e.carregando) return;
    Object.assign(e, { carregando: true, aviso: null });
    aoMudar("tudo");
    let antes = null;
    if (e.dados) antes = { versao: e.dados.versao, campos: mudados().map(c => [c, e.campos[c]]), conferidos: e.conferidos };
    else try { antes = JSON.parse(guarda.getItem(CHAVE_PARAMETROS)); } catch { /* rascunho ilegível */ }
    try {
      const dados = await chamar("GET", "parametros");
      if (e.dados) antes = { versao: e.dados.versao, campos: mudados().map(c => [c, e.campos[c]]), conferidos: e.conferidos }; // digitado durante a espera
      receber(dados);
      if (antes && (antes.temporada ?? dados.temporada) === dados.temporada) {
        reaplicar(antes.campos, antes.conferidos);
        if (contar() && antes.versao !== dados.versao) e.aviso = { codigo: "conferir", mensagem: "Os parâmetros mudaram desde que você começou. Suas alterações continuam aqui: confira antes de salvar." };
      }
    } catch (erro) { mostrarErro(erro); }
    e.carregando = false;
    mudou();
  }

  function digitar(caminho, valor) {
    e.campos[caminho] = valor;
    delete e.erros[caminho];
    if (e.aviso?.codigo === "ok") e.aviso = null;
    mudou("campos");
  }
  function escolher(caminho, valor) { digitar(caminho, valor); delete e.erros[caminho.split(".")[0]]; aoMudar("tudo"); }
  function abrirGrupo(grupo) { e.grupo = grupo; aoMudar("tudo"); }
  function porIngrediente(receita, id) { escolher(`receitas.${receita}.ingredientes.${id}`, ""); }
  function tirarIngrediente(receita, id) {
    if (ingredientesDaReceita(e.campos, receita).length < 2) {
      e.erros[`receitas.${receita}.ingredientes`] = "A receita precisa de ao menos um ingrediente.";
      return aoMudar("tudo");
    }
    escolher(`receitas.${receita}.ingredientes.${id}`, null);
  }
  function conferir(caminhos) { e.conferidos = [...new Set([...e.conferidos, ...caminhos])]; mudou(); }

  async function descartar() {
    if (e.enviando || !await confirmar("Descartar as alterações que não foram salvas?")) return;
    Object.assign(e, { campos: { ...e.salvos }, conferidos: [], erros: {}, aviso: null });
    mudou();
  }

  async function salvar() {
    const m = mudados();
    if (e.enviando || e.carregando || !(m.length + e.conferidos.length)) return;
    const erros = validarParametros(e.campos, m);
    if (Object.keys(erros).length) { recusar(erros); return aoMudar("tudo"); }
    const mudancas = m.map(c => [c, e.campos[c]]), conferidos = e.conferidos;
    Object.assign(e, { enviando: true, aviso: null, erros: {} });
    aoMudar("tudo");
    const salvo = { codigo: "ok", mensagem: "Parâmetros salvos." };
    try {
      receber(await chamar("PATCH", "parametros", corpoDosParametros(e.dados, e.campos, m, conferidos)));
      e.aviso = salvo;
    } catch (erro) {
      mostrarErro(erro);
      if (erro.codigo === "versao_desatualizada") {
        const atual = await chamar("GET", "parametros").catch(() => null);
        if (atual) {
          receber(atual);
          reaplicar(mudancas, conferidos);
          // Se nada ficou diferente, foi este mesmo envio que gravou e a resposta se perdeu.
          e.aviso = contar() ? { codigo: "conferir", mensagem: "Outra pessoa mudou os parâmetros antes. Suas alterações continuam aqui: confira e salve de novo." } : salvo;
        }
      }
    }
    e.enviando = false;
    mudou();
  }

  /** Ao voltar ao app, traz os valores novos, sem mexer no que ainda não foi salvo. */
  function voltouAoApp() { if (e.dados && !contar()) return carregar(); }

  return { estado: e, contar, mudados, carregar, digitar, escolher, abrirGrupo, porIngrediente, tirarIngrediente, conferir, descartar, salvar, voltouAoApp };
}

/** Regras ainda provisórias: ["receitas.1", "consumo.23"]. */
function caminhosAConferir(p) {
  return [...p.receitas.filter(r => !r.confirmado).map(r => `receitas.${r.id}`), ...p.consumo.filter(c => !c.confirmado).map(c => `consumo.${c.id}`)];
}

// ── 3. HTML ──────────────────────────────────────────────────────────────────

const nomePor = (lista, id) => lista.find(x => x.id === id)?.nome ?? "";

/** 1 lata, 2 latas. */
const nomeDaUnidade = (unidade, valor) => (lerNumero(valor) <= 1 ? unidade : VARIOS[unidade] ?? unidade);

/** Campo pequeno de número, com a unidade depois. */
function htmlNumero(e, caminho, rotulo, unidade, teclado = "decimal") {
  return `<span class="par-numero"><input id="campo-${caminho.replace(/\W/g, "-")}" data-campo="${escapeHtml(caminho)}" inputmode="${teclado}" autocomplete="off" aria-label="${escapeHtml(rotulo)}"
    aria-describedby="${idErro(caminho)}"${e.erros[caminho] ? ' aria-invalid="true"' : ""} value="${escapeHtml(e.campos[caminho] ?? "")}">${unidade ? `<span data-unidade="${escapeHtml(unidade)}">${escapeHtml(nomeDaUnidade(unidade, e.campos[caminho]))}</span>` : ""}</span>`;
}

const htmlLinha = (nome, controles, ...caminhosEErros) => `<li><span class="par-nome">${escapeHtml(nome)}</span>${controles}${caminhosEErros.join("")}</li>`;

/** Aviso de regra provisória, com o botão que confirma sem mudar. */
function htmlConferir(e, caminhos) {
  const pendentes = caminhosAConferir(e.dados).filter(c => caminhos.includes(c));
  if (!pendentes.length) return "";
  const mudou = c => (c.startsWith("receitas") ? caminhosMudados(e.campos, e.salvos).some(m => m.startsWith(`${c}.`)) : caminhosMudados(e.campos, e.salvos).includes(c));
  if (pendentes.every(c => e.conferidos.includes(c) || mudou(c))) return '<p class="par-conferir feito">Conferido. Falta salvar.</p>';
  return `<div class="par-conferir"><span>Valor provisório: confira.</span>${htmlBotao("conferir", "Está certo", { valor: pendentes.join(" ") })}</div>`;
}

function htmlReceita(e, r) {
  const p = e.dados, inicio = `receitas.${r.id}`;
  const usados = ingredientesDaReceita(e.campos, r.id);
  const linhas = usados.map(id => {
    const i = p.ingredientes.find(x => x.id === id) ?? { nome: "Ingrediente", unidade: "" };
    const caminho = `${inicio}.ingredientes.${id}`;
    return htmlLinha(i.nome, htmlNumero(e, caminho, `${i.nome}, em ${VARIOS[i.unidade] ?? i.unidade}`, i.unidade) +
      `<button type="button" class="icone par-tirar" id="tirar-${r.id}-${id}" data-acao="tirar" data-valor="${r.id}.${id}" aria-label="Tirar ${escapeHtml(i.nome)} de ${escapeHtml(r.nome)}">${icone("fechar")}</button>`, htmlErro(e.erros, caminho));
  }).join("");
  const outros = p.ingredientes.filter(i => !usados.includes(i.id));
  const rende = (tipo, nome) => htmlNumero(e, `${inicio}.rende.${tipo}`, `Ovos ${nome} por receita`, nome);
  const erros = (r.categoria === "docinho" ? ["rendimento_unidades"] : Object.keys(r.rende).map(t => `rende.${t}`)).map(c => htmlErro(e.erros, `${inicio}.${c}`)).join("");
  const nomes = r.categoria === "docinho"
    ? p.docinhos.filter(d => d.ativo && p.consumo.some(c => c.alvo === "docinho" && c.alvo_id === d.id && c.receita_id === r.id)).map(d => d.nome)
    : p.recheios.filter(x => x.ativo && r.recheios.includes(x.id)).map(x => x.nome);
  return `<section><h2>${escapeHtml(r.nome)}</h2>${nomes.length ? `<p class="cad-dica">Usada em ${escapeHtml(listaDeNomes(nomes))}.</p>` : ""}${htmlConferir(e, [inicio])}
    <ul class="par-linhas">${linhas}</ul>${htmlErro(e.erros, `${inicio}.ingredientes`)}
    ${outros.length ? `<select class="par-por" id="por-${r.id}" data-por="${r.id}" aria-label="Pôr ingrediente em ${escapeHtml(r.nome)}"><option value="">+ Ingrediente</option>${outros.map(i => `<option value="${i.id}">${escapeHtml(i.nome)}</option>`).join("")}</select>` : ""}
    <div class="par-rende"><strong>1 receita faz</strong>${r.categoria === "docinho" ? htmlNumero(e, `${inicio}.rendimento_unidades`, "Docinhos por receita", "docinhos", "numeric")
      : `${rende("Trufado", "trufados")}<em>ou</em>${rende("Colher", "de colher")}`}</div>${erros}</section>`;
}

function htmlGrupoReceitas(e) {
  const de = categoria => e.dados.receitas.filter(r => r.categoria === categoria).map(r => htmlReceita(e, r)).join("");
  return `<h2 class="par-titulo">Recheios</h2><div class="par-cartoes">${de("recheio")}</div><h2 class="par-titulo">Docinhos</h2><div class="par-cartoes">${de("docinho")}</div>`;
}

function htmlGrupoOvo(e) {
  const p = e.dados;
  const ingrediente = c => p.ingredientes.find(i => i.id === c.ingrediente_id);
  const nome = c => (c.receita_id ? nomePor(p.receitas, c.receita_id) : ingrediente(c)?.nome ?? "Ingrediente");
  const unidade = c => (c.receita_id ? "un" : ingrediente(c)?.unidade ?? "");
  const linha = (c, rotulo, dono) => htmlLinha(rotulo, htmlNumero(e, `consumo.${c.id}`, `${dono}: ${rotulo}, por ovo`, unidade(c)), htmlErro(e.erros, `consumo.${c.id}`));
  const de = (alvo, id) => p.consumo.filter(c => c.alvo === alvo && c.alvo_id === id);
  const cartao = (titulo, dica, linhas, regras) => `<section><h2>${escapeHtml(titulo)}</h2>${dica ? `<p class="cad-dica">${dica}</p>` : ""}${htmlConferir(e, regras.map(c => `consumo.${c.id}`))}<ul class="par-linhas">${linhas}</ul></section>`;
  const ativos = lista => p[lista].filter(o => o.ativo);
  const cascas = ativos("chocolates").map(o => {
    const regras = de("chocolate", o.id);
    return regras.length ? cartao(`Chocolate ${o.nome}`, "Usado na casca de um ovo.", regras.map(c => linha(c, NOME_DO_OVO[c.tipo_ovo] ?? nome(c), o.nome)).join(""), regras) : "";
  }).join("");
  const extras = ativos("recheios").flatMap(o => de("recheio", o.id).map(c => [o, c]));
  const docinhos = ativos("docinhos").map(o => { const regras = de("docinho", o.id); return regras.length ? cartao(o.nome, "", regras.map(c => linha(c, nome(c), o.nome)).join(""), regras) : ""; }).join("");
  return `<h2 class="par-titulo">Casca</h2><div class="par-cartoes">${cascas}</div>
    ${extras.length ? `<h2 class="par-titulo">Além da massa do recheio</h2><div class="par-cartoes">${cartao("Complemento do recheio", "Vai em cada ovo, junto com a receita.", extras.map(([o, c]) => linha(c, `${nome(c)} no ${o.nome}`, o.nome)).join(""), extras.map(([, c]) => c))}</div>` : ""}
    <h2 class="par-titulo">Docinhos em cima de cada ovo</h2><div class="par-cartoes">${docinhos}</div>`;
}

function htmlGrupoValores(e) {
  const p = e.dados, recheios = p.recheios.filter(r => r.ativo);
  const reaisCampo = (caminho, rotulo) => `<span class="par-numero reais"><span>R$</span>${htmlNumero(e, caminho, rotulo, "")}</span>`;
  const preco = (faixa, nome) => {
    const sabores = recheios.filter(r => e.campos[`recheios.${r.id}.faixa`] === faixa).map(r => r.nome);
    return `<section><h2>Sabores ${nome === "Normal" ? "normais" : "premium"}</h2><p class="cad-dica">${sabores.length ? escapeHtml(listaDeNomes(sabores)) : "Nenhum sabor nesta faixa"}.</p>
      <ul class="par-linhas">${TIPOS_OVO.map(t => { const c = `precos.${t}.${faixa}`; return htmlLinha(NOME_DO_OVO[t], reaisCampo(c, `Ovo ${t}, sabores ${nome}`), htmlErro(e.erros, c)); }).join("")}</ul></section>`;
  };
  const faixas = recheios.map(r => { const c = `recheios.${r.id}.faixa`; return htmlLinha(r.nome, `<span class="par-faixas" role="group" aria-label="Faixa de ${escapeHtml(r.nome)}">${FAIXAS_PRECO.map(([v, n]) => htmlBotao("escolher", n, { campo: c, valor: v, marcado: e.campos[c] === v })).join("")}</span>`, htmlErro(e.erros, c)); }).join("");
  return `<div class="par-cartoes">${FAIXAS_PRECO.map(([f, n]) => preco(f, n)).join("")}
    <section><h2>Faixa de cada sabor</h2><p class="cad-dica">No meio a meio, basta um sabor premium para valer o preço premium.</p><ul class="par-linhas">${faixas}</ul></section>
    <section><h2>Entrega e sinal</h2><p class="cad-dica">Já vêm preenchidos no cadastro, e dá para mudar em cada pedido.</p>
      <ul class="par-linhas">${htmlLinha("Taxa de entrega", reaisCampo("taxa_entrega_centavos", "Taxa de entrega"), htmlErro(e.erros, "taxa_entrega_centavos"))}
        ${htmlLinha("Sinal", htmlNumero(e, "sinal_percentual", "Sinal, em % do total", "%", "numeric"), htmlErro(e.erros, "sinal_percentual"))}</ul></section>
    <section><h2><label for="campo-pix_chave">Chave Pix</label></h2><p class="cad-dica" id="dica-pix">Vai na mensagem do WhatsApp quando falta receber. Vazia, a mensagem sai sem a chave.</p>
      <input class="par-texto" id="campo-pix_chave" data-campo="pix_chave" maxlength="77" autocomplete="off" autocapitalize="none" spellcheck="false" aria-describedby="dica-pix ${idErro("pix_chave")}"${e.erros.pix_chave ? ' aria-invalid="true"' : ""} value="${escapeHtml(e.campos.pix_chave)}">${htmlErro(e.erros, "pix_chave")}</section></div>
    <p class="cad-dica">Pedido já salvo continua com o preço que foi combinado.</p>`;
}

function htmlGrupoCardapio(e) {
  return `<p class="cad-dica par-intro">O que estiver desligado some do cadastro de pedidos novos. Os pedidos antigos não mudam.</p><div class="par-cartoes">${CARDAPIO.map(([lista, titulo]) =>
    `<section><h2>${titulo}</h2>${htmlErro(e.erros, lista)}<ul class="par-linhas">${e.dados[lista].map(o => {
      const c = `${lista}.${o.id}.ativo`, ligado = e.campos[c] === 1;
      return `<li><button type="button" id="chave-${lista}-${o.id}" class="interruptor par-chave" role="switch" aria-checked="${ligado}" data-acao="ligar" data-campo="${c}"><i></i><span>${escapeHtml(o.nome)}</span></button></li>`;
    }).join("")}</ul></section>`).join("")}</div>`;
}

function htmlPeDosParametros(e, n) {
  const a = e.aviso;
  const aviso = a ? `<div class="cad-aviso${a.codigo === "ok" ? " par-ok" : ""}" role="${a.codigo === "ok" ? "status" : "alert"}">${escapeHtml(a.mensagem)}${a.codigo === "nao_autenticado" ? htmlEntrar() : ""}</div>` : "";
  if (!n && !aviso) return "";
  return `<footer class="cad-rodape par-pe">${aviso}${n ? `<div class="par-acoes"><span>${n} ${n === 1 ? "alteração" : "alterações"} sem salvar</span>
    ${htmlBotao("descartar", "Descartar", { desligado: e.enviando })}${htmlBotao("salvar", e.enviando ? "Salvando…" : "Salvar", { classe: "principal", desligado: e.enviando })}</div>` : ""}</footer>`;
}

function htmlTelaParametros(e, n) {
  const topo = `<header class="topo">${menu("parametros")}<h1>Parâmetros ${escapeHtml(e.dados?.temporada ?? "")}</h1>${htmlBotaoTopo("atualizar", "atualizar", "Atualizar", e.carregando || e.enviando)}</header>`;
  if (!e.dados) {
    return `${topo}<main class="cad-corpo">${e.carregando ? '<p class="cad-vazio" role="status">Carregando…</p>'
      : `<div class="cad-aviso" role="alert">${escapeHtml(e.aviso?.mensagem ?? "Não deu para carregar.")}${e.aviso?.codigo === "nao_autenticado" ? htmlEntrar() : htmlBotao("atualizar", "Tentar de novo", { classe: "largo" })}</div>`}</main>`;
  }
  const pendentes = new Set(caminhosAConferir(e.dados).filter(c => aparece(e.dados, c)).map(grupoDoCampo));
  const abas = GRUPOS_PARAMETROS.map(([id, nome]) => htmlBotao("grupo", nome + (pendentes.has(id) ? " •" : ""), { valor: id, marcado: e.grupo === id, rotulo: pendentes.has(id) ? `${nome}, há valores a conferir` : undefined })).join("");
  const grupo = { receitas: htmlGrupoReceitas, ovo: htmlGrupoOvo, valores: htmlGrupoValores, cardapio: htmlGrupoCardapio }[e.grupo];
  return `${topo}<main class="cad-corpo"${e.enviando ? " inert" : ""}><div class="par-abas" role="group" aria-label="Grupos">${abas}</div>${grupo(e)}</main><div id="pe" class="par-pe-lugar">${htmlPeDosParametros(e, n)}</div>`;
}

/** Regra de opção fora do cardápio não aparece na tela, então não conta como pendência. */
function aparece(p, caminho) {
  const c = caminho.startsWith("consumo.") && p.consumo.find(x => `consumo.${x.id}` === caminho);
  return !c || !!p[`${c.alvo}s`].find(o => o.id === c.alvo_id)?.ativo;
}

// ── 4. PÁGINA ────────────────────────────────────────────────────────────────

function iniciarParametros() {
  const raiz = document.getElementById("parametros");
  const el = id => document.getElementById(id);
  const par = criarParametros({ guarda: sessionStorage, aoMudar: desenhar, confirmar: perguntar });
  const e = par.estado;
  let grupoAnterior, avisoAnterior;

  function desenhar(parte) {
    if (parte === "campos" && el("pe")) {
      // Sem redesenhar os campos, para não fechar o teclado.
      apagarErrosCorrigidos(raiz, e.erros);
      el("pe").innerHTML = htmlPeDosParametros(e, par.contar());
      return;
    }
    const foco = document.activeElement?.id;
    raiz.innerHTML = htmlTelaParametros(e, par.contar());
    if (foco) el(foco)?.focus({ preventScroll: true });
    if (e.grupo !== grupoAnterior) window.scrollTo(0, 0);
    if (e.aviso && e.aviso !== avisoAnterior && Object.keys(e.erros).length) mostrarPrimeiroErro(raiz);
    grupoAnterior = e.grupo;
    avisoAnterior = e.aviso;
  }

  const acoes = {
    entrar: () => location.reload(),
    atualizar: par.carregar, salvar: par.salvar, descartar: par.descartar,
    grupo: d => par.abrirGrupo(d.valor),
    escolher: d => par.escolher(d.campo, d.valor),
    ligar: d => par.escolher(d.campo, e.campos[d.campo] === 1 ? 0 : 1),
    conferir: d => par.conferir(d.valor.split(" ")),
    tirar: d => { const [receita, id] = d.valor.split(".").map(Number); par.tirarIngrediente(receita, id); },
  };
  raiz.addEventListener("click", ev => {
    const b = ev.target.closest("[data-acao]");
    if (b && !b.disabled) acoes[b.dataset.acao](b.dataset);
  });
  raiz.addEventListener("input", ev => {
    const c = ev.target, unidade = c.nextElementSibling;
    if (!c.dataset.campo) return;
    if (unidade?.dataset.unidade) unidade.textContent = nomeDaUnidade(unidade.dataset.unidade, c.value);
    par.digitar(c.dataset.campo, c.value);
  });
  raiz.addEventListener("change", ev => {
    const { por } = ev.target.dataset, id = Number(ev.target.value);
    if (!por || !id) return;
    par.porIngrediente(Number(por), id);
    el(`campo-receitas-${por}-ingredientes-${id}`)?.focus();
  });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") par.voltouAoApp(); });
  window.addEventListener("pageshow", ev => { if (ev.persisted) par.voltouAoApp(); });

  par.carregar();
}

if (typeof document !== "undefined" && document.getElementById("parametros")) iniciarParametros();
