// Pronta entrega: a fila de espera e os ovos prontos sem dono. Carregar depois de comum.js e cadastro.js, de onde vêm
// os campos e o formulário do ovo. Contrato em docs/api.md.
//
//   1. Funções puras: quem dá para atender e texto do WhatsApp
//   2. criarFila(): estado e gravação, sem DOM (testável com fetch simulado)
//   3. html*(): estado → HTML; todo dado passa por escapeHtml()
//   4. iniciarFila(): liga o estado à página

const MAXIMO_DE_OVOS = 50; // o mesmo da API

// ── 1. FUNÇÕES PURAS ─────────────────────────────────────────────────────────

const contarOvos = n => quantos(n, ["ovo", "ovos"]);

/**
 * Reparte os ovos por ordem de chegada, contando só a quantidade. Quem passou a vez fica de fora.
 * Devolve cada pessoa com `lugar` e `recebe`, e o id da próxima a ser chamada (ou null).
 */
function repartirOvos(pessoas, disponiveis) {
  let resto = disponiveis;
  const lista = pessoas.map((p, n) => {
    const recebe = p.passou ? 0 : Math.min(p.quantidade, resto);
    resto -= recebe;
    return { ...p, lugar: n + 1, recebe };
  });
  return { lista, proxima: lista.find(p => p.recebe > 0)?.id ?? null };
}

/** Junta os ovos iguais, da mesma origem: [{ ovo, ids }]. */
function agruparOvos(ovos) {
  const grupos = new Map();
  for (const { id, ...ovo } of ovos) {
    const chave = JSON.stringify(ovo);
    if (!grupos.has(chave)) grupos.set(chave, { ovo, ids: [] });
    grupos.get(chave).ids.push(id);
  }
  return [...grupos.values()];
}

/** Mensagem para quem chegou a vez, com os ovos que existem agora. */
function textoDaVez(pessoa, ovos, catalogo) {
  const iguais = new Map();
  for (const o of ovos) {
    const linha = `${descreverOvo(o, catalogo)}: ${reais(o.preco_centavos).replace(/\u00a0/g, " ")}`;
    iguais.set(linha, (iguais.get(linha) ?? 0) + 1);
  }
  return [`Oi, ${pessoa.nome.split(/\s+/)[0]}! 🐰 Chegou a sua vez na fila da pronta entrega. Temos agora:`, "",
    ...[...iguais].map(([linha, n]) => `🥚 ${linha}${n > 1 ? ` (${n} disponíveis)` : ""}`), "", "Quer ficar com algum? 😊"].join("\n");
}

function formDaPessoa(p, chave) {
  return {
    id: p?.id ?? null, versao: p?.versao ?? null, chave, incerto: false,
    nome: p?.nome ?? "", telefone: mostrarTelefone(p?.telefone), quantidade: p?.quantidade ?? 1, observacao: p?.observacao ?? "",
  };
}

const camposDaPessoa = f => ({
  nome: textoOuNull(f.nome), telefone: normalizarTelefone(f.telefone) || null, quantidade: f.quantidade, observacao: textoOuNull(f.observacao),
});

function validarPessoa(f, pessoas) {
  const campos = {}, { nome, telefone } = camposDaPessoa(f);
  if (!nome) campos.nome = "Informe o nome.";
  if (textoOuNull(f.telefone) && !telefoneValido(f.telefone)) campos.telefone = "Complete o número: (xx) xxxxx-xxxx ou (xx) xxxx-xxxx.";
  const repetida = telefone && pessoas.find(p => p.telefone === telefone && p.id !== f.id);
  if (repetida) campos.telefone = `Este telefone já está na fila: ${repetida.nome}.`;
  return campos;
}

/** Só os erros do ovo: o resto do pedido não existe nesta tela. */
const validarOvo = (f, catalogo) =>
  Object.fromEntries(Object.entries(validar(f, null, catalogo)).filter(([c]) => c.startsWith("itens.")));

// ── 2. ESTADO ────────────────────────────────────────────────────────────────

