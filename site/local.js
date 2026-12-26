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

/** O que a lista do IBGE achou. null: não se aplica (outra cidade ou endereço sem número). */
function htmlSugestoes(sugestoes) {
  if (!sugestoes) return "";
  if (!sugestoes.length) return '<p class="ent-menor">Este endereço não está na lista do IBGE. Marque de outro jeito abaixo.</p>';
  return `<p class="ent-menor">Sugestão pela lista do IBGE. Toque para ver no mapa:</p>${sugestoes.map((s, i) =>
    `<button type="button" data-local="sugestao" data-i="${i}">${icone("local")}<span>${escapeHtml(`${s.nome}, ${s.numero}`)}${s.numero === s.pedido ? "" : ` (não achei o ${s.pedido})`}</span></button>`).join("")}`;
}

/** `alvo`: { cliente, endereco, link (Google Maps), ponto (ou null), rua e cidade (para a sugestão) }. */
function htmlLocal({ cliente, endereco, link, ponto }) {
  return `<div><h2 id="local-titulo">Onde fica?</h2>
    <p class="local-alvo"><strong>${escapeHtml(cliente)}</strong><br>${escapeHtml(endereco)}</p>
    <div class="local-sugestoes" role="status" hidden></div>
    <a class="botao largo" href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">Procurar no Google Maps</a>
    <label class="local-rotulo" for="local-texto">Cole aqui o link ou as coordenadas</label>
    <input id="local-texto" autocomplete="off" autocapitalize="off" spellcheck="false" aria-describedby="local-situacao">
    <p id="local-situacao" role="status"></p>
    <p class="ent-menor">Ou toque no mapa, em cima da casa. Dá para arrastar o pin: a ponta marca o local.</p>
    <div id="local-mapa"></div>
    <a id="local-conferir" target="_blank" rel="noopener" hidden>Conferir este ponto no Google Maps</a>
    <div class="pergunta-botoes"><button type="button" data-local="cancelar">Cancelar</button>
      <button type="button" class="principal" data-local="salvar"${ponto ? "" : " disabled"}>Salvar local</button></div>
    ${ponto ? '<button type="button" class="largo perigo local-tirar" data-local="tirar">Tirar do mapa</button>' : ""}</div>`;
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
  const avisar = (texto, erro = false) => {
    el("#local-situacao").textContent = texto;
    el("#local-situacao").classList.toggle("ent-falta", erro);
  };
  let ponto = alvo.ponto, mapa = null, pin = null, vez = 0, gravando = false, sugestoes = null;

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
    avisar("Pin no mapa. Se estiver certo, salve.");
    mostrarPonto(false);
  }

  function usarSugestao(i) {
    const s = sugestoes[i];
    vez++;
    el("#local-texto").value = "";
    ponto = { lat: s.lat, lon: s.lon };
    avisar(s.numero !== s.pedido ? `O pin está no ${s.numero}. Arraste até o ${s.pedido} e salve.`
      : s.duvida ? "Confira bem este pin: ele está longe dos números vizinhos." : "Confira o pin no mapa. Se estiver certo, salve.");
    mostrarPonto(true);
    el("#local-mapa")?.scrollIntoView({ block: "nearest" });
  }

  async function lerColado() {
    const minha = ++vez;
    let lido = lerLocal(el("#local-texto").value);
    if (lido.link) {
      ponto = null;
      mostrarPonto(false);
      avisar("Abrindo o link…");
      try { lido = lerLocal(await abrirLink(lido.link), true); }
      catch (e) { lido = { erro: e.campos?.link ?? e.message }; }
      if (minha !== vez) return;
    }
    if (lido.erro !== undefined) {
      ponto = lido.erro ? null : alvo.ponto; // apagou o texto: volta ao que estava
      avisar(lido.erro, true);
    } else {
      ponto = lido;
      avisar("Achei. Confira o pin no mapa e salve.");
    }
    mostrarPonto(true);
  }

  async function gravar(valor) {
    if (gravando) return;
    gravando = true;
    vez++;
    caixa.querySelectorAll("button, input").forEach(b => { b.disabled = true; });
    avisar("Gravando…");
    const erro = await salvar(valor);
    if (!erro) return caixa.close();
    gravando = false;
    caixa.querySelectorAll("button, input").forEach(b => { b.disabled = false; });
    avisar(erro, true);
    mostrarPonto(false);
  }

  const acoes = { cancelar: () => caixa.close(), salvar: () => ponto && gravar(ponto), tirar: () => gravar(null), sugestao: d => usarSugestao(Number(d.i)) };
  caixa.addEventListener("click", ev => {
    const botao = ev.target.closest("[data-local]");
    if (botao) acoes[botao.dataset.local]?.(botao.dataset);
  });
  el("#local-texto").addEventListener("input", lerColado);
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

  buscarSugestoes(alvo).then(achadas => {
    if (!caixa.open || gravando || !achadas) return;
    sugestoes = achadas;
    el(".local-sugestoes").innerHTML = htmlSugestoes(achadas);
    el(".local-sugestoes").hidden = false;
  }).catch(() => { /* sem a lista, os outros jeitos continuam valendo */ });

  carregarLeaflet().then(() => {
    if (!caixa.open) return;
    mapa = L.map(el("#local-mapa")).setView(centro, 14);
    camadaDoMapa().addTo(mapa);
    if (origem) marcaDaOrigem(origem).addTo(mapa);
    mapa.on("click", ev => marcarNoMapa(ev.latlng));
    mostrarPonto(true);
  }).catch(() => { if (caixa.open) el("#local-mapa").replaceWith(Object.assign(document.createElement("p"), { className: "ent-menor", textContent: "O mapa não carregou, mas dá para colar o link e salvar." })); });
}
