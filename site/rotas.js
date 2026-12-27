// Entregas do dia. Carregar depois de comum.js, local.js e detalhe.js. Contrato em docs/api.md.
//
//   1. Funções puras: links, grupos e pontos do mapa
//   2. criarEntregas(): estado e gravação, sem DOM (testável com fetch simulado)
//   3. html*(): estado → HTML; todo dado passa por escapeHtml()
//   4. Mapa: sempre à vista. O OpenStreetMap recebe só a região pedida, nunca nome nem endereço
//   5. iniciar(): liga o estado à página

const LIMITE_MS = 20000;
const CIDADE_NO_MAPA = { "dores": "Dores do Indaiá" }; // nome curto usado nos pedidos → nome que o mapa conhece
const CENTRO_PADRAO = [-19.463, -45.602]; // centro da cidade, para marcar o primeiro local
const CLASSE_DO_TURNO = { "Manhã": "manha", "Tarde": "tarde", "Noite": "noite" }; // cores em rotas.css
const LEAFLET = "https://unpkg.com/leaflet@1.9.4/dist/leaflet";

// ── 1. FUNÇÕES PURAS ─────────────────────────────────────────────────────────

const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const nomeDoDia = dia => (dia ? dataBr(dia) : "Sem dia combinado");
const temPonto = x => typeof x?.lat === "number" && typeof x?.lon === "number";
const entregue = x => x.ovos > 0 && x.entregues === x.ovos;

function mostrarTelefone(d) {
  return /^\d{10,11}$/.test(d) ? `(${d.slice(0, 2)}) ${d.slice(2, -4)}-${d.slice(-4)}` : d;
}

function linkWhatsApp(telefone) {
  return /^\d{10,11}$/.test(telefone ?? "") ? `https://wa.me/55${telefone}` : null;
}