function criarFila({ aoMudar = () => {}, confirmar = () => true, chave = gerarChave, limiteMs = LIMITE_MS } = {}) {
  const e = {
    tela: "lista", // "lista", "pessoa", "ovo" ou "escolher"
    aba: "fila", // na lista: "fila" ou "ovos"
    dados: null, catalogo: null, carregando: false, erroLista: null, enviando: false, aviso: null, campos: {},
    form: null, inicial: null, // o formulário aberto e como ele estava ao abrir
    pessoa: null, escolhidos: [], // em "escolher": quem compra e os ids dos ovos
  };
  const chamar = (...args) => apiComPrazo(limiteMs, ...args);
  const mudou = (parte = "tudo") => aoMudar(parte);
  const lerErro = erro => {
    if (!(erro instanceof ErroDaApi)) console.error(erro);
    return erro instanceof ErroDaApi
      ? { codigo: erro.codigo, mensagem: erro.message } : { codigo: "erro_interno", mensagem: "Algo deu errado. Tente de novo." };
  };

  let vez = 0;
  async function carregar() {
    const minha = ++vez; // uma resposta antiga não pode cobrir a nova
    e.carregando = true;
    mudou();
    try {
      const [dados, catalogo] = await Promise.all([chamar("GET", "fila"), e.catalogo ?? chamar("GET", "catalogo")]);
      if (minha !== vez) return;
      Object.assign(e, { dados, catalogo, erroLista: null });
    } catch (erro) {
      if (minha !== vez) return;
      e.erroLista = lerErro(erro);
    }
    e.carregando = false;
    mudou();
  }

  // ── Formulários ──

  function abrir(tela, form) {
    Object.assign(e, { tela, form, inicial: JSON.stringify(form), aviso: null, campos: {} });
    mudou();
  }
  function abrirAba(aba) {
    e.aba = aba;
    mudou();
  }
  const acharPessoa = id => e.dados.pessoas.find(p => p.id === id);
  const novaPessoa = () => abrir("pessoa", formDaPessoa(null, chave()));
  const editarPessoa = id => { const p = acharPessoa(id); if (p) abrir("pessoa", formDaPessoa(p, null)); };
  const novoOvo = () => abrir("ovo", { ...formVazio(chave()), quantidade: 1 });

  function fechar(aviso = null) {
    Object.assign(e, { tela: "lista", form: null, inicial: null, pessoa: null, escolhidos: [], aviso, campos: {} });
    mudou();
  }
  /** Devolve false se ela preferiu ficar. */
  async function voltar() {
    if (e.enviando) return false;
    if (e.form && JSON.stringify(e.form) !== e.inicial && !await confirmar(e.form.incerto
      ? "Não deu para confirmar se foi gravado. Sair e conferir na lista?" : "Sair sem salvar?")) return false;
    fechar();
    await carregar();
    return true;
  }

  function digitar(caminho, valor) {
    const [grupo, , campo] = caminho.split(".");
    if (grupo === "itens") {
      const i = e.form.itens[0];
      i[campo] = valor;
      i.preco_manual = !!valor.trim();
      aplicarPreco(i);
      delete e.campos["itens.0.preco_centavos"];
    } else {
      e.form[caminho] = valor;
      delete e.campos[caminho];
    }
    mudou("campos");
  }

  function contar(passo) {
    e.form.quantidade = Math.min(Math.max(e.form.quantidade + passo, 1), MAXIMO_DE_OVOS);
    delete e.campos.quantidade;
    mudou();
  }

  function aplicarPreco(i) {
    if (i.preco_manual) return;
    const s = sugerirPreco(i, e.catalogo);
    i.preco = s === null ? "" : textoCentavos(s);
  }

  function mudarOvo(novos) {
    const i = e.form.itens[0];
    Object.assign(i, novos);
    if (novos.meio === false) i.recheio2_id = null;
    seguirRecheio(i, novos, e.catalogo);
    if (i.docinhos !== undefined) delete e.campos["itens.0.docinhos"];
    aplicarPreco(i);
    for (const c of [...Object.keys(novos), ...("meio" in novos ? ["recheio_id", "recheio2_id"] : [])]) delete e.campos[`itens.0.${c}`];
    if (i.preco) delete e.campos["itens.0.preco_centavos"];
    mudou();
  }

  const mudarDocinhoDoOvo = (id, passo) => mudarOvo(somarDocinho(e.form.itens[0], id, passo, e.catalogo));
  const semDocinhosNoOvo = () => mudarOvo(trocarDocinhos(e.form.itens[0], {}, e.catalogo));

  /** Como no Cadastro: no meio a meio, a lista marca até 2 e um terceiro troca o segundo. */
  function mudarRecheioDoOvo(id) {
    const i = e.form.itens[0];
    if (!i.meio) return mudarOvo({ recheio_id: id });
    const antes = [i.recheio_id, i.recheio2_id].filter(r => r != null);
    const [recheio_id = null, recheio2_id = null] = antes.includes(id) ? antes.filter(r => r !== id) : [...antes.slice(0, 1), id];
    mudarOvo({ recheio_id, recheio2_id });
  }

  async function salvar() {
    const f = e.form;
    if (!f || e.enviando) return;
    const ovo = e.tela === "ovo";
    const campos = ovo ? validarOvo(f, e.catalogo) : validarPessoa(f, e.dados.pessoas);
    if (Object.keys(campos).length) {
      Object.assign(e, { campos, aviso: { codigo: "dados_invalidos", mensagem: "Confira os campos marcados." } });
      return mudou();
    }
    Object.assign(e, { enviando: true, aviso: null, campos: {} });
    mudou();
    try {
      const { temporada } = e.dados;
      if (ovo) await chamar("POST", "ovos_prontos", { chave_envio: f.chave_envio, temporada, quantidade: f.quantidade, ovo: camposDoItem(f.itens[0]) });
      else if (f.id) await chamar("PATCH", `fila/${f.id}`, { versao: f.versao, ...camposDaPessoa(f) });
      else await chamar("POST", "fila", { chave_envio: f.chave, temporada, ...camposDaPessoa(f) });
      e.enviando = false;
      fechar();
      return carregar();
    } catch (erro) {
      e.enviando = false;
      e.aviso = lerErro(erro);
      if (["versao_desatualizada", "nao_encontrado"].includes(e.aviso.codigo)) {
        fechar({ codigo: "mudou", mensagem: "Esta pessoa já tinha sido alterada, aqui ou em outro aparelho. Confira a lista e corrija de novo, se precisar." });
        return carregar();
      }
      e.campos = erro.campos ?? {};
      // Pode ter gravado. A mesma chave não duplica, mas também não leva uma mudança feita depois: a tela trava até confirmar.
      if (resultadoIncerto(erro)) {
        f.incerto = true;
        e.aviso.mensagem = "Sem resposta. Toque em “Tentar de novo” para confirmar se foi gravado; não vai duplicar.";
      }
      mudou();
    }
  }

  // ── Toques na lista ──

  /** Grava e relê a fila. Em caso de erro, o aviso fica por cima da lista já atualizada. */
  async function gravar(...args) {
    if (e.enviando) return;
    Object.assign(e, { enviando: true, aviso: null });
    mudou();
    let aviso = null;
    try { await chamar(...args); }
    catch (erro) {
      aviso = lerErro(erro);
      if (["versao_desatualizada", "nao_encontrado"].includes(aviso.codigo)) aviso.mensagem = "Isso já tinha mudado, em outro aparelho ou em um toque anterior. Confira a lista.";
      else if (aviso.codigo === "sem_conexao") aviso.mensagem = "Sem resposta. Confira a lista antes de tocar de novo.";
    }
    await carregar();
    Object.assign(e, { enviando: false, aviso });
    mudou();
  }
  const mudarPessoa = (p, corpo) => gravar("PATCH", `fila/${p.id}`, { versao: p.versao, ...corpo });
  const passar = (id, passou) => { const p = acharPessoa(id); return p && mudarPessoa(p, { passou }); };

  async function desistir() {
    const p = acharPessoa(e.form?.id);
    if (!p || e.enviando || !await confirmar(`${p.nome} desistiu? A pessoa sai da fila.`)) return;
    fechar();
    return mudarPessoa(p, { na_fila: 0 });
  }

  async function devolver(id) {
    const p = e.dados.sairam.find(x => x.id === id);
    if (!p || e.enviando) return;
    const pedido = p.pedido ? `\n\nO pedido ${p.pedido.numero} continua valendo.` : "";
    if (await confirmar(`Colocar ${p.nome} de volta na fila, no lugar em que estava?${pedido}`)) return mudarPessoa(p, { na_fila: 1 });
  }

  async function retirar(id) {
    const ovo = e.dados.ovos.find(o => o.id === id);
    if (!ovo || e.enviando || !await confirmar(`Retirar este ovo da pronta entrega, sem vender?\n\n${resumoDoItem(ovo, e.catalogo)}`)) return;
    return gravar("DELETE", `ovos_prontos/${id}`);
  }

  // ── Venda ──

  function vender(id) {
    const pessoa = acharPessoa(id);
    if (!pessoa || e.enviando) return;
    Object.assign(e, { tela: "escolher", pessoa, escolhidos: [], aviso: null });
    mudou();
  }
  function marcarOvo(id) {
    e.escolhidos = e.escolhidos.includes(id) ? e.escolhidos.filter(x => x !== id) : [...e.escolhidos, id];
    mudou();
  }

  return {
    estado: e, carregar, voltar, abrirAba, novaPessoa, editarPessoa, novoOvo, digitar, contar, mudarOvo, mudarRecheioDoOvo, mudarDocinhoDoOvo, semDocinhosNoOvo, salvar,
    passar, desistir, devolver, retirar, vender, marcarOvo,
    /** Endereço do pedido já preenchido, ou null se falta escolher. */
    linkDoPedido: () => (e.pessoa && e.escolhidos.length ? `/cadastro?fila=${e.pessoa.id}&ovos=${e.escolhidos.join(",")}` : null),
    /** Ao voltar ao app: fila e ovos em dia. Formulário aberto fica como está. */
    async voltouAoApp() {
      if (e.enviando || e.form) return;
      await carregar();
      if (e.tela !== "escolher" || !e.dados) return;
      // Enquanto ela conversava, a pessoa pode ter comprado ou o ovo pode ter sido vendido.
      const pessoa = acharPessoa(e.pessoa.id);
      if (!pessoa) return fechar({ codigo: "mudou", mensagem: `${e.pessoa.nome} já saiu da fila.` });
      Object.assign(e, { pessoa, escolhidos: e.escolhidos.filter(id => e.dados.ovos.some(o => o.id === id)) });
      mudou();
    },
  };
}

