// Produção: os ovos de cada dia e o status de cada um. Carregar depois de comum.js. Contrato em docs/api.md.
//
//   1. Funções puras: dias, agrupamento e descrição do ovo
//   2. criarProducao(): estado e gravação, sem DOM (testável com fetch simulado)
//   3. html*(): estado → HTML; todo dado passa por escapeHtml()
//   4. iniciar(): liga o estado à página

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

/** Tudo o que a cozinha precisa saber do ovo: { principal, detalhes }. */
function descreverOvo(i, catalogo) {
  const nome = (grupo, id) => [...catalogo[grupo], ...(catalogo.inativos?.[grupo] ?? [])].find(o => o.id === id)?.nome
    ?? `Fora do catálogo (nº ${id})`;
  const recheio = !i.recheio_id ? "recheio não informado"
    : i.recheio2_id ? `½ ${nome("recheios", i.recheio_id)} + ½ ${nome("recheios", i.recheio2_id)}`
    : nome("recheios", i.recheio_id);
  return {
    principal: `${i.tipo_ovo} · ${recheio}`,
    detalhes: [
      i.chocolate_id ? `chocolate ${nome("chocolates", i.chocolate_id)}` : "chocolate não informado",
      i.casca_id && `casca ${nome("cascas", i.casca_id)}`,
      i.docinho_id ? `docinho ${nome("docinhos", i.docinho_id)}` : "sem docinho",
    ].filter(Boolean).join(" · "),
  };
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
  return linhas.length ? `${p.cliente?.nome ?? `Pedido ${p.id}`}\n${linhas.join("\n")}\n\nMarcar tudo como entregue mesmo assim?` : null;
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
      e.desfazer = { texto: `${p.cliente?.nome ?? `Pedido ${p.id}`}: ${nomeDoStatus(para).toLowerCase()}`, pedido_id: p.id, itens: feitas };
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
      if (aviso && !confirmar(aviso)) return;
      try { await gravar(mudancas, feitas); }
      finally {
        if (feitas.length) e.desfazer = { texto: `${atual.cliente?.nome ?? `Pedido ${id}`}: ${ovos(feitas.length)} entregue${feitas.length === 1 ? "" : "s"}`, pedido_id: id, itens: feitas };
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

function htmlOvo(e, i) {
  const d = descreverOvo(i, e.catalogo), falha = e.falhas.get(i.id), gravando = e.gravando.has(i.id);
  return `<li class="prod-ovo" data-status="${escapeHtml(i.status)}">
    <p class="prod-ovo-nome">${escapeHtml(d.principal)}${i.infantil ? ' <span class="prod-selo infantil">Infantil</span>' : ""}
      <span class="so-impressao">[${escapeHtml(nomeDoStatus(i.status))}] ${reais(i.preco_centavos)}</span></p>
    <p class="prod-menor">${escapeHtml(d.detalhes)}</p>
    ${i.observacao ? `<p class="prod-obs">${escapeHtml(i.observacao)}</p>` : ""}
    <div class="prod-status" role="group" aria-label="Status do ovo" aria-busy="${gravando}">${STATUS.map(([s, nome]) =>
      `<button type="button" id="ovo-${i.id}-${s}" data-acao="status" data-id="${i.id}" data-valor="${s}" aria-pressed="${i.status === s}"${gravando ? ' aria-disabled="true"' : ""}>${nome}</button>`).join("")}</div>
    ${gravando ? '<p class="prod-menor sem-impressao">Gravando…</p>' : falha ? `<p class="prod-falha">${escapeHtml(falha)}</p>`
      : e.soAFazer && i.status !== "a_fazer" ? `<p class="prod-menor sem-impressao">✓ ${escapeHtml(nomeDoStatus(i.status))}. Sai desta lista ao atualizar.</p>` : ""}
  </li>`;
}

function htmlPedido(e, p) {
  const visiveis = p.itens.filter(i => aparece(e, i));
  const escondidos = p.itens.length - visiveis.length;
  const ocupado = p.itens.some(i => e.gravando.has(i.id));
  const falta = p.faltante_centavos > 0;
  return `<article class="prod-pedido">
    <div class="prod-cliente"><a href="/cadastro?pedido=${p.id}">${escapeHtml(p.cliente?.nome ?? "Cliente não informado")}</a><span class="prod-menor">nº ${p.id}</span></div>
    ${p.modalidade === "entrega" ? `<p class="prod-menor">${escapeHtml(p.endereco_entrega ?? "Endereço a combinar")}</p>` : ""}
    ${p.observacao ? `<p class="prod-obs">${escapeHtml(p.observacao)}</p>` : ""}
    <ul>${visiveis.map(i => htmlOvo(e, i)).join("")}</ul>
    ${escondidos ? `<p class="prod-menor">Mais ${ovos(escondidos)} deste pedido, já ${escondidos === 1 ? "feito ou entregue" : "feitos ou entregues"}.</p>` : ""}
    <div class="prod-rodape">
      <p><span class="so-impressao">Total ${reais(p.total_centavos)} · Recebido ${reais(p.pago_centavos)} · </span>${
        falta ? `<strong class="prod-falta">Falta ${reais(p.faltante_centavos)}</strong>` : "Pago"}</p>
      ${p.itens.some(i => i.status !== "entregue") ? `<button type="button" id="entregar-${p.id}" data-acao="entregar" data-id="${p.id}"${ocupado ? ' aria-disabled="true"' : ""}>Entregar pedido todo</button>` : '<p class="prod-entregue">✓ Tudo entregue</p>'}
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
      <div class="so-impressao prod-cabecalho">
        <p><strong>Pedidos · ${escapeHtml(nomeDoDia(e.dia))}</strong> Páscoa ${escapeHtml(e.catalogo.temporada)}${e.soAFazer ? " · só a fazer" : ""}</p>
        <p>${escapeHtml(c.nome)}</p>
      </div>
      <h3>${escapeHtml(t.nome)}</h3>
      ${t.grupos.map(g => `<div class="prod-grupo">
        <h4><span class="prod-selo ${g.modalidade}">${g.nome}</span> ${plural(g.pedidos.length, "pedido", "pedidos")}</h4>
        <div class="prod-cartoes">${g.pedidos.map(p => htmlPedido(e, p)).join("")}</div>
      </div>`).join("")}
    </section>`).join("")}
  </section>`).join("");
}

function htmlResumo(e) {
  const doDia = e.pedidos.filter(p => p.dia_entrega === e.dia);
  const total = contarStatus(doDia);
  const entregas = doDia.filter(p => p.modalidade === "entrega").length;
  const receber = doDia.reduce((s, p) => s + Math.max(0, p.faltante_centavos), 0);
  return `<dl class="prod-contas">${STATUS.map(([s, nome]) => `<div data-status="${s}"><dt>${nome}</dt><dd>${total[s]}</dd></div>`).join("")}</dl>
    <p class="prod-menor">${plural(entregas, "entrega", "entregas")} · ${plural(doDia.length - entregas, "retirada", "retiradas")} · a receber ${reais(receber)}</p>`;
}

function htmlTela(e) {
  let html = `<div class="prod-topo">${menu("pedidos")}
    <div class="prod-linha"><h1>Produção</h1>
      <button type="button" id="btn-tema" data-acao="tema" class="icone" aria-label="Trocar tema claro ou escuro">◐</button>
      ${e.pedidos ? '<button type="button" id="btn-imprimir" data-acao="imprimir">Imprimir</button>' : ""}
      <button type="button" id="btn-atualizar" data-acao="atualizar"${e.carregando ? ' aria-disabled="true"' : ""}>Atualizar</button>
    </div>`;
  if (e.erro) html += htmlErro(e.erro);
  if (!e.pedidos) return `${html}</div>${e.carregando ? '<p class="prod-vazio" role="status">Carregando…</p>' : ""}`;

  const dias = listarDias(e.pedidos);
  if (!dias.some(d => d.dia === e.dia)) dias.push({ dia: e.dia, ovos: 0 });
  html += `<div class="prod-linha">
      <select id="dia" aria-label="Dia">${dias.map(d =>
        `<option value="${escapeHtml(d.dia ?? "sem")}"${d.dia === e.dia ? " selected" : ""}>${escapeHtml(nomeDoDia(d.dia))} (${ovos(d.ovos)})</option>`).join("")}</select>
      <button type="button" id="btn-filtro" data-acao="filtro" aria-pressed="${e.soAFazer}">Só a fazer</button>
    </div>
    ${htmlResumo(e)}
    <p class="prod-menor">${e.carregando ? "Atualizando…" : `${e.erro ? "Mostrando os dados de" : "Atualizado às"} ${e.atualizado.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`}</p>
  </div>
  ${htmlLista(e)}`;
  if (e.aviso || e.desfazer) {
    html += `<div class="prod-barra">${e.aviso ? htmlErro(e.aviso) : ""}${e.desfazer ? `<div class="prod-linha">
      <p role="status">${escapeHtml(e.desfazer.texto)}</p>
      <button type="button" id="btn-desfazer" data-acao="desfazer" class="principal">Desfazer</button>
      <button type="button" id="btn-fechar" data-acao="fechar" class="icone" aria-label="Fechar aviso">✕</button></div>` : ""}</div>`;
  }
  return html;
}

// ── 4. PÁGINA ────────────────────────────────────────────────────────────────

function iniciar() {
  const raiz = document.getElementById("producao");
  const url = new URLSearchParams(location.search);
  const pedido = url.get("dia");
  const prod = criarProducao({
    aoMudar: desenhar, confirmar: m => window.confirm(m),
    dia: pedido === "sem" ? null : /^\d{4}-\d{2}-\d{2}$/.test(pedido ?? "") ? pedido : undefined,
    soAFazer: url.get("filtro") === "a_fazer",
  });
  const e = prod.estado;
  let anterior;

  function desenhar() {
    const html = htmlTela(e);
    if (html === anterior) return; // redesenhar sem precisar pode engolir um toque
    anterior = html;
    const foco = document.activeElement?.id;
    const rolagem = raiz.querySelector(".menu")?.scrollLeft;
    raiz.innerHTML = html;
    const novoMenu = raiz.querySelector(".menu");
    if (rolagem !== undefined) novoMenu.scrollLeft = rolagem;
    if (foco) document.getElementById(foco)?.focus({ preventScroll: true });
    // O dia fica no endereço: voltar do cadastro abre no mesmo lugar.
    if (e.dia !== undefined) history.replaceState(history.state, "", `?dia=${e.dia ?? "sem"}${e.soAFazer ? "&filtro=a_fazer" : ""}`);
  }

  const acoes = {
    atualizar: () => { if (!e.carregando) prod.carregar(); },
    entrar: () => location.reload(), // o Access mostra o login e volta para cá
    tema() {
      const novo = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", novo);
      localStorage.setItem("theme", novo);
    },
    imprimir: () => window.print(),
    filtro: prod.alternarFiltro, desfazer: prod.desfazer, fechar: prod.fecharDesfazer,
    status: d => prod.mudarStatus(Number(d.id), d.valor),
    entregar: d => prod.entregarPedido(Number(d.id)),
  };
  raiz.addEventListener("click", ev => {
    const b = ev.target.closest("[data-acao]");
    if (b && b.getAttribute("aria-disabled") !== "true") acoes[b.dataset.acao](b.dataset);
  });
  raiz.addEventListener("change", ev => {
    if (ev.target.id === "dia") { prod.escolherDia(ev.target.value === "sem" ? null : ev.target.value); window.scrollTo(0, 0); }
  });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") prod.carregar(); });
  window.addEventListener("pageshow", ev => { if (ev.persisted) prod.carregar(); });
  window.addEventListener("online", () => prod.carregar());
  prod.carregar();
}

if (typeof document !== "undefined") iniciar();
