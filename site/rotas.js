// Entregas do dia. Carregar depois de comum.js. Contrato em docs/api.md.
//
//   1. Funções puras: links, grupos e pontos do mapa
//   2. criarEntregas(): estado e gravação, sem DOM (testável com fetch simulado)
//   3. html*(): estado → HTML; todo dado passa por escapeHtml()
//   4. Mapa: só carrega com um toque, porque pedir a região do mapa já revela onde ficam os clientes
//   5. iniciar(): liga o estado à página

const LIMITE_MS = 20000;
const CIDADE_NO_MAPA = { "dores": "Dores do Indaiá" }; // nome curto usado nos pedidos → nome que o mapa conhece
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

/** Entregas por turno, na ordem da API, com o número de cada parada. */
function agruparPorTurno(entregas) {
  const turnos = new Map();
  entregas.forEach((x, i) => {
    if (!turnos.has(x.turno)) turnos.set(x.turno, []);
    turnos.get(x.turno).push({ ...x, numero: i + 1 });
  });
  return [...turnos].map(([turno, lista]) => ({ nome: turno ?? "Turno a combinar", entregas: lista }));
}

/** Um ponto por lugar: pedidos do mesmo endereço dividem o marcador. */
function pontosDoMapa(entregas) {
  const pontos = new Map();
  entregas.forEach((x, i) => {
    if (!temPonto(x)) return;
    const chave = `${x.lat},${x.lon}`;
    if (!pontos.has(chave)) pontos.set(chave, { lat: x.lat, lon: x.lon, numeros: [], textos: [] });
    pontos.get(chave).numeros.push(i + 1);
    pontos.get(chave).textos.push(`${i + 1}. ${x.cliente ?? "Cliente não informado"}`);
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
  return linhas.length ? `${p.cliente?.nome ?? `Pedido ${p.id}`}\n${linhas.join("\n")}\n\nMarcar como entregue mesmo assim?` : null;
}

// ── 2. ESTADO ────────────────────────────────────────────────────────────────

function criarEntregas({ aoMudar = () => {}, confirmar = () => true, dia, limiteMs = LIMITE_MS } = {}) {
  const e = {
    rota: null, carregando: false, trocando: false, atualizado: null, erro: null, aviso: null,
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
      if (aviso && !confirmar(aviso)) return;
      const feitas = [];
      try { await gravar(mudancas, feitas); }
      finally {
        if (feitas.length) {
          const parcial = feitas.length < mudancas.length ? ` (${feitas.length} de ${plural(mudancas.length, "ovo", "ovos")})` : "";
          e.desfazer = { texto: `${pedido.cliente?.nome ?? `Pedido ${id}`}: entregue${parcial}`, pedido_id: id, itens: feitas };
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

  return {
    estado: e, carregar, entregar, desfazer,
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
    <div class="ent-cliente"><span class="ent-numero">${x.numero}</span>
      <a href="/cadastro?pedido=${x.pedido_id}">${escapeHtml(x.cliente ?? "Cliente não informado")}</a></div>
    <p class="ent-endereco">${escapeHtml(x.endereco_entrega ?? "Endereço a combinar")}</p>
    <p>${escapeHtml(x.cidade ?? "Cidade não informada")}</p>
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

function htmlTopo(e) {
  let html = `${menu("rotas")}
    <div class="ent-linha"><h1>Entregas</h1>
      <button type="button" id="btn-tema" data-acao="tema" class="icone" aria-label="Trocar tema claro ou escuro">◐</button>
      <button type="button" id="btn-atualizar" data-acao="atualizar"${e.carregando ? ' aria-disabled="true"' : ""}>Atualizar</button>
    </div>${e.erro ? htmlErro(e.erro) : ""}`;
  if (!e.rota) return html + (e.carregando ? '<p class="ent-vazio" role="status">Carregando…</p>' : "");

  const { dia, entregas } = e.rota;
  const dias = e.rota.dias.some(d => d.dia === dia) ? e.rota.dias : [...e.rota.dias, { dia, entregas: 0 }];
  const faltam = entregas.filter(x => !entregue(x)).length;
  const receber = entregas.reduce((s, x) => s + Math.max(0, x.faltante_centavos), 0);
  html += `<select id="dia" aria-label="Dia">${dias.map(d =>
      `<option value="${escapeHtml(d.dia ?? "sem")}"${d.dia === dia ? " selected" : ""}>${escapeHtml(nomeDoDia(d.dia))} (${plural(d.entregas, "entrega", "entregas")})</option>`).join("")}</select>
    <p><strong>${faltam ? `${plural(faltam, "entrega", "entregas")} por fazer` : "Nenhuma entrega por fazer"}</strong> · a receber ${reais(receber)}</p>
    <p class="ent-menor">${e.carregando ? "Atualizando…" : `${e.erro ? "Mostrando os dados de" : "Atualizado às"} ${e.atualizado.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`}</p>`;
  if (entregas.some(temPonto)) {
    const semPonto = entregas.filter(x => !temPonto(x)).length;
    html += `<button type="button" id="btn-mapa" class="ent-largo" data-acao="mapa" aria-expanded="${e.mapa.aberto}">${e.mapa.aberto ? "Fechar mapa" : "Ver todas no mapa"}</button>
      ${e.mapa.aberto && semPonto ? `<p class="ent-menor">${plural(semPonto, "entrega está", "entregas estão")} só na lista, sem posição no mapa.</p>` : ""}`;
  }
  if (e.mapa.erro) html += `<p class="ent-menor" role="status">${escapeHtml(e.mapa.erro)}</p>`;
  return html;
}

function htmlLista(e) {
  if (!e.rota) return "";
  if (e.trocando) return '<p class="ent-vazio" role="status">Carregando…</p>';
  if (!e.rota.entregas.length) return '<p class="ent-vazio">Nenhuma entrega neste dia.</p>';
  return agruparPorTurno(e.rota.entregas).map(t => `<section><h2>${escapeHtml(t.nome)} <span class="ent-menor">${plural(t.entregas.length, "entrega", "entregas")}</span></h2>
    <ul>${t.entregas.map(x => htmlEntrega(e, x)).join("")}</ul></section>`).join("");
}

function htmlBarra(e) {
  if (!e.aviso && !e.desfazer) return "";
  return `<div class="ent-barra">${e.aviso ? htmlErro(e.aviso) : ""}${e.desfazer ? `<div class="ent-linha">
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

function criarMapa(caixa) {
  let mapa, marcas, desenhado, enquadrado;
  const pino = texto => L.divIcon({ html: `<span class="ent-pino">${escapeHtml(texto)}</span>`, className: "", iconSize: [36, 36], iconAnchor: [18, 18] });
  return {
    desenhar({ dia, origem, entregas }) {
      const pontos = pontosDoMapa(entregas), chave = JSON.stringify([dia, origem, pontos]);
      if (chave === desenhado) return;
      desenhado = chave;
      if (!mapa) {
        mapa = L.map(caixa);
        marcas = L.layerGroup().addTo(mapa);
        // Sem chave de acesso; o tema escuro vem de rotas.css.
        L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>', maxZoom: 19,
        }).addTo(mapa);
      }
      marcas.clearLayers();
      const marcar = (p, rotulo, textos) => {
        const balao = document.createElement("div"); // textContent: o Leaflet trataria um texto como HTML
        for (const t of textos) balao.append(Object.assign(document.createElement("p"), { textContent: t }));
        L.marker([p.lat, p.lon], { icon: pino(rotulo), title: textos.join(", ") }).bindPopup(balao).addTo(marcas);
      };
      for (const p of pontos) marcar(p, p.numeros.length > 2 ? `${p.numeros[0]}+` : p.numeros.join("·"), p.textos);
      if (origem) marcar(origem, "⌂", ["Ponto de partida"]);
      const todos = [...pontos, ...(origem ? [origem] : [])].map(p => [p.lat, p.lon]);
      if (enquadrado !== dia && todos.length) { mapa.fitBounds(todos, { padding: [32, 32], maxZoom: 16 }); enquadrado = dia; }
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
    aoMudar: desenhar, confirmar: m => window.confirm(m),
    dia: pedido === "sem" ? null : /^\d{4}-\d{2}-\d{2}$/.test(pedido ?? "") ? pedido : undefined,
  });
  const e = ent.estado, anterior = {};

  function trocar(id, html) {
    if (anterior[id] === html) return; // redesenhar sem precisar pode engolir um toque
    anterior[id] = html;
    const alvo = el(id), foco = alvo.contains(document.activeElement) ? document.activeElement.id : null;
    const rolagem = alvo.querySelector(".menu")?.scrollLeft;
    alvo.innerHTML = html;
    if (rolagem !== undefined) alvo.querySelector(".menu").scrollLeft = rolagem;
    if (foco) el(foco)?.focus({ preventScroll: true });
  }

  function desenhar() {
    trocar("ent-topo", htmlTopo(e));
    trocar("ent-lista", htmlLista(e));
    trocar("ent-barra", htmlBarra(e));
    if (e.rota) history.replaceState(history.state, "", `?dia=${e.rota.dia ?? "sem"}`);
    const mostrar = Boolean(e.mapa.aberto && window.L && e.rota?.entregas.some(temPonto));
    caixa.hidden = !mostrar;
    if (mostrar) { mapa.ajustar(); mapa.desenhar(e.rota); }
  }

  async function alternarMapa() {
    e.mapa = { aberto: !e.mapa.aberto, erro: null };
    desenhar();
    if (!e.mapa.aberto) return;
    try { await carregarLeaflet(); }
    catch { e.mapa = { aberto: false, erro: "O mapa não carregou. A lista funciona sem ele." }; }
    desenhar();
  }

  const acoes = {
    atualizar: () => { if (!e.carregando) ent.carregar(); },
    entrar: () => location.reload(), // o Access mostra o login e volta para cá
    tema() {
      const novo = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", novo);
      localStorage.setItem("theme", novo);
    },
    mapa: alternarMapa, desfazer: ent.desfazer, fechar: ent.fecharDesfazer,
    entregar: d => ent.entregar(Number(d.id)),
  };
  document.addEventListener("click", ev => {
    const b = ev.target.closest("[data-acao]");
    if (b && b.getAttribute("aria-disabled") !== "true") acoes[b.dataset.acao](b.dataset);
  });
  document.addEventListener("change", async ev => {
    if (ev.target.id !== "dia") return;
    await ent.carregar(ev.target.value === "sem" ? null : ev.target.value);
    if (e.rota) el("dia").value = e.rota.dia ?? "sem"; // se a troca falhou, volta para o dia mostrado
  });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && !e.trocando) ent.carregar(); });
  window.addEventListener("pageshow", ev => { if (ev.persisted) ent.carregar(); });
  window.addEventListener("online", () => ent.carregar());
  ent.carregar();
}

if (typeof document !== "undefined") iniciar();