// ── 3. HTML ──────────────────────────────────────────────────────────────────

const htmlAvisoDaFila = a => (a ? `<div class="cad-aviso" role="alert">${escapeHtml(a.mensagem)}${a.codigo === "nao_autenticado" ? htmlEntrar() : ""}</div>` : "");

function htmlPessoa(p, ehProxima, e) {
  const { ovos } = e.dados;
  const [classe, situacao] = p.passou ? ["", "Passou a vez"]
    : p.recebe === p.quantidade ? ["da", "Dá para atender"]
      : p.recebe ? ["parte", `Só dá ${p.recebe} de ${p.quantidade}`] : ["", "Sem ovo por enquanto"];
  const link = ehProxima && linkWhatsApp(p.telefone, textoDaVez(p, ovos, e.catalogo));
  const entrada = new Date(p.criado_em);
  const botoes = [
    ehProxima && htmlBotao("vender", "Vai ficar com ovo", { valor: p.id, classe: "principal" }),
    link && `<a class="botao cad-whatsapp" id="whats-${p.id}" href="${escapeHtml(link)}" target="_blank" rel="noopener">WhatsApp</a>`,
    ehProxima && htmlBotao("passar", "Passar a vez", { valor: p.id }),
    p.passou ? htmlBotao("voltarVez", "Voltar a vez", { valor: p.id, rotulo: `Voltar a vez de ${p.nome}` }) : "",
  ].filter(Boolean).join("");
  return `<li class="fila-pessoa${ehProxima ? " proxima" : ""}"><div class="fila-nome"><span class="fila-lugar" aria-label="Lugar ${p.lugar}">${p.lugar}</span>
      <div><strong>${escapeHtml(p.nome)}</strong><span class="fila-situacao ${classe}">${ehProxima ? "Próxima da fila\u00a0· " : ""}${situacao}</span></div>
      ${htmlBotao("editarPessoa", "Editar", { valor: p.id, rotulo: `Editar ${p.nome}` })}</div>
    <p class="cad-dica">Quer ${contarOvos(p.quantidade)} · ${escapeHtml(p.telefone ? mostrarTelefone(p.telefone) : "sem telefone")} · entrou ${escapeHtml(dataBr(hojeEmSaoPaulo(entrada)))} às ${escapeHtml(horaCurta(entrada))}</p>
    ${p.observacao ? `<p class="fila-obs">${escapeHtml(p.observacao)}</p>` : ""}
    ${botoes && `<div class="fila-acoes">${botoes}</div>`}</li>`;
}

