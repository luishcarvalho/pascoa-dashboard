// Entregas do dia. Carregar depois de comum.js, local.js e detalhe.js. Contrato em docs/api.md.
//
//   1. Funções puras: links, grupos e pontos do mapa
//   2. criarEntregas(): estado e gravação, sem DOM (testável com fetch simulado)
//   3. html*(): estado → HTML; todo dado passa por escapeHtml()
//   4. Mapa: só carrega com um toque, porque pedir a região do mapa já revela onde ficam os clientes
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

/** As do turno escolhido (null: todas). O número da parada é o do dia inteiro: não muda com o filtro. */
const entregasVisiveis = e => e.rota.entregas.map((x, i) => ({ ...x, parada: i + 1 })).filter(x => e.turno === null || chaveDoTurno(x.turno) === e.turno);

/** Entregas por turno, na ordem da API, com o número de cada parada. */
function agruparPorTurno(entregas) {
  const turnos = new Map();
  entregas.forEach((x, i) => {
    if (!turnos.has(x.turno)) turnos.set(x.turno, []);
    turnos.get(x.turno).push({ ...x, parada: x.parada ?? i + 1 });
  });
  return [...turnos].map(([turno, lista]) => ({ nome: turno ?? "Turno a combinar", entregas: lista }));
}

