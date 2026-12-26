// "Marcar local": a posição de uma entrega, colada do Google Maps ou tocada no mapa. Carregar antes de rotas.js.
//
//   1. lerLocal(): texto colado → posição
//   2. escolherLocal(): a janela

// ── 1. TEXTO COLADO ──────────────────────────────────────────────────────────

const LINK_CURTO = /^https:\/\/(maps\.app\.goo\.gl|goo\.gl)\//i;
const PAR = "(-?\\d{1,3}\\.\\d+)\\s*,\\s*(-?\\d{1,3}\\.\\d+)";

/** 15°47'59.3"S 47°51'52.2"W → graus com sinal, ou null. */
function lerGraus(texto) {
  const m = [...texto.matchAll(/(\d{1,3})°\s*(\d{1,2})['’′]\s*(\d{1,2}(?:[.,]\d+)?)["”″]\s*([NSLEOW])/gi)];
  if (m.length !== 2) return null;
  return m.map(([, g, min, s, lado]) => (Number(g) + min / 60 + s.replace(",", ".") / 3600) * (/[SOW]/i.test(lado) ? -1 : 1));
}

/**
 * { lat, lon }, { link } (curto: a API precisa abrir) ou { erro }. Aceita as coordenadas, o link do Google Maps
 * e a localização do WhatsApp, mesmo no meio de outro texto. `aberto`: o texto já é o resultado de um link curto.
 */
function lerLocal(texto, aberto = false) {
  const colado = String(texto ?? "").trim();
  if (!colado) return { erro: "" };
  const link = /https?:\/\/\S+/i.exec(colado)?.[0];
  if (link && LINK_CURTO.test(link) && !aberto) return { link };
  let t = link ?? colado;
  try { t = decodeURIComponent(t); } catch { /* % solto: usa como veio */ }
  t = t.replace(/\+/g, " ");
  // O "@" (e o "ll") de um mapa é só o centro da tela, longe da casa: recusa. No Street View (",3a") é onde a pessoa está.
  const achado = link
    ? [...t.matchAll(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/g)].at(-1) ??
      new RegExp(`[?&](?:q|query|destination|daddr)=(?:loc:)?\\s*${PAR}`).exec(t) ??
      new RegExp(`/(?:search|place)/\\s*${PAR}`).exec(t) ?? new RegExp(`/@${PAR},3a`).exec(t)
    : /^\(?\s*(-?\d{1,3}\.\d+)\s*[,;\s]\s*(-?\d{1,3}\.\d+)\s*\)?$/.exec(t);
  const [lat, lon] = achado ? [Number(achado[1]), Number(achado[2])] : lerGraus(t) ?? [];
  if (lat === undefined) {
    if (link && new RegExp(`(/@|[?&]ll=)${PAR}`).test(t)) {
      return { erro: "Este link só mostra a região, não a casa. No Google Maps, clique com o botão direito em cima da casa (no celular, segure o dedo), copie as coordenadas e cole aqui." };
    }
    return { erro: link ? "Este link não traz a posição. No Google Maps, segure o dedo em cima da casa até aparecer o pin e compartilhe de novo."
      : "Não achei a posição. Cole o link do Google Maps ou as coordenadas." };
  }
  // Fora do Brasil é número trocado ou sinal perdido.
  if (lat < -34 || lat > 6 || lon < -74 || lon > -34) return { erro: "Esta posição fica fora do Brasil. Confira o que foi colado." };
  return { lat, lon };
}

// ── 2. JANELA ────────────────────────────────────────────────────────────────

const AVISO_DA_LISTA = {
  achou: ["ent-ok", "✓ Encontrado"],
  perto: ["local-atencao", "Achei a rua, mas não o número"],
  sem_numero: ["local-atencao", "Escreva a rua e o número"],
  sem_rua: ["local-atencao", "Não encontrado"],
};

/** O resultado de procurarNaLista(). `usada`: a sugestão que está no mapa, ou null. */
function htmlAchados({ situacao, sugestoes }, usada = null) {
  const [classe, texto] = AVISO_DA_LISTA[situacao];
  return `<p class="${classe}">${texto}</p>${sugestoes.map((s, i) =>
    `<button type="button" class="local-achado" data-local="sugestao" data-i="${i}" aria-pressed="${i === usada}">${icone("local")}<span>${escapeHtml(`${s.nome}, ${s.numero}`)}${
      s.numero === s.pedido ? "" : "<small>número mais próximo</small>"}</span><b>${i === usada ? "No mapa" : "Ver no mapa"}</b></button>`).join("")}${
    situacao === "sem_rua" ? '<p class="local-dica">Confira o nome da rua acima, use a aba Google Maps ou toque no mapa.</p>' : ""}`;
}

/** `alvo`: { cliente, endereco, link (Google Maps), ponto (ou null), rua, cidade }. A lista do IBGE só tem Dores: em outra cidade, sem abas. */
function htmlLocal({ cliente, endereco, link, ponto, rua, cidade }) {
  const naLista = cidade === "Dores";
  return `<div><h2 id="local-titulo">Onde fica?</h2>
    <p class="local-alvo"><strong>${escapeHtml(cliente)}</strong><br>${escapeHtml(endereco)}</p>
    ${naLista ? `<div class="local-abas" role="group" aria-label="Procurar em"><button type="button" data-local="aba" data-aba="ibge" aria-pressed="true">IBGE</button><button type="button" data-local="aba" data-aba="google" aria-pressed="false">Google Maps</button></div>
    <section class="local-painel" data-painel="ibge">
      <label class="local-rotulo" for="local-busca">Rua e número</label>
      <input id="local-busca" autocomplete="off" spellcheck="false" value="${escapeHtml(rua ?? "")}">
      <div id="local-achados" role="status"><p class="local-dica">Procurando…</p></div>
    </section>` : ""}
    <section class="local-painel" data-painel="google"${naLista ? " hidden" : ""}>
      <a class="botao largo" href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">Abrir o Google Maps</a>
      <label class="local-rotulo" for="local-texto">Copie de lá o link ou as coordenadas e cole aqui</label>
      <input id="local-texto" autocomplete="off" autocapitalize="off" spellcheck="false" aria-describedby="local-situacao">
      <p id="local-situacao" role="status"></p>
    </section>
    <section class="local-no-mapa"><h3>Local no mapa</h3>
      <p id="local-pin" role="status"></p>
      <div id="local-mapa"></div>
      <a id="local-conferir" target="_blank" rel="noopener" hidden>Conferir este ponto no Google Maps</a>
      ${ponto ? '<button type="button" class="largo perigo local-tirar" data-local="tirar">Tirar do mapa</button>' : ""}</section>
    <div class="pergunta-botoes"><button type="button" data-local="cancelar">Cancelar</button>
      <button type="button" class="principal" data-local="salvar"${ponto ? "" : " disabled"}>Salvar local</button></div></div>`;
}

/**
 * Abre a janela. `centro`: por onde o mapa começa. `origem`: ponto de partida, ou null. `abrirLink(link)` devolve o endereço completo.
 * `salvar(ponto ou null)` devolve a mensagem de erro, ou null se gravou: só então a janela fecha.
 */
function escolherLocal(alvo, { centro, origem, abrirLink, salvar }) {
  document.getElementById("local")?.close();
  const caixa = Object.assign(document.createElement("dialog"), { id: "local", className: "pergunta local" });
  caixa.setAttribute("aria-labelledby", "local-titulo");
  caixa.innerHTML = htmlLocal(alvo);
  const el = seletor => caixa.querySelector(seletor);
  const escrever = (seletor, texto, erro) => {
    el(seletor).textContent = texto;
    el(seletor).classList.toggle("ent-falta", erro);
    el(seletor).classList.toggle("ent-ok", texto.startsWith("✓"));
  };
  const avisar = (texto, erro = false) => escrever("#local-situacao", texto, erro); // do link colado
  const SEM_PIN = "Nenhum local marcado. Procure acima ou toque no mapa, em cima da casa.", SALVO = "Local já salvo. Para mudar, arraste o pin ou procure acima.";
  /** De onde veio o pin que está no mapa. */
  const contarDoPin = (texto = ponto ? SALVO : SEM_PIN, erro = false) => escrever("#local-pin", texto, erro);
  let ponto = alvo.ponto, mapa = null, pin = null, vez = 0, gravando = false, achados = null, usada = null;

  function mostrarPonto(aproximar) {
    el('[data-local="salvar"]').disabled = !ponto || gravando;
    el("#local-conferir").hidden = !ponto;
    if (ponto) el("#local-conferir").href = `https://www.google.com/maps/search/?api=1&query=${ponto.lat},${ponto.lon}`;
    if (!mapa) return;
    if (!ponto) { pin?.remove(); pin = null; return; }
    const onde = [ponto.lat, ponto.lon];
    if (pin) pin.setLatLng(onde);
    else {
      pin = L.marker(onde, { draggable: true, autoPan: true, title: "Local da entrega", icon: iconePino("") }).addTo(mapa);
      pin.on("dragend", () => marcarNoMapa(pin.getLatLng()));
    }
    if (aproximar) mapa.setView(onde, 17, { animate: false }); // animado, o Leaflet quebra se a janela fechar no meio
  }
  function marcarNoMapa({ lat, lng }) {
    if (gravando) return;
    vez++; // um link que ainda estava abrindo não passa por cima
    ponto = { lat, lon: lng };
    limparEscolha();
    contarDoPin("Marcado à mão. Se a ponta do pin está na casa, salve.");
    mostrarPonto(false);
  }

  /** O pin mudou de origem: some o que dizia respeito à anterior. */
  function limparEscolha() {
    avisar("");
    if (usada === null) return;
    usada = null;
    mostrarAchados();
  }
  function mostrarAchados() { if (achados) el("#local-achados").innerHTML = htmlAchados(achados, usada); }

  function usarSugestao(i) {
    const s = achados.sugestoes[i];
    vez++;
    el("#local-texto").value = "";
    limparEscolha();
    ponto = { lat: s.lat, lon: s.lon };
    usada = i;
    mostrarAchados();
    el(`[data-i="${i}"]`).focus({ preventScroll: true });
    contarDoPin(s.numero !== s.pedido ? `IBGE: o pin está no ${s.numero}. Arraste até o ${s.pedido} e salve.`
      : s.duvida ? "IBGE: confira bem, o pin está longe dos números vizinhos." : "IBGE. Se a ponta do pin está na casa, salve.");
    mostrarPonto(true);
    el(".local-no-mapa").scrollIntoView({ block: "nearest" });
  }

  let buscando = 0;
  async function procurar() {
    const minha = ++buscando;
    let lista;
    try { lista = await carregarEnderecos(); }
    catch {
      if (minha === buscando) el("#local-achados").innerHTML = '<p class="local-atencao">A lista não carregou. Use a aba Google Maps ou toque no mapa.</p>';
      return;
    }
    if (minha !== buscando || !caixa.open || gravando) return;
    achados = procurarNaLista(lista, el("#local-busca").value);
    usada = null; // o pin que já está no mapa fica
    mostrarAchados();
  }

  function trocarAba(aba) {
    for (const b of caixa.querySelectorAll("[data-aba]")) b.setAttribute("aria-pressed", b.dataset.aba === aba);
    for (const p of caixa.querySelectorAll("[data-painel]")) p.hidden = p.dataset.painel !== aba;
  }

  async function lerColado() {
    const minha = ++vez;
    limparEscolha();
    let lido = lerLocal(el("#local-texto").value);
    if (lido.link) {
      ponto = null;
      mostrarPonto(false);
      contarDoPin();
      avisar("Abrindo o link…");
      try { lido = lerLocal(await abrirLink(lido.link), true); }
      catch (e) { lido = { erro: e.campos?.link ?? e.message }; }
      if (minha !== vez) return;
    }
    if (lido.erro !== undefined) {
      ponto = lido.erro ? null : alvo.ponto; // apagou o texto: volta ao que estava
      avisar(lido.erro, true);
      contarDoPin();
    } else {
      ponto = lido;
      avisar("✓ Achei a posição.");
      contarDoPin("Google Maps. Se a ponta do pin está na casa, salve.");
    }
    mostrarPonto(true);
  }

  async function gravar(valor) {
    if (gravando) return;
    gravando = true;
    vez++;
    caixa.querySelectorAll("button, input").forEach(b => { b.disabled = true; });
    contarDoPin("Gravando…");
    const erro = await salvar(valor);
    if (!erro) return caixa.close();
    gravando = false;
    caixa.querySelectorAll("button, input").forEach(b => { b.disabled = false; });
    contarDoPin(erro, true);
    mostrarPonto(false);
  }

  const acoes = { cancelar: () => caixa.close(), salvar: () => ponto && gravar(ponto), tirar: () => gravar(null), sugestao: d => usarSugestao(Number(d.i)), aba: d => trocarAba(d.aba) };
  caixa.addEventListener("click", ev => {
    const botao = ev.target.closest("[data-local]");
    if (botao) acoes[botao.dataset.local]?.(botao.dataset);
  });
  el("#local-texto").addEventListener("input", lerColado);
  el("#local-busca")?.addEventListener("input", procurar);
  const fechar = () => caixa.close();
  caixa.addEventListener("close", () => {
    vez++;
    window.removeEventListener("popstate", fechar);
    mapa?.remove();
    caixa.remove();
  });
  window.addEventListener("popstate", fechar);
  document.body.append(caixa);
  caixa.showModal();
  mostrarPonto(false);

  contarDoPin();
  if (el("#local-busca")) procurar();

  carregarLeaflet().then(() => {
    if (!caixa.open) return;
    mapa = L.map(el("#local-mapa")).setView(centro, 14);
    camadaDoMapa().addTo(mapa);
    if (origem) marcaDaOrigem(origem).addTo(mapa);
    mapa.on("click", ev => marcarNoMapa(ev.latlng));
    mostrarPonto(true);
  }).catch(() => { if (caixa.open) el("#local-mapa").replaceWith(Object.assign(document.createElement("p"), { className: "ent-menor", textContent: "O mapa não carregou, mas dá para procurar acima e salvar." })); });
}