const origemDoOvo = o => (o.pedido_origem_numero ? `Do pedido ${o.pedido_origem_numero}, cancelado` : "Ovo extra");

function htmlOvos(e) {
  return agruparOvos(e.dados.ovos).map(({ ovo, ids }) => `<li class="fila-ovo"><div>
      <strong>${ids.length > 1 ? `${ids.length} × ` : ""}${prender(escapeHtml(resumoDoItem(ovo, e.catalogo)))}</strong>
      <p class="cad-dica">${escapeHtml([reais(ovo.preco_centavos), origemDoOvo(ovo), ovo.observacao].filter(Boolean).join(" · "))}</p></div>
    ${htmlBotao("retirar", ids.length > 1 ? "Retirar 1" : "Retirar", { valor: ids.at(-1), classe: "perigo", rotulo: `Retirar um ovo: ${resumoDoItem(ovo, e.catalogo)}` })}</li>`).join("");
}

function htmlSairam(sairam) {
  if (!sairam.length) return "";
  const motivo = p => (p.pedido ? `<a href="/cadastro?pedido=${Number(p.pedido.id)}">Comprou, pedido ${escapeHtml(p.pedido.numero)}</a>` : p.motivo === "desistiu" ? "Desistiu" : "Comprou, mas o pedido foi cancelado");
  return `<section class="fila-sairam"><details id="sairam"><summary>Já saíram da fila (${sairam.length})<span class="seta">${icone("avancar")}</span></summary><ul>${sairam.map(p => `<li class="fila-ovo">
    <div><strong>${escapeHtml(p.nome)}</strong><p class="cad-dica">${motivo(p)}</p></div>${htmlBotao("devolver", "Voltar à fila", { valor: p.id, rotulo: `Voltar ${p.nome} à fila` })}</li>`).join("")}</ul></details></section>`;
}