/** Google Maps com as coordenadas ou, sem elas, o endereço. null se não há o que procurar. */
function linkMapa(x) {
  if (!temPonto(x) && !x.endereco_entrega) return null;
  const cidade = x.cidade && (CIDADE_NO_MAPA[x.cidade.trim().toLowerCase()] ?? x.cidade);
  const busca = temPonto(x) ? `${x.lat},${x.lon}` : [x.endereco_entrega, cidade, "Minas Gerais"].filter(Boolean).join(", ");
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(busca)}`;
}

const chaveDoTurno = turno => turno ?? "sem";
const classeDoTurno = turno => `turno-${CLASSE_DO_TURNO[turno] ?? "sem"}`;

/** As do turno escolhido (null: todas). */
const entregasVisiveis = e => e.rota.entregas.filter(x => e.turno === null || chaveDoTurno(x.turno) === e.turno);
const somarOvos = entregas => entregas.reduce((s, x) => s + x.ovos, 0);
/** A carga: os ovos que ainda vão sair para entrega. */
function ovosPorEntregar(entregas) { return entregas.reduce((s, x) => s + x.ovos - x.entregues, 0); }

/** Entregas por turno, na ordem da API. */
function agruparPorTurno(entregas) {
  const turnos = new Map();
  for (const x of entregas) {
    if (!turnos.has(x.turno)) turnos.set(x.turno, []);
    turnos.get(x.turno).push(x);
  }
  return [...turnos].map(([turno, lista]) => ({ nome: turno ?? "Turno a combinar", entregas: lista }));
}

/** "Rua A, 10" e "rua a 10" são o mesmo endereço. Sem número não dá para saber qual é a casa: null. */
function chaveDaCasa(x) {
  if (!/\d/.test(x.endereco_entrega ?? "")) return null;
  return [x.endereco_entrega, x.cidade ?? ""].map(t =>
    t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()).join("|");
}
const MESMA_CASA_M = 100; // folga do toque no mapa; mais longe que isso, um dos locais está errado e os dois aparecem
const metrosEntre = (a, b) => Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos(a.lat * Math.PI / 180)) * 111320;

/**
 * Um ponto por casa, na cor do primeiro turno que falta entregar. Quem decide é o endereço escrito, com folga na
 * posição: vizinhos têm números diferentes e nunca se juntam por estarem perto, só se a posição for idêntica.
 */
function pontosDoMapa(entregas) {
  const pontos = [];
  for (const x of entregas) {
    if (!temPonto(x)) continue;
    const casa = chaveDaCasa(x);
    let p = pontos.find(q => q.lat === x.lat && q.lon === x.lon || casa && q.casa === casa && metrosEntre(q, x) <= MESMA_CASA_M);
    if (!p) pontos.push(p = { lat: x.lat, lon: x.lon, casa, entregas: [], turno: x.turno, entregue: true });
    p.entregas.push(x);
    if (p.entregue && !entregue(x)) Object.assign(p, { entregue: false, turno: x.turno });
  }
  return pontos;
}

/** Aviso antes de entregar, ou null se não há o que avisar. */
function avisoDeEntrega(p) {
  const aFazer = p.itens.filter(i => i.status === "a_fazer").length;
  const linhas = [
    p.faltante_centavos > 0 && `Falta receber ${reais(p.faltante_centavos)}.`,
    aFazer && `${plural(aFazer, "ovo ainda está", "ovos ainda estão")} como “a fazer”.`,
  ].filter(Boolean);
  return linhas.length ? `${p.cliente?.nome ?? `Pedido ${p.numero}`}\n${linhas.join("\n")}\n\nMarcar como entregue mesmo assim?` : null;
}

// ── 2. ESTADO ────────────────────────────────────────────────────────────────

function criarEntregas({ aoMudar = () => {}, confirmar = () => true, dia, limiteMs = LIMITE_MS } = {}) {
  const e = {
    rota: null, turno: null, // turno escolhido, "sem" (a combinar) ou null (todos)
    carregando: false, trocando: false, atualizado: null, erro: null, aviso: null,
    gravando: new Set(), falhas: new Map(), // por pedido_id
    desfazer: null, // { texto, pedido_id, itens: [{ id, de }] }
    mapa: { erro: null },
  };
  // Uma leitura que começou antes de uma gravação pode trazer dados antigos: nesse pedido vale o da tela.
  let relogio = 0, leitura = 0;
  const mexidoEm = new Map();

  const chamar = (...args) => apiComPrazo(limiteMs, ...args);

  const lerErro = erro => {
    if (!(erro instanceof ErroDaApi)) console.error(erro);
    return erro instanceof ErroDaApi
      ? { codigo: erro.codigo, mensagem: erro.message } : { codigo: "erro_interno", mensagem: "Algo deu errado. Tente de novo." };
  };
  const achar = id => e.rota?.entregas.find(x => x.pedido_id === id);

  /** `novo`: "AAAA-MM-DD", null (sem dia) ou undefined (a API escolhe). O dia só muda se a leitura der certo. */
  async function carregar(novo = e.rota ? e.rota.dia : dia) {
    const minha = ++leitura, inicio = relogio;
    Object.assign(e, { carregando: true, trocando: Boolean(e.rota) && novo !== e.rota.dia });
    aoMudar();
    try {
      const rota = await chamar("GET", `rotas${novo === undefined ? "" : `?dia=${novo ?? "sem"}`}`);
      if (minha !== leitura) return;
      rota.entregas = rota.entregas.map(x => {
        const local = achar(x.pedido_id);
        if (local && (e.gravando.has(x.pedido_id) || (mexidoEm.get(x.pedido_id) ?? 0) > inicio)) return local;
        e.falhas.delete(x.pedido_id);
        return x;
      });
      Object.assign(e, { rota, erro: null, aviso: null, atualizado: new Date() });
      if (e.turno !== null && !rota.entregas.some(x => chaveDoTurno(x.turno) === e.turno)) e.turno = null;
      // Se outra pessoa mudou o pedido depois, o desfazer não vale mais.
      if (e.desfazer && !(achar(e.desfazer.pedido_id)?.entregues >= e.desfazer.itens.length)) e.desfazer = null;
    } catch (erro) {
      if (minha !== leitura) return;
      e.erro = lerErro(erro);
    }
    Object.assign(e, { carregando: false, trocando: false });
    aoMudar();
  }

  /** Leva para o cartão só o que a API respondeu. */
  function aplicar(pedido) {
    const x = achar(pedido.id);
    if (!x) return;
    const contar = (...status) => pedido.itens.filter(i => status.includes(i.status)).length;
    Object.assign(x, {
      ovos: pedido.itens.length, prontos: contar("feito", "entregue"), entregues: contar("entregue"),
      faltante_centavos: pedido.faltante_centavos,
    });
  }

  async function reservar(id, acao) {
    e.gravando.add(id);
    e.falhas.delete(id);
    e.aviso = null;
    mexidoEm.set(id, ++relogio);
    aoMudar();
    try { await acao(); }
    catch (erro) {
      e.aviso = lerErro(erro);
      e.falhas.set(id, e.aviso.codigo === "sem_conexao" ? "Sem confirmação. Tente de novo." : "Não gravou tudo. Tente de novo.");
      if (e.aviso.codigo === "versao_desatualizada") {
        e.aviso.mensagem = "O status já tinha mudado, em outro aparelho ou em um toque anterior. Confira e tente de novo.";
        try { aplicar((await chamar("GET", `pedidos/${id}`)).pedido); }
        catch (outro) { if (outro.codigo === "nao_encontrado") e.aviso = lerErro(outro); }
      }
      if (e.aviso.codigo === "nao_encontrado") e.aviso.mensagem = "Este pedido foi alterado ou excluído por outra pessoa. Confira a lista.";
    }
    e.gravando.delete(id);
    mexidoEm.set(id, ++relogio);
    aoMudar();
    if (e.aviso?.codigo === "nao_encontrado") {
      const { aviso } = e;
      mexidoEm.delete(id);
      await carregar();
      e.aviso = aviso;
      aoMudar();
    }
  }

  /** Grava um por um; `feitas` recebe só o que a API confirmou. Para no primeiro erro. */
  async function gravar(mudancas, feitas) {
    for (const m of mudancas) {
      const { pedido } = await chamar("PATCH", `itens/${m.id}`, { status: m.para, status_anterior: m.de });
      feitas.push(m);
      aplicar(pedido);
    }
  }

  async function entregar(id) {
    if (!achar(id) || e.gravando.has(id)) return;
    await reservar(id, async () => {
      // Lê antes: o faltante e os ovos podem ter mudado em outro celular.
      const { pedido } = await chamar("GET", `pedidos/${id}`);
      aplicar(pedido);
      const mudancas = pedido.itens.filter(i => i.status !== "entregue").map(i => ({ id: i.id, de: i.status, para: "entregue" }));
      const aviso = mudancas.length ? avisoDeEntrega(pedido) : null;
      if (aviso && !await confirmar(aviso)) return;
      const feitas = [];
      try { await gravar(mudancas, feitas); }
      finally {
        if (feitas.length) {
          const parcial = feitas.length < mudancas.length ? ` (${feitas.length} de ${plural(mudancas.length, "ovo", "ovos")})` : "";
          e.desfazer = { texto: `${pedido.cliente?.nome ?? `Pedido ${pedido.numero}`}: entregue${parcial}`, pedido_id: id, itens: feitas };
        }
      }
    });
  }

  async function desfazer() {
    const d = e.desfazer;
    if (!d || e.gravando.has(d.pedido_id)) return;
    await reservar(d.pedido_id, async () => {
      const { pedido } = await chamar("GET", `pedidos/${d.pedido_id}`);
      aplicar(pedido);
      const voltar = d.itens.filter(x => pedido.itens.find(i => i.id === x.id)?.status === "entregue");
      const feitas = [];
      try { await gravar(voltar.map(x => ({ id: x.id, de: "entregue", para: x.de })), feitas); }
      finally {
        const resto = voltar.filter(x => !feitas.some(f => f.id === x.id));
        e.desfazer = resto.length ? { ...d, itens: resto } : null;
      }
      if (voltar.length < d.itens.length) e.aviso = { codigo: "mudou", mensagem: "Outra pessoa já tinha mudado este pedido. Confira a entrega." };
    });
  }

  /** Pelo botão dos detalhes, a qualquer hora. Se foi entregue agora há pouco, cada ovo volta ao que era; senão, a "feito". */
  async function desfazerEntrega(id) {
    if (!achar(id) || e.gravando.has(id)) return;
    await reservar(id, async () => {
      const { pedido } = await chamar("GET", `pedidos/${id}`);
      aplicar(pedido);
      const entregues = pedido.itens.filter(i => i.status === "entregue");
      if (!entregues.length || !await confirmar(`${pedido.cliente?.nome ?? `Pedido ${pedido.numero}`}\n\nDesfazer a entrega? O pedido volta para as entregas por fazer.`)) return;
      const antes = e.desfazer?.pedido_id === id ? e.desfazer.itens : [], feitas = [];
      try { await gravar(entregues.map(i => ({ id: i.id, de: "entregue", para: antes.find(a => a.id === i.id)?.de ?? "feito" })), feitas); }
      finally {
        const resto = antes.filter(x => !feitas.some(f => f.id === x.id)); // caiu no meio: o que falta ainda sabe a que voltar
        if (antes.length) e.desfazer = resto.length ? { ...e.desfazer, itens: resto } : null;
      }
    });
  }

  /** `ponto`: { lat, lon } ou null, para tirar do mapa. Devolve a mensagem de erro, ou null se gravou. */
  async function marcarLocal(id, ponto) {
    const x = achar(id);
    if (!x) return "Esta entrega saiu da lista. Feche e confira.";
    try {
      const r = await chamar("PUT", `pedidos/${id}/local`,
        { endereco_entrega: x.endereco_entrega, cidade: x.cidade, lat: ponto?.lat ?? null, lon: ponto?.lon ?? null });
      for (const outro of r.pedidos) {
        mexidoEm.set(outro, ++relogio);
        const atual = achar(outro);
        if (atual) Object.assign(atual, { lat: r.lat, lon: r.lon });
      }
      aoMudar();
      return null;
    } catch (erro) {
      const { codigo, mensagem } = lerErro(erro);
      if (!["versao_desatualizada", "nao_encontrado"].includes(codigo)) return mensagem;
      carregar();
      return "Este pedido mudou em outro aparelho. Feche esta janela e confira o endereço.";
    }
  }

  /** Link curto do Google Maps → endereço completo. */
  const abrirLink = async link => (await chamar("POST", "rotas/link", { link })).url;

  /** O pedido inteiro e os nomes das opções dele. O catálogo só é lido uma vez por temporada. */
  let catalogo = null;
  async function lerDetalhe(id) {
    const { pedido } = await chamar("GET", `pedidos/${id}`);
    if (catalogo?.temporada !== pedido.temporada) catalogo = await chamar("GET", `catalogo?temporada=${encodeURIComponent(pedido.temporada)}`);
    return { pedido, catalogo };
  }

  return {
    estado: e, carregar, entregar, desfazer, desfazerEntrega, marcarLocal, abrirLink, lerDetalhe,
    escolherTurno(turno) { e.turno = turno; aoMudar(); },
    fecharDesfazer() { e.desfazer = null; aoMudar(); },
  };
}

// ── 3. HTML ──────────────────────────────────────────────────────────────────

function htmlErro(erro) {
  const entrar = erro.codigo === "nao_autenticado";
  return `<div class="ent-aviso" role="alert"><p>${escapeHtml(erro.mensagem)}</p>
    <button type="button" data-acao="${entrar ? "entrar" : "atualizar"}">${entrar ? "Entrar de novo" : "Atualizar"}</button></div>`;
}

/** O básico da entrega, igual no cartão da lista e no balão do pin. No cartão, os ovos vão na bolinha, como no pin. */
function htmlResumo(x, noCartao = false) {
  const endereco = [x.endereco_entrega ?? "Endereço a combinar", x.cidade].filter(Boolean).join(", ");
  const ovos = plural(x.ovos - (entregue(x) ? 0 : x.entregues), "ovo", "ovos");
  const bolinha = noCartao ? `<span class="ent-numero ${entregue(x) ? "entregue" : classeDoTurno(x.turno)}" role="img" aria-label="${entregue(x) ? "Entregue" : ovos}" title="${ovos}">${entregue(x) ? "✓" : ovosPorEntregar([x])}</span>` : "";
  const linha = [(!noCartao || entregue(x)) && ovos, !noCartao && escapeHtml(x.turno ?? "Turno a combinar"),
    entregue(x) ? '<span class="ent-ok">✓ Entregue</span>' : x.entregues && plural(x.entregues, "já entregue", "já entregues")].filter(Boolean).join(" · ");
  return `<span class="ent-balao-topo">${bolinha}<strong>${escapeHtml(x.cliente ?? "Cliente não informado")}</strong>${etiquetaPedido(x.numero)}</span>
      <span>${escapeHtml(endereco)}</span>
      <span class="ent-balao-ovos">${prender(linha)}</span>
      <span class="ent-balao-pe">${x.faltante_centavos > 0 ? `<span class="ent-falta">Falta ${reais(x.faltante_centavos)}</span>` : '<span class="ent-ok">Pago</span>'}
        <span class="ent-balao-abrir"><span>Detalhes</span>${icone("avancar")}</span></span>`;
}

/** O cartão inteiro abre a janela de detalhe.js, onde ficam o contato, o Entregue e a correção do local. */
function htmlEntrega(e, x) {
  const id = x.pedido_id, gravando = e.gravando.has(id), falha = e.falhas.get(id);
  return `<li class="ent-cartao${entregue(x) ? " entregue" : ""}">
    <button type="button" id="entrega-${id}" class="ent-balao" data-acao="detalhe" data-id="${id}" aria-haspopup="dialog">
      ${htmlResumo(x, true)}</button>
    ${gravando ? '<p class="ent-recado" role="status">Gravando…</p>' : falha ? `<p class="ent-recado ent-falta">${escapeHtml(falha)}</p>` : ""}
    ${temPonto(x) ? "" : `<button type="button" id="local-${id}" class="ent-local" data-acao="local" data-id="${id}">${icone("local")}Marcar local</button>`}
  </li>`;
}

function htmlCabecalho(e) {
  return `${menu("rotas")}<h1>Entregas</h1>
    <button type="button" id="btn-atualizar" class="icone" data-acao="atualizar" aria-label="Atualizar"${e.carregando ? ' aria-disabled="true"' : ""}>${icone("atualizar")}</button>`;
}

/** Filtro de turno, que também é a legenda das cores do mapa. Com um turno só, não aparece. */
function htmlTurnos(e) {
  const turnos = agruparPorTurno(e.rota.entregas);
  if (turnos.length < 2) return "";
  const botao = (valor, nome, lista, classe = "") => `<button type="button" id="turno-${escapeHtml(valor || "todos")}" data-acao="turno" data-turno="${escapeHtml(valor)}" aria-pressed="${(e.turno ?? "") === valor}"><b>${classe ? `<i class="${classe}"></i>` : ""}${escapeHtml(nome)}</b> <span>${plural(lista.length, "entrega", "entregas")} · ${plural(somarOvos(lista), "ovo", "ovos")}</span></button>`;
  return `<div class="ent-turnos" role="group" aria-label="Turno">${botao("", "Todos", e.rota.entregas)}${turnos.map(t =>
    botao(chaveDoTurno(t.entregas[0].turno), t.entregas[0].turno ?? "A combinar", t.entregas, classeDoTurno(t.entregas[0].turno))).join("")}</div>`;
}

function htmlTopo(e) {
  let html = e.erro ? htmlErro(e.erro) : "";
  if (!e.rota) return html + (e.carregando ? '<p class="ent-vazio" role="status">Carregando…</p>' : "");

  const { dia } = e.rota, entregas = entregasVisiveis(e);
  const faltam = entregas.filter(x => !entregue(x)).length;
  const receber = entregas.reduce((s, x) => s + Math.max(0, x.faltante_centavos), 0);
  const semPonto = entregas.filter(x => !temPonto(x)).length;
  html += `<div class="ent-cabeca">${htmlEscolhaDia({ dias: e.rota.dias.map(d => ({ dia: d.dia, quantidade: d.entregas })), escolhido: dia ?? "sem", unidade: ["entrega", "entregas"] })}
    ${htmlTurnos(e)}
    <div class="ent-resumo"><p><strong>${faltam ? `${plural(faltam, "entrega", "entregas")} por fazer, ${plural(ovosPorEntregar(entregas), "ovo", "ovos")}` : "Nenhuma entrega por fazer"}</strong> · a receber ${reais(receber)}</p>
    <p class="ent-menor">${e.carregando ? "Atualizando…" : `${e.erro ? "Mostrando os dados de" : "Atualizado às"} ${e.atualizado.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`}</p>
    ${semPonto ? `<p class="ent-sem-local">${plural(semPonto, "entrega", "entregas")} sem local no mapa.</p>` : ""}</div></div>`;
  if (e.mapa.erro) html += `<div class="ent-aviso" role="status"><p>${escapeHtml(e.mapa.erro)}</p><button type="button" id="btn-mapa" data-acao="mapa">Tentar de novo</button></div>`;
  return html;
}

function htmlLista(e) {
  if (!e.rota) return "";
  if (e.trocando) return '<p class="ent-vazio" role="status">Carregando…</p>';
  if (!e.rota.entregas.length) return '<p class="ent-vazio">Nenhuma entrega neste dia.</p>';
  return agruparPorTurno(entregasVisiveis(e)).map(t => `<section><h2>${escapeHtml(t.nome)} <span class="ent-menor">${plural(t.entregas.length, "entrega", "entregas")} · ${plural(somarOvos(t.entregas), "ovo", "ovos")}</span></h2>
    <ul>${t.entregas.map(x => htmlEntrega(e, x)).join("")}</ul></section>`).join("");
}

function htmlBarra(e) {
  if (!e.aviso && !e.desfazer) return "";
  return `<div class="ent-barra">${e.aviso ? htmlErro(e.aviso) : ""}${e.desfazer ? `<div class="linha">
    <p role="status">${escapeHtml(e.desfazer.texto)}</p>
    <button type="button" id="btn-desfazer" data-acao="desfazer" class="principal">Desfazer</button>
    <button type="button" id="btn-fechar" data-acao="fechar" class="icone" aria-label="Fechar aviso">✕</button></div>` : ""}</div>`;
}

// ── 4. MAPA ──────────────────────────────────────────────────────────────────

let cargaDoLeaflet = null; // uma carga só, mesmo pedida pelo mapa e pela janela Marcar local ao mesmo tempo

function carregarLeaflet() {
  const incluir = (tag, atributos) => new Promise((pronto, falhou) => {
    const no = Object.assign(document.createElement(tag), atributos, { crossOrigin: "anonymous", onload: pronto });
    no.onerror = () => { no.remove(); falhou(new Error("Leaflet não carregou")); };
    document.head.append(no);
  });
  // O estilo vem antes: sem ele, o mapa apareceria desmontado.
  cargaDoLeaflet ??= incluir("link", { rel: "stylesheet", href: `${LEAFLET}.css`, integrity: "sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=" })
    .then(() => incluir("script", { src: `${LEAFLET}.js`, integrity: "sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=" }))
    .catch(erro => { cargaDoLeaflet = null; throw erro; });
  return cargaDoLeaflet;
}

/** Sem chave de acesso; o tema escuro vem de rotas.css. */
const camadaDoMapa = () => L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>', maxZoom: 19,
});

/** Balão do pin. Pedidos na mesma casa ficam um embaixo do outro. */
function htmlBalao(entregas) {
  return entregas.map(x =>
    `<button type="button" class="ent-balao" data-acao="detalhe" data-id="${x.pedido_id}" aria-haspopup="dialog">${htmlResumo(x)}</button>`).join("");
}

/** Pin de mapa: a ponta de baixo fica no local exato. `rotulo` "casa" desenha o ponto de partida; vazio, só uma bolinha. */
function htmlPino(rotulo, classe = "") {
  const dentro = rotulo === "casa" ? '<path class="ent-pino-casa" d="M11 19.5 20 11.5l9 8M13.5 18v9h13v-9M18 27v-5h4v5"/>'
    : rotulo ? "" : '<circle cx="20" cy="19" r="5" fill="currentColor"/>';
  return `<span class="ent-pino ${classe}"><svg viewBox="0 0 40 50" aria-hidden="true"><path class="ent-pino-forma" d="M20 49C20 49 37 31 37 19A17 17 0 1 0 3 19C3 31 20 49 20 49Z"/>${dentro}</svg>${rotulo && rotulo !== "casa" ? `<b${rotulo.length > 3 ? ' class="longo"' : ""}>${escapeHtml(rotulo)}</b>` : ""}</span>`;
}
const iconePino = (rotulo, classe) => L.divIcon({ html: htmlPino(rotulo, classe), className: "", iconSize: [40, 50], iconAnchor: [20, 49], popupAnchor: [0, -44] });
const marcaDaOrigem = origem => L.marker([origem.lat, origem.lon], { icon: iconePino("casa", "origem"), title: "Ponto de partida" });

function criarMapa(caixa) {
  let mapa, marcas, desenhado, enquadrado;
  return {
    desenhar({ dia, turno, origem, entregas }) {
      const pontos = pontosDoMapa(entregas), chave = JSON.stringify([dia, turno, origem, pontos]);
      if (chave === desenhado) return;
      desenhado = chave;
      if (!mapa) {
        // O mapa fica no caminho da rolagem: no toque, um dedo rola a página e dois mexem no mapa; no PC, a roda só aproxima depois de um clique.
        mapa = L.map(caixa, { zoomControl: false, scrollWheelZoom: false, dragging: !matchMedia("(pointer: coarse)").matches });
        caixa.addEventListener("mousedown", () => mapa.scrollWheelZoom.enable());
        caixa.addEventListener("mouseleave", () => mapa.scrollWheelZoom.disable());
        marcas = L.layerGroup().addTo(mapa);
        camadaDoMapa().addTo(mapa);
        L.control.zoom({ position: "bottomleft" }).addTo(mapa); // em cima, cobriria o balão no celular
      }
      marcas.clearLayers();
      const marcar = (marca, html) => marca.bindPopup(html, { minWidth: 260, maxWidth: 270, maxHeight: 260 }).addTo(marcas);
      if (origem) marcar(marcaDaOrigem(origem), '<strong class="ent-partida">Ponto de partida</strong>');
      for (const p of pontos) {
        const ovos = ovosPorEntregar(p.entregas), rotulo = p.entregue ? "✓" : String(ovos);
        const nomes = p.entregas.map(x => x.cliente ?? "Cliente não informado").join(", ");
        const marca = L.marker([p.lat, p.lon], { icon: iconePino(rotulo, p.entregue ? "entregue" : classeDoTurno(p.turno)), title: `${nomes}: ${p.entregue ? "entregue" : plural(ovos, "ovo", "ovos")}` });
        marcar(marca, htmlBalao(p.entregas));
      }
      const todos = [...pontos, ...(origem ? [origem] : [])].map(p => [p.lat, p.lon]);
      // Entrega concluída não mexe no zoom que ela escolheu; dia, turno ou local novo, sim.
      const area = JSON.stringify([dia, turno, todos]);
      if (enquadrado !== area && todos.length) { mapa.fitBounds(todos, { paddingTopLeft: [32, 60], paddingBottomRight: [32, 24], maxZoom: 16 }); enquadrado = area; }
      else if (!enquadrado) { mapa.setView(CENTRO_PADRAO, 14); enquadrado = area; }
    },
    ajustar() { mapa?.invalidateSize(); },
  };
}

// ── 5. PÁGINA ────────────────────────────────────────────────────────────────

function iniciar() {
  const el = id => document.getElementById(id);
  const caixa = el("ent-mapa"), mapa = criarMapa(caixa);
  const pedido = new URLSearchParams(location.search).get("dia");
  const ent = criarEntregas({
    aoMudar: desenhar, confirmar: perguntar,
    dia: pedido === "sem" ? null : /^\d{4}-\d{2}-\d{2}$/.test(pedido ?? "") ? pedido : undefined,
  });
  const e = ent.estado, anterior = {};

  function trocar(id, html) {
    if (anterior[id] === html) return; // redesenhar sem precisar pode engolir um toque
    anterior[id] = html;
    const alvo = el(id), foco = alvo.contains(document.activeElement) ? document.activeElement.id : null;
    alvo.innerHTML = html;
    if (foco) el(foco)?.focus({ preventScroll: true });
  }

  function desenhar() {
    trocar("ent-cabecalho", htmlCabecalho(e));
    trocar("ent-topo", htmlTopo(e));
    trocar("ent-lista", htmlLista(e));
    trocar("ent-barra", htmlBarra(e));
    if (e.rota) history.replaceState(history.state, "", `?dia=${e.rota.dia ?? "sem"}`);
    const entregas = e.rota ? entregasVisiveis(e) : [];
    caixa.hidden = !e.rota || Boolean(e.mapa.erro); // aparece antes de carregar, para a lista não pular depois
    if (!caixa.hidden && window.L) { mapa.ajustar(); mapa.desenhar({ ...e.rota, turno: e.turno, entregas }); }
  }

  async function abrirMapa() {
    e.mapa.erro = null;
    desenhar();
    try { await carregarLeaflet(); }
    catch { e.mapa.erro = "O mapa não carregou. A lista funciona sem ele."; }
    desenhar();
  }

  function marcarLocal(id) {
    const x = e.rota.entregas.find(y => y.pedido_id === id);
    if (!x) return;
    // O mapa começa perto: no próprio pin, no de outra entrega da mesma cidade ou no ponto de partida.
    const vizinha = e.rota.entregas.find(y => temPonto(y) && y.cidade === x.cidade), perto = temPonto(x) ? x : vizinha ?? e.rota.origem;
    escolherLocal({
      cliente: x.cliente ?? "Cliente não informado", endereco: [x.endereco_entrega ?? "Endereço a combinar", x.cidade].filter(Boolean).join(", "),
      link: linkMapa({ ...x, lat: null, lon: null }) ?? "https://www.google.com/maps", ponto: temPonto(x) ? { lat: x.lat, lon: x.lon } : null,
      rua: x.endereco_entrega, cidade: x.cidade,
    }, { centro: perto ? [perto.lat, perto.lon] : CENTRO_PADRAO, origem: e.rota.origem, abrirLink: ent.abrirLink, salvar: ponto => ent.marcarLocal(id, ponto) });
  }

  function detalhar(id) {
    const x = e.rota.entregas.find(y => y.pedido_id === id);
    if (x) abrirDetalhe(x, () => ent.lerDetalhe(id));
  }
  const fecharDetalhe = () => el("detalhe")?.close();

  const acoes = {
    detalhe: d => detalhar(Number(d.id)),
    local: d => { fecharDetalhe(); marcarLocal(Number(d.id)); }, turno: d => ent.escolherTurno(d.turno || null),
    atualizar: () => { if (!e.carregando) ent.carregar(); },
    entrar: () => location.reload(), // o Access mostra o login e volta para cá
    mapa: abrirMapa, desfazer: ent.desfazer, fechar: ent.fecharDesfazer,
    entregar: d => { fecharDetalhe(); ent.entregar(Number(d.id)); },
    desfazerEntrega: d => { fecharDetalhe(); ent.desfazerEntrega(Number(d.id)); },
  };
  document.addEventListener("click", ev => {
    const b = ev.target.closest("[data-acao]");
    if (b && b.getAttribute("aria-disabled") !== "true") acoes[b.dataset.acao](b.dataset);
  });
  document.addEventListener("escolher-dia", ev => ent.carregar(ev.detail === "sem" ? null : ev.detail));
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && !e.trocando) ent.carregar(); });
  window.addEventListener("pageshow", ev => { if (ev.persisted) ent.carregar(); });
  window.addEventListener("online", () => { ent.carregar(); if (e.mapa.erro) abrirMapa(); });
  ent.carregar();
  abrirMapa();
}

if (typeof document !== "undefined") iniciar();
