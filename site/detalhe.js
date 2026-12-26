// Detalhes do pedido em uma janela por cima do mapa, só para ler. Carregar antes de rotas.js, que tem os links.

const NOME_DO_STATUS = { a_fazer: "A fazer", feito: "Feito", entregue: "Entregue" };

/** `x`: a entrega da lista, de onde vem a posição no mapa. `pedido` e `catalogo`: como vieram da API. */
function htmlDetalhe(x, pedido, catalogo) {
  const telefone = pedido.cliente?.telefone, whats = linkWhatsApp(telefone);
  // A posição só vale se o endereço ainda for o mesmo da lista.
  const mesmoLugar = pedido.endereco_entrega === x.endereco_entrega && pedido.cidade === x.cidade;
  const mapa = linkMapa({ ...pedido, lat: mesmoLugar ? x.lat : null, lon: mesmoLugar ? x.lon : null });
  const ovos = pedido.itens.map(i => {
    const { principal, detalhes } = ovoPorExtenso(i, catalogo);
    return `<div class="det-ovo"><div><strong>${escapeHtml(principal)}</strong><span class="det-selo${i.status === "a_fazer" ? "" : " pronto"}">${escapeHtml(NOME_DO_STATUS[i.status] ?? i.status)}</span></div>
      <p class="ent-menor">${escapeHtml(detalhes)}${i.infantil ? " · infantil" : ""}</p>${i.observacao ? `<p>${escapeHtml(i.observacao)}</p>` : ""}</div>`;
  }).join("");
  const conta = (nome, valor, classe = "") => `<p class="det-conta ${classe}"><span>${nome}</span><span>${reais(valor)}</span></p>`;
  return `<section><h3>${plural(pedido.itens.length, "ovo", "ovos")}</h3>${ovos}</section>
    <section><h3>Entrega</h3><p><strong>${escapeHtml([pedido.endereco_entrega ?? "Endereço a combinar", pedido.cidade].filter(Boolean).join(", "))}</strong></p>
      <p>${escapeHtml(nomeDoDia(pedido.dia_entrega))} · ${escapeHtml(pedido.turno ?? "Turno a combinar")}</p>
      ${telefone ? `<a class="ent-telefone" href="tel:${escapeHtml(telefone)}">${escapeHtml(mostrarTelefone(telefone))}</a>` : '<p class="ent-menor">Sem telefone</p>'}
      ${pedido.observacao ? `<p>${escapeHtml(pedido.observacao)}</p>` : ""}</section>
    <section><h3>Pagamento</h3>${conta("Total", pedido.total_centavos)}${conta("Pago", pedido.pago_centavos)}
      ${pedido.faltante_centavos > 0 ? conta("Falta receber", pedido.faltante_centavos, "ent-falta") : '<p class="ent-ok">Tudo pago</p>'}</section>
    <div class="det-acoes">
      ${mapa ? `<a class="botao principal det-ir" href="${escapeHtml(mapa)}" target="_blank" rel="noopener noreferrer">Ir até lá</a>` : ""}
      ${whats ? `<a class="botao" href="${escapeHtml(whats)}" target="_blank" rel="noopener noreferrer">WhatsApp</a>` : ""}
      <a class="botao${whats ? "" : " det-ir"}" href="/cadastro?pedido=${pedido.id}">Abrir pedido</a></div>`;
}

/** Abre na hora, com o nome, e completa quando `ler()` responder { pedido, catalogo }. */
function abrirDetalhe(x, ler) {
  document.getElementById("detalhe")?.close();
  const caixa = Object.assign(document.createElement("dialog"), { id: "detalhe", className: "pergunta detalhe" });
  caixa.setAttribute("aria-labelledby", "detalhe-titulo");
  caixa.innerHTML = `<div class="det-topo"><h2 id="detalhe-titulo">${escapeHtml(x.cliente ?? "Cliente não informado")}</h2>${etiquetaPedido(x.numero)}
      <button type="button" class="icone" data-detalhe="fechar" aria-label="Fechar">${icone("fechar")}</button></div><div class="det-corpo"></div>`;
  const corpo = caixa.querySelector(".det-corpo");

  async function carregar() {
    corpo.innerHTML = '<p class="ent-vazio" role="status">Carregando…</p>';
    try {
      const { pedido, catalogo } = await ler();
      corpo.innerHTML = htmlDetalhe(x, pedido, catalogo);
    } catch (erro) {
      if (!(erro instanceof ErroDaApi)) console.error(erro);
      const mensagem = erro instanceof ErroDaApi ? erro.message : "Algo deu errado. Tente de novo.";
      corpo.innerHTML = `<p class="ent-vazio" role="alert">${escapeHtml(mensagem)}</p><button type="button" class="largo" data-detalhe="tentar">Tentar de novo</button>`;
    }
  }

  const fechar = () => caixa.close();
  caixa.addEventListener("click", ev => {
    const acao = ev.target.closest("[data-detalhe]")?.dataset.detalhe;
    if (acao === "tentar") carregar();
    else if (acao === "fechar" || ev.target === caixa) fechar();
  });
  caixa.addEventListener("close", () => {
    window.removeEventListener("popstate", fechar);
    caixa.remove();
  });
  window.addEventListener("popstate", fechar);
  document.body.append(caixa);
  caixa.showModal();
  carregar();
}