function htmlTelaDaFila(e) {
  const topo = `<header class="topo">${menu("fila")}<h1>Pronta entrega</h1>${htmlBotaoTopo("atualizar", "atualizar", "Atualizar a fila", e.carregando)}</header>`;
  const erro = e.erroLista ? `<div class="cad-aviso" role="alert">${escapeHtml(e.erroLista.mensagem)}${e.erroLista.codigo === "nao_autenticado" ? htmlEntrar() : htmlBotao("atualizar", "Tentar de novo", { classe: "largo" })}</div>` : "";
  if (!e.dados) return `${topo}<main class="cad-corpo">${erro || '<p class="cad-vazio" role="status">Carregando…</p>'}</main>`;

  const { pessoas, ovos, sairam } = e.dados;
  const { lista, proxima } = repartirOvos(pessoas, ovos.length);
  const pedidos = pessoas.reduce((s, p) => s + p.quantidade, 0);
  const numero = (nome, valor) => `<div><dt>${nome}</dt><dd>${valor}</dd></div>`;
  const todosPassaram = ovos.length && pessoas.length && proxima === null;
  const aba = (id, nome) => htmlBotao("aba", nome, { valor: id, marcado: e.aba === id });
  const partePessoas = `<section><div class="fila-titulo"><h2>Fila</h2>${htmlBotao("novaPessoa", "+ Pessoa", { classe: "cad-adicionar" })}</div>
      ${todosPassaram ? '<p class="cad-dica" role="status">Todos passaram a vez. Toque em “Voltar a vez” para oferecer de novo.</p>' : ""}
      ${lista.length ? `<ol>${lista.map(p => htmlPessoa(p, p.id === proxima, e)).join("")}</ol>` : '<p class="cad-dica">Ninguém na fila.</p>'}</section>
    ${htmlSairam(sairam)}`;
  const parteOvos = `<section class="fila-ovos"><div class="fila-titulo"><h2>Ovos prontos</h2>${htmlBotao("novoOvo", "+ Ovo extra", { classe: "cad-adicionar" })}</div>
      ${ovos.length ? `<ul>${htmlOvos(e)}</ul>` : '<p class="cad-dica">Nenhum ovo pronto sem dono. Ovo feito de pedido cancelado entra aqui sozinho.</p>'}</section>`;
  return `${topo}<main class="cad-corpo"${e.enviando ? " inert" : ""}>${erro}${htmlAvisoDaFila(e.aviso)}
    <dl class="cad-numeros fila-numeros">${numero("Ovos prontos", ovos.length)}${numero("Na fila", pessoas.length)}${numero("Ovos pedidos", pedidos)}</dl>
    <div class="fila-abas" role="group" aria-label="O que mostrar">${aba("fila", "Fila")}${aba("ovos", "Ovos prontos")}</div>
    ${e.aba === "ovos" ? parteOvos : partePessoas}</main>`;
}

