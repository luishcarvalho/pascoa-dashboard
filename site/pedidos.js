// Produção: os ovos de cada dia e o status de cada um. Carregar depois de comum.js. Contrato em docs/api.md.
//
//   1. Funções puras: dias, agrupamento e descrição do ovo
//   2. criarProducao(): estado e gravação, sem DOM (testável com fetch simulado)
//   3. html*(): estado → HTML; todo dado passa por escapeHtml()
//   4. htmlFolha(): o que sai na impressora
//   5. iniciar(): liga o estado à página

const STATUS = [["a_fazer", "A fazer"], ["feito", "Feito"], ["entregue", "Entregue"]];
const TURNOS = ["Manhã", "Tarde", "Noite"];
const CIDADES_PRIMEIRO = ["dores", "divinopolis"]; // ordem da tela de 2026; as demais vêm em ordem alfabética
const LIMITE_MS = 20000;

// ── 1. FUNÇÕES PURAS ─────────────────────────────────────────────────────────

function hojeEmSaoPaulo(agora = new Date()) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(agora);
}

function semAcento(v) {
  return String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const ovos = n => plural(n, "ovo", "ovos");
const nomeDoDia = dia => (dia ? dataBr(dia) : "Sem dia combinado");
const nomeDoStatus = status => STATUS.find(s => s[0] === status)?.[1] ?? status;

/** [{ dia, ovos }] em ordem de data, com os sem dia no fim. */
function listarDias(pedidos) {
  const total = new Map();
  for (const p of pedidos) total.set(p.dia_entrega, (total.get(p.dia_entrega) ?? 0) + p.itens.length);
  return [...total].map(([dia, n]) => ({ dia, ovos: n }))
    .sort((a, b) => (a.dia === null) - (b.dia === null) || String(a.dia).localeCompare(String(b.dia)));
}

/** Primeiro dia com pedido a partir de hoje ou, se já passaram todos, o último. */
function diaPadrao(pedidos, hoje) {
  const datas = listarDias(pedidos).map(d => d.dia).filter(Boolean);
  return datas.find(d => d >= hoje) ?? datas.at(-1) ?? null;
}

/** Cidade → turno → entrega ou retirada. Grafias da mesma cidade ("divinopolis", "Divinópolis") ficam juntas. */
function agrupar(pedidos) {
  const cidades = new Map();
  for (const p of pedidos) {
    const chave = semAcento(p.cidade);
    if (!cidades.has(chave)) cidades.set(chave, { chave, nome: p.cidade ?? "Cidade não informada", pedidos: [] });
    cidades.get(chave).pedidos.push(p);
  }
  const posicao = c => (c.chave ? (CIDADES_PRIMEIRO.indexOf(c.chave) + 1 || 50) : 99);
  return [...cidades.values()]
    .sort((a, b) => posicao(a) - posicao(b) || a.chave.localeCompare(b.chave))
    .map(c => ({
      nome: c.nome, total: c.pedidos.length,
      turnos: [...TURNOS, null].map(turno => {
        const doTurno = c.pedidos.filter(p => p.turno === turno);
        return {
          nome: turno ?? "Turno a combinar",
          grupos: [["entrega", "Entrega"], ["retirada", "Retirada"]]
            .map(([m, nome]) => ({ modalidade: m, nome, pedidos: doTurno.filter(p => p.modalidade === m) }))
            .filter(g => g.pedidos.length),
        };
      }).filter(t => t.grupos.length),
    }));
}

function contarStatus(pedidos) {
  const total = { a_fazer: 0, feito: 0, entregue: 0 };
  for (const p of pedidos) for (const i of p.itens) total[i.status]++;
  return total;
}

/** Aviso antes de entregar tudo, ou null se não há o que avisar. */
function avisoDeEntrega(p) {
  const aFazer = p.itens.filter(i => i.status === "a_fazer").length;
  const linhas = [
    p.faltante_centavos > 0 && `Falta receber ${reais(p.faltante_centavos)}.`,
    aFazer && `${ovos(aFazer)} ainda ${aFazer === 1 ? "está" : "estão"} como “a fazer”.`,
  ].filter(Boolean);
  return linhas.length ? `${p.cliente?.nome ?? `Pedido ${p.numero}`}\n${linhas.join("\n")}\n\nMarcar tudo como entregue mesmo assim?` : null;
}

// ── 2. ESTADO ────────────────────────────────────────────────────────────────

function criarProducao({ aoMudar = () => {}, confirmar = () => true, hoje = hojeEmSaoPaulo, dia, soAFazer = false, limiteMs = LIMITE_MS } = {}) {
  const e = {
    catalogo: null, pedidos: null, dia, soAFazer, // dia: undefined = ainda não escolhido; null = sem dia
    carregando: false, atualizado: null, erro: null, aviso: null,
    gravando: new Set(), falhas: new Map(), // por id do ovo
    mantidos: new Set(), // ovos tocados que o filtro tiraria: ficam no lugar, para um toque duplo não cair no vizinho
    desfazer: null, // { texto, pedido_id, itens: [{ id, de, para }] }
  };
  // Uma leitura que começou antes de uma gravação pode trazer o status antigo: nesse pedido vale o da tela.
  let relogio = 0, leitura = 0;
  const mexidoEm = new Map();

  const chamar = (...args) => apiComPrazo(limiteMs, ...args);

  const lerErro = erro => {
    if (!(erro instanceof ErroDaApi)) console.error(erro);
    return erro instanceof ErroDaApi
      ? { codigo: erro.codigo, mensagem: erro.message } : { codigo: "erro_interno", mensagem: "Algo deu errado. Tente de novo." };
  };
  const acharPedido = id => e.pedidos?.find(p => p.id === id);
  const acharDoItem = id => e.pedidos?.find(p => p.itens.some(i => i.id === id));
  const ocupado = p => p.itens.some(i => e.gravando.has(i.id));

  async function carregar() {
    const minha = ++leitura, inicio = relogio;
    e.carregando = true;
    aoMudar();
    try {
      const [catalogo, { pedidos }] = await Promise.all([chamar("GET", "catalogo"), chamar("GET", "pedidos")]);
      if (minha !== leitura) return;
      const daTela = new Map((e.pedidos ?? []).map(p => [p.id, p]));
      const mantidos = new Set();
      e.catalogo = catalogo;
      e.pedidos = pedidos.map(p => {
        const local = daTela.get(p.id);
        if (local && (ocupado(local) || (mexidoEm.get(p.id) ?? 0) > inicio)) {
          for (const i of local.itens) if (e.mantidos.has(i.id)) mantidos.add(i.id);
          return local;
        }
        for (const i of p.itens) e.falhas.delete(i.id);
        return p;
      });
      Object.assign(e, { mantidos, erro: null, aviso: null, atualizado: new Date() });
      if (e.dia === undefined) e.dia = diaPadrao(e.pedidos, hoje());
      // Se outra pessoa mudou o ovo depois, desfazer apagaria a mudança dela.
      const d = e.desfazer;
      if (d && !d.itens.every(x => acharPedido(d.pedido_id)?.itens.find(i => i.id === x.id)?.status === x.para)) e.desfazer = null;
    } catch (erro) {
      if (minha !== leitura) return;
      e.erro = lerErro(erro);
    }
    e.carregando = false;
    aoMudar();
  }

  /** Reserva os ovos do pedido enquanto `acao` roda. A tela só muda de status com a resposta da API. */
  async function reservar(p, ids, acao) {
    ids.forEach(id => e.gravando.add(id));
    for (const i of p.itens) if (i.status === "a_fazer") e.mantidos.add(i.id);
    e.aviso = null;
    mexidoEm.set(p.id, ++relogio);
    aoMudar();
    try { await acao(); }
    catch (erro) {
      e.aviso = lerErro(erro);
      if (e.aviso.codigo === "versao_desatualizada") {
        e.aviso.mensagem = "O status já tinha mudado, em outro aparelho ou em um toque anterior. Confira e toque de novo.";
        try { await lerDeNovo(p.id); }
        catch (outro) { if (outro.codigo === "nao_encontrado") e.aviso = lerErro(outro); }
      }
      if (e.aviso.codigo === "nao_encontrado") {
        e.aviso.mensagem = "Este pedido foi alterado ou excluído por outra pessoa. Confira a lista.";
      }
    }
    ids.forEach(id => e.gravando.delete(id));
    mexidoEm.set(p.id, ++relogio);
    aoMudar();
    if (e.aviso?.codigo === "nao_encontrado") {
      const { aviso } = e;
      mexidoEm.delete(p.id);
      await carregar();
      e.aviso = aviso;
      aoMudar();
    }
  }

  /** Grava um por um e devolve só o que a API confirmou. Para no primeiro erro. */
  async function gravar(mudancas, feitas) {
    for (const m of mudancas) {
      e.falhas.delete(m.id);
      try {
        const { pedido } = await chamar("PATCH", `itens/${m.id}`, { status: m.para, status_anterior: m.de });
        const status = pedido.itens.find(i => i.id === m.id)?.status ?? m.para;
        const item = acharDoItem(m.id)?.itens.find(i => i.id === m.id);
        if (item) item.status = status;
        feitas.push(m);
        aoMudar();
      } catch (erro) {
        e.falhas.set(m.id, erro.codigo === "sem_conexao"
          ? `Sem confirmação de “${nomeDoStatus(m.para)}”. Toque de novo.` : `Não gravou “${nomeDoStatus(m.para)}”.`);
        throw erro;
      }
    }
  }

  async function mudarStatus(id, para) {
    const p = acharDoItem(id), item = p?.itens.find(i => i.id === id);
    if (!item || e.gravando.has(id) || (item.status === para && !e.falhas.has(id))) return;
    const feitas = [];
    await reservar(p, [id], async () => {
      await gravar([{ id, de: item.status, para }], feitas);
      e.desfazer = { texto: `${p.cliente?.nome ?? `Pedido ${p.numero}`}: ${nomeDoStatus(para).toLowerCase()}`, pedido_id: p.id, itens: feitas };
    });
  }

  /** Lê o pedido antes: o faltante e os ovos podem ter mudado em outro celular. */
  async function lerDeNovo(id) {
    const { pedido } = await chamar("GET", `pedidos/${id}`);
    e.pedidos = e.pedidos.map(p => (p.id === id ? pedido : p));
    return pedido;
  }

  async function entregarPedido(id) {
    const p = acharPedido(id);
    if (!p || ocupado(p)) return;
    const feitas = [];
    await reservar(p, p.itens.map(i => i.id), async () => {
      const atual = await lerDeNovo(id);
      const mudancas = atual.itens.filter(i => i.status !== "entregue").map(i => ({ id: i.id, de: i.status, para: "entregue" }));
      const aviso = mudancas.length ? avisoDeEntrega(atual) : null;
      if (aviso && !await confirmar(aviso)) return;
      try { await gravar(mudancas, feitas); }
      finally {
        if (feitas.length) e.desfazer = { texto: `${atual.cliente?.nome ?? `Pedido ${atual.numero}`}: ${ovos(feitas.length)} entregue${feitas.length === 1 ? "" : "s"}`, pedido_id: id, itens: feitas };
      }
    });
  }

  async function desfazer() {
    const d = e.desfazer, p = d && acharPedido(d.pedido_id);
    if (!p || ocupado(p)) return;
    const feitas = [];
    await reservar(p, d.itens.map(i => i.id), async () => {
      const atual = await lerDeNovo(p.id);
      const voltar = d.itens.filter(x => atual.itens.find(i => i.id === x.id)?.status === x.para);
      try { await gravar(voltar.map(x => ({ id: x.id, de: x.para, para: x.de })), feitas); }
      finally {
        const resto = voltar.filter(x => !feitas.some(f => f.id === x.id));
        e.desfazer = resto.length ? { ...d, itens: resto } : null;
      }
      if (voltar.length < d.itens.length) e.aviso = { codigo: "mudou", mensagem: "Outra pessoa já tinha mudado este pedido. Confira os ovos." };
    });
  }

  return {
    estado: e, carregar, mudarStatus, entregarPedido, desfazer,
    escolherDia(d) { e.dia = d; e.mantidos.clear(); aoMudar(); },
    alternarFiltro() { e.soAFazer = !e.soAFazer; e.mantidos.clear(); aoMudar(); },
    fecharDesfazer() { e.desfazer = null; aoMudar(); },
  };
}

// ── 3. HTML ──────────────────────────────────────────────────────────────────

function htmlErro(erro, acao = "atualizar") {
  const entrar = erro.codigo === "nao_autenticado";
  return `<div class="prod-aviso" role="alert"><p>${escapeHtml(erro.mensagem)}</p>
    <button type="button" id="btn-${acao}-erro" data-acao="${entrar ? "entrar" : acao}">${entrar ? "Entrar de novo" : "Atualizar"}</button></div>`;
}

/** Com "Só a fazer", aparecem os ovos a fazer e os que acabaram de ser tocados. */
const aparece = (e, i) => !e.soAFazer || i.status === "a_fazer" || e.mantidos.has(i.id);

/** Código para a etiqueta da caixa: "12-2" é o segundo ovo do pedido 12, na mesma ordem do Cadastro e do WhatsApp. */
const codigoDoOvo = (p, i) => (p.numero ? `${p.numero}-${p.itens.indexOf(i) + 1}` : "");

function htmlOvo(e, p, i) {
  const codigo = codigoDoOvo(p, i);
  const d = ovoPorExtenso(i, e.catalogo), falha = e.falhas.get(i.id), gravando = e.gravando.has(i.id);
  return `<li class="prod-ovo" data-status="${escapeHtml(i.status)}">
    <p class="prod-ovo-nome">${codigo ? `<span class="numero-pedido">${escapeHtml(codigo)}</span> ` : ""}<span>${escapeHtml(d.principal)}</span>${i.infantil ? ' <span class="prod-selo infantil">Infantil</span>' : ""}</p>
    <p class="prod-menor">${prender(escapeHtml(d.detalhes))}</p>
    ${i.observacao ? `<p class="prod-obs">${escapeHtml(i.observacao)}</p>` : ""}
    <div class="prod-status" role="group" aria-label="Status do ovo${codigo ? ` ${escapeHtml(codigo)}` : ""}" aria-busy="${gravando}">${STATUS.map(([s, nome]) =>
      `<button type="button" id="ovo-${i.id}-${s}" data-acao="status" data-id="${i.id}" data-valor="${s}" aria-pressed="${i.status === s}"${gravando ? ' aria-disabled="true"' : ""}>${nome}</button>`).join("")}</div>
    ${gravando ? '<p class="prod-menor">Gravando…</p>' : falha ? `<p class="prod-falha">${escapeHtml(falha)}</p>`
      : e.soAFazer && i.status !== "a_fazer" ? `<p class="prod-menor">✓ ${escapeHtml(nomeDoStatus(i.status))}. Sai desta lista ao atualizar.</p>` : ""}
  </li>`;
}

function htmlPedido(e, p) {
  const visiveis = p.itens.filter(i => aparece(e, i));
  const escondidos = p.itens.length - visiveis.length;
  const ocupado = p.itens.some(i => e.gravando.has(i.id));
  const falta = p.faltante_centavos > 0;
  return `<article class="prod-pedido">
    <div class="prod-cliente"><a href="/cadastro?pedido=${p.id}">${escapeHtml(p.cliente?.nome ?? "Cliente não informado")}</a>${etiquetaPedido(p.numero)}</div>
    <p class="prod-menor prod-como"><span class="prod-selo ${p.modalidade === "entrega" ? "entrega" : "retirada"}">${p.modalidade === "entrega" ? "Entrega" : "Retirada"}</span>${p.modalidade === "entrega" ? `<span>${escapeHtml(p.endereco_entrega ?? "Endereço a combinar")}</span>` : ""}</p>
    ${p.observacao ? `<p class="prod-obs">${escapeHtml(p.observacao)}</p>` : ""}
    <ul>${visiveis.map(i => htmlOvo(e, p, i)).join("")}</ul>
    ${escondidos ? `<p class="prod-menor">Mais ${ovos(escondidos)} deste pedido, já ${escondidos === 1 ? "feito ou entregue" : "feitos ou entregues"}.</p>` : ""}
    <div class="prod-rodape">
      <p>${falta ? `<strong class="prod-falta">Falta ${reais(p.faltante_centavos)}</strong>` : '<span class="pago">Pago</span>'}</p>
      ${p.itens.some(i => i.status !== "entregue") ? `<button type="button" id="entregar-${p.id}" data-acao="entregar" data-id="${p.id}"${ocupado ? ' aria-disabled="true"' : ""}>Entregar tudo</button>` : '<p class="prod-entregue">✓ Tudo entregue</p>'}
    </div>
  </article>`;
}

function htmlLista(e) {
  const doDia = e.pedidos.filter(p => p.dia_entrega === e.dia);
  const visiveis = doDia.filter(p => !e.soAFazer || p.itens.some(i => aparece(e, i)));
  if (!visiveis.length) {
    return `<p class="prod-vazio">${doDia.length ? "Nenhum ovo a fazer neste dia." : "Nenhum pedido neste dia."}</p>`;
  }
  return agrupar(visiveis).map(c => `<section class="prod-cidade">
    <h2>${escapeHtml(c.nome)} <span class="prod-menor">${plural(c.total, "pedido", "pedidos")}</span></h2>
    ${c.turnos.map(t => `<section class="prod-turno">
      <h3>${escapeHtml(t.nome)} <span class="prod-menor">${t.grupos.map(g => plural(g.pedidos.length, g.modalidade, `${g.modalidade}s`)).join(" · ")}</span></h3>
      <div class="prod-cartoes">${t.grupos.flatMap(g => g.pedidos).map(p => htmlPedido(e, p)).join("")}</div>
    </section>`).join("")}
  </section>`).join("");
}

const COR_STATUS = { a_fazer: "pendente", feito: "andando", entregue: "concluido" };

function htmlResumo(e) {
  const doDia = e.pedidos.filter(p => p.dia_entrega === e.dia);
  const total = contarStatus(doDia);
  const entregas = doDia.filter(p => p.modalidade === "entrega").length;
  const receber = doDia.reduce((s, p) => s + Math.max(0, p.faltante_centavos), 0);
  const hora = `${e.carregando ? "Atualizando…" : `${e.erro ? "Mostrando os dados de" : "Atualizado às"} ${e.atualizado.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`}`;
  return `<dl class="prod-contas">${STATUS.map(([s, nome]) => `<div data-status="${s}"><dt>${quadradinho(COR_STATUS[s])}${nome}</dt><dd>${total[s]}</dd></div>`).join("")}</dl>
    <div class="prod-resumo prod-menor"><p>${prender(`${plural(entregas, "entrega", "entregas")} · ${plural(doDia.length - entregas, "retirada", "retiradas")} · a receber ${reais(receber)}`)}</p><p>${hora}</p></div>`;
}

function htmlTela(e) {
  let html = `<header class="topo">${menu("pedidos")}<h1>Produção</h1>
      ${e.pedidos ? `<button type="button" id="btn-imprimir" class="icone" data-acao="imprimir" aria-label="Imprimir">${icone("imprimir")}</button>` : ""}
      <button type="button" id="btn-atualizar" class="icone" data-acao="atualizar" aria-label="Atualizar"${e.carregando ? ' aria-disabled="true"' : ""}>${icone("atualizar")}</button></header>
    <main class="corpo com-barra">`;
  if (e.erro) html += htmlErro(e.erro);
  if (!e.pedidos) return `${html}${e.carregando ? '<p class="prod-vazio" role="status">Carregando…</p>' : ""}</main>`;

  const dias = listarDias(e.pedidos);
  html += `<div class="prod-topo">
      ${htmlEscolhaDia({ dias: dias.map(d => ({ dia: d.dia, quantidade: d.ovos })), escolhido: e.dia ?? "sem", unidade: ["ovo", "ovos"] })}
      <button type="button" id="btn-filtro" class="interruptor moldura" role="switch" data-acao="filtro" aria-checked="${e.soAFazer}">Só a fazer<i></i></button>
      ${htmlResumo(e)}
  </div>
  ${htmlLista(e)}</main>`;
  if (e.aviso || e.desfazer) {
    html += `<div class="prod-barra">${e.aviso ? htmlErro(e.aviso) : ""}${e.desfazer ? `<div class="linha">
      <p role="status">${escapeHtml(e.desfazer.texto)}</p>
      <button type="button" id="btn-desfazer" data-acao="desfazer" class="principal">Desfazer</button>
      <button type="button" id="btn-fechar" data-acao="fechar" class="icone" aria-label="Fechar aviso">✕</button></div>` : ""}</div>`;
  }
  return html;
}

// ── 4. FOLHA IMPRESSA ────────────────────────────────────────────────────────
// Para a cozinha: o resumo do dia na primeira página e, em seguida, uma tabela por cidade e turno. Sem valores nem endereço.

/** O ovo em colunas. No meio a meio, a ordem dos sabores não importa: sai sempre a do catálogo. */
function colunasDoOvo(i, catalogo) {
  const nome = (grupo, id, vazio) => (id ? nomeNoCatalogo(catalogo, grupo, id) : vazio);
  const sabores = [i.recheio_id, i.recheio2_id].filter(Boolean).sort((a, b) => a - b).map(id => nome("recheios", id));
  return {
    tipo: i.tipo_ovo, chocolate: nome("chocolates", i.chocolate_id, "não informado"), casca: nome("cascas", i.casca_id, "não informada"),
    recheio: sabores.length > 1 ? sabores.map(s => `½\u00a0${s}`).join(" + ") : sabores[0] ?? "não informado",
    docinho: textoDocinhos(catalogo, i).replace(/(\d) /g, "$1\u00a0") || "sem docinho", embalagem: i.infantil ? "Infantil" : "Normal",
  };
}

/** Os pedidos do dia só com os ovos que vão para a folha. Com "Só a fazer", os já feitos ficam de fora. */
function pedidosDaFolha(e) {
  return e.pedidos.filter(p => p.dia_entrega === e.dia)
    .map(p => ({ ...p, folha: p.itens.filter(i => !e.soAFazer || i.status === "a_fazer") })).filter(p => p.folha.length);
}

/** Quantos ovos de cada, e quantas unidades de cada docinho: { linhas: [{ tipo, recheio, total, cascas: Map }], cascas: Map, docinhos: Map, embalagens: Map }. */
function resumirOvos(itens, catalogo) {
  const somar = (mapa, chave, n = 1) => mapa.set(chave, (mapa.get(chave) ?? 0) + n);
  const emOrdem = mapa => new Map([...mapa].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
  const linhas = new Map(), cascas = new Map(), docinhos = new Map(), embalagens = new Map();
  for (const i of itens) {
    const o = colunasDoOvo(i, catalogo), casca = `${o.chocolate} · ${o.casca}`, chave = JSON.stringify([o.tipo, o.recheio]);
    if (!linhas.has(chave)) linhas.set(chave, { tipo: o.tipo, recheio: o.recheio, total: 0, cascas: new Map() });
    const linha = linhas.get(chave);
    linha.total++;
    somar(linha.cascas, casca);
    somar(cascas, casca);
    const quantidades = quantidadesDocinhos(catalogo, i);
    if (!quantidades) somar(docinhos, o.docinho); // combinado antigo sem quantidade conhecida: conta o combinado
    else for (const [id, n] of Object.entries(quantidades)) somar(docinhos, textoDocinhos(catalogo, { docinhos: { [id]: n } }).replace(/^\d+ /, ""), n);
    somar(embalagens, o.embalagem);
  }
  return {
    linhas: [...linhas.values()].sort((a, b) => a.tipo.localeCompare(b.tipo) || b.total - a.total || a.recheio.localeCompare(b.recheio)),
    cascas: new Map([...cascas].sort((a, b) => a[0].localeCompare(b[0]))), docinhos: emOrdem(docinhos), embalagens: emOrdem(embalagens),
  };
}

function htmlResumoDaFolha(pedidos, catalogo) {
  const itens = pedidos.flatMap(p => p.folha), r = resumirOvos(itens, catalogo), colunas = [...r.cascas.keys()];
  const contagem = (titulo, mapa) => `<div><h3>${titulo}</h3><ul>${[...mapa].map(([nome, n]) => `<li><span>${escapeHtml(nome)}</span><b>${n}</b></li>`).join("")}</ul></div>`;
  const destinos = new Map(agrupar(pedidos).flatMap(c => c.turnos.map(t => [`${c.nome} · ${t.nome}`, t.grupos.flatMap(g => g.pedidos).reduce((s, p) => s + p.folha.length, 0)])));
  return `<div class="folha-resumo"><div><h2>Recheio × casca</h2>
    <table class="folha-matriz"><thead><tr><th>Recheio</th>${colunas.map(c => `<th>${c.split(" · ").map(escapeHtml).join("<br>")}</th>`).join("")}<th>Total</th></tr></thead>
      <tbody>${r.linhas.map(l => `<tr><th>${escapeHtml(l.tipo)} · ${escapeHtml(l.recheio)}</th>${colunas.map(c => `<td>${l.cascas.get(c) ?? ""}</td>`).join("")}<td><b>${l.total}</b></td></tr>`).join("")}
      <tr class="folha-total"><th>Total</th>${colunas.map(c => `<td>${r.cascas.get(c)}</td>`).join("")}<td>${itens.length}</td></tr></tbody></table></div>
    <div class="folha-contagens">${r.docinhos.size ? contagem("Docinhos (unidades)", r.docinhos) : ""}${contagem("Embalagem", r.embalagens)}${contagem("Cidade e turno", destinos)}</div></div>`;
}

/** A observação tem coluna própria: a do pedido na linha do nome, a do ovo na linha do ovo. Sem nenhuma, um traço. */
const obsDaFolha = texto => `<td class="folha-obs">${texto ? escapeHtml(texto) : "—"}</td>`;

function htmlPedidoDaFolha(p, catalogo) {
  return `<tbody><tr class="folha-pedido"><th colspan="8"><span>${p.numero ? `<b>${escapeHtml(p.numero)}</b> · ` : ""}${escapeHtml(p.cliente?.nome ?? "Cliente não informado")}</span>
      <small>${p.modalidade === "retirada" ? "Retirada" : "Entrega"} · ${ovos(p.folha.length)}${p.folha.length < p.itens.length ? ` de ${p.itens.length}` : ""}</small></th>${obsDaFolha(p.observacao)}</tr>
    ${p.folha.map(i => {
      const o = colunasDoOvo(i, catalogo);
      return `<tr><td><i class="folha-caixa">${i.status === "a_fazer" ? "" : "✓"}</i></td><td>${escapeHtml(codigoDoOvo(p, i))}</td>${[o.tipo, o.chocolate, o.casca].map(v => `<td>${escapeHtml(v)}</td>`).join("")}<td><b>${escapeHtml(o.recheio)}</b></td>
        <td>${escapeHtml(o.docinho)}</td><td>${i.infantil ? "<b>Infantil</b>" : "Normal"}</td>${obsDaFolha(i.observacao)}</tr>`;
    }).join("")}</tbody>`;
}

// Caixinha, código, tipo, chocolate, casca, recheio, docinho, embalagem e observação.
const LARGURAS_DA_FOLHA = `<colgroup>${[3, 5, 6, 7, 8, 18, 22, 7, 24].map(n => `<col style="width:${n}%">`).join("")}</colgroup>`;

function htmlFolha(e) {
  if (!e.pedidos) return "<p>Os pedidos ainda não carregaram. Feche a impressão e tente de novo.</p>";
  const pedidos = pedidosDaFolha(e), dia = `${escapeHtml(nomeDoDia(e.dia))}${e.soAFazer ? " · só a fazer" : ""}`;
  const topo = `<header><h1>Produção · ${dia}</h1><p>Páscoa ${escapeHtml(e.catalogo.temporada)} · ${plural(pedidos.length, "pedido", "pedidos")} · ${ovos(pedidos.reduce((s, p) => s + p.folha.length, 0))}</p></header>`;
  if (!pedidos.length) return `${topo}<p>${e.soAFazer ? "Nenhum ovo a fazer neste dia." : "Nenhum pedido neste dia."}</p>`;
  return `<section>${topo}${htmlResumoDaFolha(pedidos, e.catalogo)}</section>${agrupar(pedidos).map(c => `<section>${c.turnos.map(t => {
    const contar = lista => ovos(lista.reduce((s, p) => s + p.folha.length, 0));
    // O título vai no cabeçalho da tabela: se ela passar de uma página, ele se repete.
    return `<table class="folha-turno">${LARGURAS_DA_FOLHA}<thead><tr><th colspan="9"><span>${escapeHtml(c.nome)} · ${escapeHtml(t.nome)}</span><small>${dia} · ${contar(t.grupos.flatMap(g => g.pedidos))}</small></th></tr>
      <tr>${["", "Ovo", "Tipo", "Chocolate", "Casca", "Recheio", "Docinhos", "Embalagem", "Observação"].map(n => `<th>${n}</th>`).join("")}</tr></thead>${t.grupos.map(g => // entregas primeiro, depois retiradas
      `<tbody class="folha-grupo"><tr><th colspan="9">${g.nome} · ${plural(g.pedidos.length, "pedido", "pedidos")} · ${contar(g.pedidos)}</th></tr></tbody>${g.pedidos.map(p => htmlPedidoDaFolha(p, e.catalogo)).join("")}`).join("")}</table>`;
  }).join("")}</section>`).join("")}`;
}

// ── 5. PÁGINA ────────────────────────────────────────────────────────────────

function iniciar() {
  const raiz = document.getElementById("producao");
  const url = new URLSearchParams(location.search);
  const pedido = url.get("dia");
  const prod = criarProducao({
    aoMudar: desenhar, confirmar: perguntar,
    dia: pedido === "sem" ? null : /^\d{4}-\d{2}-\d{2}$/.test(pedido ?? "") ? pedido : undefined,
    soAFazer: url.get("filtro") === "a_fazer",
  });
  const e = prod.estado;
  const contar = criarContador(raiz, ".prod-contas dd", dd => dd.parentElement.dataset.status);
  let anterior;

  function desenhar() {
    const html = htmlTela(e);
    if (html === anterior) return; // redesenhar sem precisar pode engolir um toque
    anterior = html;
    const foco = document.activeElement?.id;
    redesenhar(raiz, html);
    contar();
    if (foco) document.getElementById(foco)?.focus({ preventScroll: true });
    // O dia fica no endereço: voltar do cadastro abre no mesmo lugar.
    if (e.dia !== undefined) history.replaceState(history.state, "", `?dia=${e.dia ?? "sem"}${e.soAFazer ? "&filtro=a_fazer" : ""}`);
  }

  const montarFolha = () => { document.getElementById("folha").innerHTML = htmlFolha(e); };
  function imprimir() {
    montarFolha();
    if (!matchMedia("(hover: none) and (prefers-reduced-motion: no-preference)").matches) return window.print(); // com mouse, já animou
    const botao = document.getElementById("btn-imprimir");
    botao.classList.add("imprimindo");
    setTimeout(() => { botao.classList.remove("imprimindo"); window.print(); }, 700);
  }
  window.addEventListener("beforeprint", montarFolha); // também pelo menu do navegador

  const acoes = {
    atualizar: () => { if (!e.carregando) prod.carregar(); },
    entrar: () => location.reload(), // o Access mostra o login e volta para cá
    imprimir,
    filtro: prod.alternarFiltro, desfazer: prod.desfazer, fechar: prod.fecharDesfazer,
    status: d => prod.mudarStatus(Number(d.id), d.valor),
    entregar: d => prod.entregarPedido(Number(d.id)),
  };
  raiz.addEventListener("click", ev => {
    const b = ev.target.closest("[data-acao]");
    if (b && b.getAttribute("aria-disabled") !== "true") acoes[b.dataset.acao](b.dataset);
  });
  raiz.addEventListener("escolher-dia", ev => { prod.escolherDia(ev.detail === "sem" ? null : ev.detail); window.scrollTo(0, 0); });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") prod.carregar(); });
  window.addEventListener("pageshow", ev => { if (ev.persisted) prod.carregar(); });
  window.addEventListener("online", () => prod.carregar());
  prod.carregar();
}

if (typeof document !== "undefined") iniciar();