/** Um ponto por lugar: pedidos do mesmo endereço dividem o marcador, na cor do primeiro turno que falta entregar. */
function pontosDoMapa(entregas) {
  const pontos = new Map();
  entregas.forEach((x, i) => {
    if (!temPonto(x)) return;
    const chave = `${x.lat},${x.lon}`;
    if (!pontos.has(chave)) pontos.set(chave, { lat: x.lat, lon: x.lon, numeros: [], entregas: [], turno: x.turno, entregue: true });
    const p = pontos.get(chave), n = x.parada ?? i + 1;
    p.numeros.push(n);
    p.entregas.push(x);
    if (p.entregue && !entregue(x)) Object.assign(p, { entregue: false, turno: x.turno });
  });
  return [...pontos.values()];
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
    mapa: { aberto: false, erro: null },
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
      e.falhas.set(id, e.aviso.codigo === "sem_conexao" ? "Sem confirmação. Toque de novo." : "Não gravou tudo. Tente de novo.");
      if (e.aviso.codigo === "versao_desatualizada") {
        e.aviso.mensagem = "O status já tinha mudado, em outro aparelho ou em um toque anterior. Confira e toque de novo.";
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
    estado: e, carregar, entregar, desfazer, marcarLocal, abrirLink, lerDetalhe,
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

function htmlEntrega(e, x) {
  const gravando = e.gravando.has(x.pedido_id), falha = e.falhas.get(x.pedido_id);
  const mapa = linkMapa(x), whats = linkWhatsApp(x.telefone), pronto = x.prontos === x.ovos;
  return `<li class="ent-cartao${entregue(x) ? " entregue" : ""}" id="entrega-${x.pedido_id}">
    <div class="ent-cliente"><span class="ent-numero ${entregue(x) ? "entregue" : classeDoTurno(x.turno)}">${x.parada}</span>
      <a href="/cadastro?pedido=${x.pedido_id}">${escapeHtml(x.cliente ?? "Cliente não informado")}</a>${etiquetaPedido(x.numero)}</div>
    <p class="ent-endereco">${escapeHtml(x.endereco_entrega ?? "Endereço a combinar")}</p>
    <p>${escapeHtml(x.cidade ?? "Cidade não informada")}</p>
    <button type="button" id="local-${x.pedido_id}" class="ent-local${temPonto(x) ? "" : " falta"}" data-acao="local" data-id="${x.pedido_id}">${icone("local")}${temPonto(x) ? "Corrigir local" : "Marcar local"}</button>
    ${x.telefone ? `<a class="ent-telefone" href="tel:${escapeHtml(x.telefone)}">${escapeHtml(mostrarTelefone(x.telefone))}</a>` : '<p class="ent-menor">Sem telefone</p>'}
    ${x.observacao ? `<p class="ent-obs">${escapeHtml(x.observacao)}</p>` : ""}
    <p class="ent-situacao"><span class="${pronto ? "ent-ok" : "ent-pendente"}">${x.prontos} de ${plural(x.ovos, "ovo pronto", "ovos prontos")}</span>
      ${x.faltante_centavos > 0 ? `<strong class="ent-falta">Falta ${reais(x.faltante_centavos)}</strong>` : "<span>Pago</span>"}</p>
    ${!entregue(x) && x.entregues ? `<p class="ent-menor">${plural(x.entregues, "ovo já entregue", "ovos já entregues")}</p>` : ""}
    <div class="ent-acoes">
      ${mapa ? `<a class="botao" href="${escapeHtml(mapa)}" target="_blank" rel="noopener noreferrer">Abrir no mapa</a>` : ""}
      ${whats ? `<a class="botao" href="${escapeHtml(whats)}" target="_blank" rel="noopener noreferrer">WhatsApp</a>` : ""}
      ${entregue(x) ? '<p class="ent-feito">✓ Entregue</p>' : x.ovos
        ? `<button type="button" id="entregar-${x.pedido_id}" class="principal" data-acao="entregar" data-id="${x.pedido_id}"${gravando ? ' aria-disabled="true"' : ""}>${gravando ? "Gravando…" : "Entregue"}</button>` : ""}
    </div>
    ${falha && !gravando ? `<p class="ent-falta">${escapeHtml(falha)}</p>` : ""}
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
  const botao = (valor, nome, n, classe = "") => `<button type="button" id="turno-${escapeHtml(valor || "todos")}" data-acao="turno" data-turno="${escapeHtml(valor)}" aria-pressed="${(e.turno ?? "") === valor}">${classe ? `<i class="${classe}"></i>` : ""}${escapeHtml(nome)} <span>${n}</span></button>`;
  return `<div class="ent-turnos" role="group" aria-label="Turno">${botao("", "Todos", e.rota.entregas.length)}${turnos.map(t =>
    botao(chaveDoTurno(t.entregas[0].turno), t.entregas[0].turno ?? "A combinar", t.entregas.length, classeDoTurno(t.entregas[0].turno))).join("")}</div>`;
}

function htmlTopo(e) {
  let html = e.erro ? htmlErro(e.erro) : "";
  if (!e.rota) return html + (e.carregando ? '<p class="ent-vazio" role="status">Carregando…</p>' : "");

  const { dia } = e.rota, entregas = entregasVisiveis(e);
  const faltam = entregas.filter(x => !entregue(x)).length;
  const receber = entregas.reduce((s, x) => s + Math.max(0, x.faltante_centavos), 0);
  const semPonto = entregas.filter(x => !temPonto(x)).length;
  html += `<div class="barra-filtros ent-filtros">${htmlEscolhaDia({ dias: e.rota.dias.map(d => ({ dia: d.dia, quantidade: d.entregas })), escolhido: dia ?? "sem", unidade: ["entrega", "entregas"] })}
      ${entregas.length ? `<button type="button" id="btn-mapa" data-acao="mapa" aria-expanded="${e.mapa.aberto}">${e.mapa.aberto ? "Fechar mapa" : "Ver todas no mapa"}</button>` : ""}</div>
    ${htmlTurnos(e)}
    <p><strong>${faltam ? `${plural(faltam, "entrega", "entregas")} por fazer` : "Nenhuma entrega por fazer"}</strong> · a receber ${reais(receber)}</p>
    <p class="ent-menor">${e.carregando ? "Atualizando…" : `${e.erro ? "Mostrando os dados de" : "Atualizado às"} ${e.atualizado.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`}</p>
    ${semPonto ? `<p class="ent-sem-local">${plural(semPonto, "entrega", "entregas")} sem local no mapa.${e.mapa.aberto && semPonto === entregas.length ? " Toque em “Marcar local” em uma delas para começar." : ""}</p>` : ""}`;
  if (e.mapa.erro) html += `<p class="ent-menor" role="status">${escapeHtml(e.mapa.erro)}</p>`;
  return html;
}

function htmlLista(e) {
  if (!e.rota) return "";
  if (e.trocando) return '<p class="ent-vazio" role="status">Carregando…</p>';
  if (!e.rota.entregas.length) return '<p class="ent-vazio">Nenhuma entrega neste dia.</p>';
  return agruparPorTurno(entregasVisiveis(e)).map(t => `<section><h2>${escapeHtml(t.nome)} <span class="ent-menor">${plural(t.entregas.length, "entrega", "entregas")}</span></h2>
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

function carregarLeaflet() {
  if (window.L) return Promise.resolve();
  const incluir = (tag, atributos) => new Promise((pronto, falhou) => {
    const no = Object.assign(document.createElement(tag), atributos, { crossOrigin: "anonymous", onload: pronto });
    no.onerror = () => { no.remove(); falhou(new Error("Leaflet não carregou")); };
    document.head.append(no);
  });
  return Promise.all([
    incluir("link", { rel: "stylesheet", href: `${LEAFLET}.css`, integrity: "sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=" }),
    incluir("script", { src: `${LEAFLET}.js`, integrity: "sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=" }),
  ]);
}

/** Sem chave de acesso; o tema escuro vem de rotas.css. */
const camadaDoMapa = () => L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>', maxZoom: 19,
});

/** Balão do pin: só o que a entrega precisa; o toque abre o pedido em detalhe.js. Pedidos na mesma casa ficam um embaixo do outro. */
function htmlBalao(entregas) {
  return entregas.map(x => {
    const endereco = [x.endereco_entrega ?? "Endereço a combinar", x.cidade].filter(Boolean).join(", ");
    return `<button type="button" class="ent-balao" data-acao="detalhe" data-id="${x.pedido_id}" aria-haspopup="dialog">
      <span class="ent-balao-topo"><strong>${escapeHtml(x.cliente ?? "Cliente não informado")}</strong>${etiquetaPedido(x.numero)}</span>
      <span>${escapeHtml(endereco)}</span>
      <span class="ent-balao-ovos">${plural(x.ovos, "ovo", "ovos")} · ${escapeHtml(x.turno ?? "Turno a combinar")}${entregue(x) ? ' · <span class="ent-ok">✓ Entregue</span>' : ""}</span>
      <span class="ent-balao-pe">${x.faltante_centavos > 0 ? `<span class="ent-falta">Falta ${reais(x.faltante_centavos)}</span>` : '<span class="ent-ok">Pago</span>'}
        <span class="ent-balao-abrir">Detalhes${icone("avancar")}</span></span></button>`;
  }).join("");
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
        mapa = L.map(caixa, { zoomControl: false });
        marcas = L.layerGroup().addTo(mapa);
        camadaDoMapa().addTo(mapa);
        L.control.zoom({ position: "bottomleft" }).addTo(mapa); // em cima, cobriria o balão no celular
      }
      marcas.clearLayers();
      const marcar = (marca, html) => marca.bindPopup(html, { minWidth: 240, maxWidth: 270, maxHeight: 260 }).addTo(marcas);
      if (origem) marcar(marcaDaOrigem(origem), '<strong class="ent-partida">Ponto de partida</strong>');
      for (const p of pontos) {
        const rotulo = p.entregue ? "✓" : p.numeros.length > 2 ? `${p.numeros[0]}+` : p.numeros.join("·");
        const nomes = p.entregas.map(x => x.cliente ?? "Cliente não informado").join(", ");
        marcar(L.marker([p.lat, p.lon], { icon: iconePino(rotulo, p.entregue ? "entregue" : classeDoTurno(p.turno)), title: nomes }), htmlBalao(p.entregas));
      }
      const todos = [...pontos, ...(origem ? [origem] : [])].map(p => [p.lat, p.lon]);
      // Entrega concluída não mexe no zoom que ela escolheu; dia, turno ou local novo, sim.
      const area = JSON.stringify([dia, turno, todos]);
      if (enquadrado !== area && todos.length) { mapa.fitBounds(todos, { paddingTopLeft: [32, 60], paddingBottomRight: [32, 24], maxZoom: 16 }); enquadrado = area; }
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
    const mostrar = Boolean(e.mapa.aberto && window.L && (e.rota?.origem || entregas.some(temPonto)));
    caixa.hidden = !mostrar;
    if (mostrar) { mapa.ajustar(); mapa.desenhar({ ...e.rota, turno: e.turno, entregas }); }
  }

  async function alternarMapa() {
    e.mapa = { aberto: !e.mapa.aberto, erro: null };
    desenhar();
    if (!e.mapa.aberto) return;
    try { await carregarLeaflet(); }
    catch { e.mapa = { aberto: false, erro: "O mapa não carregou. A lista funciona sem ele." }; }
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
    }, { centro: perto ? [perto.lat, perto.lon] : CENTRO_PADRAO, origem: e.rota.origem, abrirLink: ent.abrirLink, salvar: ponto => ent.marcarLocal(id, ponto) });
  }

  function detalhar(id) {
    const x = e.rota.entregas.find(y => y.pedido_id === id);
    if (x) abrirDetalhe(x, () => ent.lerDetalhe(id));
  }

  const acoes = {
    detalhe: d => detalhar(Number(d.id)),
    local: d => marcarLocal(Number(d.id)), turno: d => ent.escolherTurno(d.turno || null),
    atualizar: () => { if (!e.carregando) ent.carregar(); },
    entrar: () => location.reload(), // o Access mostra o login e volta para cá
    mapa: alternarMapa, desfazer: ent.desfazer, fechar: ent.fecharDesfazer,
    entregar: d => ent.entregar(Number(d.id)),
  };
  document.addEventListener("click", ev => {
    const b = ev.target.closest("[data-acao]");
    if (b && b.getAttribute("aria-disabled") !== "true") acoes[b.dataset.acao](b.dataset);
  });
  document.addEventListener("escolher-dia", ev => ent.carregar(ev.detail === "sem" ? null : ev.detail));
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && !e.trocando) ent.carregar(); });
  window.addEventListener("pageshow", ev => { if (ev.persisted) ent.carregar(); });
  window.addEventListener("online", () => ent.carregar());
  ent.carregar();
}

if (typeof document !== "undefined") iniciar();