function htmlContador(e, rotulo) {
  const n = e.form.quantidade;
  return `<div class="cad-campo" role="group" aria-label="${rotulo}"><span class="cad-rotulo">${rotulo}</span><div class="fila-contador">
    ${htmlBotao("contar", "−", { valor: -1, rotulo: "Diminuir", desligado: n <= 1 })}<output aria-live="polite">${n}</output>
    ${htmlBotao("contar", "+", { valor: 1, rotulo: "Aumentar", desligado: n >= MAXIMO_DE_OVOS })}</div>${htmlErro(e.campos, "quantidade")}</div>`;
}

function htmlFormDaFila(e) {
  const f = e.form, ovo = e.tela === "ovo";
  const titulo = ovo ? "Novo ovo extra" : f.id ? "Editar pessoa" : "Entrar na fila";
  const corpo = ovo
    ? `<section class="fila-extra">${htmlItem(e, f.itens[0], 0, null, false)}${htmlContador(e, "Quantos ovos iguais a este")}</section>`
    : `<section><div class="cad-pares">${htmlCampo("Nome", e.campos, "nome", "nome", f.nome, 'autocomplete="off" autocapitalize="words"')}
      ${htmlCampo("Telefone com DDD (opcional)", e.campos, "telefone", "telefone", f.telefone, `${ATRIBUTOS_TELEFONE} autocomplete="off"`)}</div>
      ${htmlContador(e, "Quantos ovos quer")}
      ${htmlCampo("Observação (opcional)", e.campos, "observacao", "observacao", f.observacao, 'placeholder="Ex.: prefere Ninho"')}</section>
      ${f.id ? htmlBotao("desistir", "Desistiu, tirar da fila", { classe: "largo perigo" }) : ""}`;
  return `<header class="topo">${htmlBotaoTopo("voltar", "voltar", "Voltar para a fila", e.enviando)}<h1>${titulo}</h1></header>
    <main class="cad-corpo estreito"${e.enviando || f.incerto ? " inert" : ""}>${corpo}</main>
    <footer class="cad-rodape">${htmlAvisoDaFila(e.aviso)}${htmlBotao("salvar", e.enviando ? "Enviando…" : f.incerto ? "Tentar de novo" : "Salvar", { classe: "principal", desligado: e.enviando })}</footer>`;
}

function htmlEscolherOvos(e, link) {
  const { pessoa, escolhidos } = e, n = escolhidos.length;
  return `<header class="topo">${htmlBotaoTopo("voltar", "voltar", "Voltar para a fila")}<h1>Ovos para ${escapeHtml(pessoa.nome)}</h1></header>
    <main class="cad-corpo estreito"><section><h2>Quais ovos?</h2><p class="cad-dica">Quer ${contarOvos(pessoa.quantidade)}.</p>
      ${pessoa.observacao ? `<p class="fila-obs">${escapeHtml(pessoa.observacao)}</p>` : ""}
      <div class="fila-escolha">${e.dados.ovos.map(o => `<button type="button" class="cad-cartao" id="ovo-${Number(o.id)}" data-acao="marcarOvo" data-valor="${Number(o.id)}" aria-pressed="${escolhidos.includes(o.id)}">
        <strong>${prender(escapeHtml(resumoDoItem(o, e.catalogo)))}</strong><span class="menor">${escapeHtml([reais(o.preco_centavos), origemDoOvo(o), o.observacao].filter(Boolean).join(" · "))}</span></button>`).join("")}</div></section></main>
    <footer class="cad-rodape">${link ? `<a class="botao principal largo" id="abrir-pedido" href="${escapeHtml(link)}">Abrir pedido com ${contarOvos(n)}</a>`
      : '<button type="button" class="principal" disabled>Escolha os ovos</button>'}</footer>`;
}

function htmlFila(e, link) {
  return e.tela === "lista" ? htmlTelaDaFila(e) : e.tela === "escolher" ? htmlEscolherOvos(e, link) : htmlFormDaFila(e);
}

// ── 4. PÁGINA ────────────────────────────────────────────────────────────────

function iniciarFila() {
  const raiz = document.getElementById("fila");
  const el = id => document.getElementById(id);
  const fila = criarFila({ aoMudar: desenhar, confirmar: perguntar });
  const e = fila.estado;
  let telaAnterior = "lista", abaAnterior = e.aba, avisoAnterior, htmlAnterior;
  if (history.state?.fila) history.replaceState(null, ""); // recarregou com um formulário aberto: volta na lista

  function desenhar(parte) {
    if (parte === "campos") { // sem redesenhar, para não fechar o teclado
      apagarErrosCorrigidos(raiz, e.campos);
      const i = e.tela === "ovo" && e.form.itens[0];
      if (i && el(`dica-preco-${i.uid}`)) el(`dica-preco-${i.uid}`).innerHTML = htmlDicaPreco(i, null, e.catalogo);
      return;
    }
    const html = htmlFila(e, fila.linkDoPedido());
    if (html === htmlAnterior) return; // redesenhar sem precisar pode engolir um toque
    htmlAnterior = html;
    const foco = document.activeElement?.id, aberto = el("sairam")?.open;
    redesenhar(raiz, html);
    if (aberto && el("sairam")) el("sairam").open = true;
    if (e.tela !== telaAnterior) {
      deslizar(raiz.querySelector("main"), e.tela === "lista" ? -1 : 1);
      telaAnterior = e.tela;
      window.scrollTo(0, 0);
      // O botão voltar do celular leva à fila em vez de sair da página.
      if (e.tela !== "lista" && !history.state?.fila) history.pushState({ fila: true }, "");
      if (e.tela === "lista" && history.state?.fila) history.back();
      if (e.tela === "pessoa" && !e.form.id) el("campo-nome")?.focus();
    } else if (foco) el(foco)?.focus({ preventScroll: true });
    if (e.aba !== abaAnterior) window.scrollTo(0, 0);
    abaAnterior = e.aba;
    if (e.aviso && e.aviso !== avisoAnterior) mostrarPrimeiroErro(raiz);
    avisoAnterior = e.aviso;
  }

  const numeroOuNull = v => (v === "" ? null : Number(v));
  const acoes = {
    entrar: () => location.reload(), // o Access mostra o login e volta para cá
    atualizar: fila.carregar, voltar: () => fila.voltar(), aba: d => fila.abrirAba(d.valor), salvar: fila.salvar, desistir: fila.desistir,
    novaPessoa: fila.novaPessoa, novoOvo: fila.novoOvo,
    editarPessoa: d => fila.editarPessoa(Number(d.valor)),
    contar: d => fila.contar(Number(d.valor)),
    passar: d => fila.passar(Number(d.valor), 1), voltarVez: d => fila.passar(Number(d.valor), 0),
    devolver: d => fila.devolver(Number(d.valor)), retirar: d => fila.retirar(Number(d.valor)),
    vender: d => fila.vender(Number(d.valor)), marcarOvo: d => fila.marcarOvo(Number(d.valor)),
    // Do formulário do ovo, em cadastro.js
    mudarItem: d => fila.mudarOvo({ [d.campo]: d.campo === "tipo_ovo" ? d.valor : numeroOuNull(d.valor) }),
    mudarRecheio: d => fila.mudarRecheioDoOvo(Number(d.valor)),
    mudarDocinho: d => fila.mudarDocinhoDoOvo(Number(d.valor), Number(d.campo)),
    semDocinhos: () => fila.semDocinhosNoOvo(),
    docinhosPadrao: () => fila.mudarOvo({ docinhos_manual: false }),
    ligarItem: d => fila.mudarOvo({ [d.campo]: !e.form.itens[0][d.campo] }),
    alternarItem: () => fila.mudarOvo({ aberto: !e.form.itens[0].aberto }),
    usarPreco: () => fila.mudarOvo({ preco_manual: false }),
  };
  raiz.addEventListener("click", ev => {
    const b = ev.target.closest("[data-acao]");
    if (b && !b.disabled) acoes[b.dataset.acao](b.dataset);
  });
  raiz.addEventListener("input", ev => {
    const c = ev.target;
    if (!c.dataset.campo) return;
    if (c.dataset.campo === "telefone") mascararCampo(c, e.form.telefone);
    fila.digitar(c.dataset.campo, c.value);
  });
  window.addEventListener("popstate", async () => {
    if (e.tela === "lista" || history.state?.fila) return;
    // Enquanto pergunta, a tela continua no histórico; ao sair dela, desenhar() tira de novo.
    history.pushState({ fila: true }, "");
    await fila.voltar();
  });
  aoVoltar(fila.voltouAoApp);
  fila.carregar();
}

if (typeof document !== "undefined" && document.getElementById("fila")) iniciarFila();
