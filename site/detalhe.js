// Detalhes do pedido em uma janela, aberta pelo cartão ou pelo pin. Os botões com data-acao são tratados em rotas.js, carregado depois.

const NOME_DO_STATUS = { a_fazer: "A fazer", feito: "Feito", entregue: "Entregue" };

/** `x`: a entrega da lista, de onde vem a posição no mapa. `pedido` e `catalogo`: como vieram da API. */
function htmlDetalhe(x, pedido, catalogo) {
  const telefone = pedido.cliente?.telefone, whats = linkWhatsApp(telefone);
  // A posição só vale se o endereço ainda for o mesmo da lista.
  const mesmoLugar = pedido.endereco_entrega === x.endereco_entrega && pedido.cidade === x.cidade;
  const entregou = pedido.itens.every(i => i.status === "entregue"), marcado = mesmoLugar && temPonto(x);
  const mapa = linkMapa({ ...pedido, lat: mesmoLugar ? x.lat : null, lon: mesmoLugar ? x.lon : null });
  const ovos = pedido.itens.map(i => {
    const { principal, detalhes } = ovoPorExtenso(i, catalogo);
    return `<div class="det-ovo"><div><strong>${escapeHtml(principal)}</strong><span class="det-selo${i.status === "a_fazer" ? "" : " pronto"}">${escapeHtml(NOME_DO_STATUS[i.status] ?? i.status)}</span></div>
      <p class="ent-menor">${escapeHtml(detalhes)}${i.infantil ? " · infantil" : ""}</p>${i.observacao ? `<p class="det-obs">Obs.: ${escapeHtml(i.observacao)}</p>` : ""}</div>`;
  }).join("");
  const conta = (nome, valor, classe = "") => `<p class="det-conta ${classe}"><span>${nome}</span><span>${reais(valor)}</span></p>`;
  // Uma linha por tipo de pagamento: sinal no Pix e resto em dinheiro aparecem separados.
  const porMetodo = new Map();
  for (const p of pedido.pagamentos) porMetodo.set(p.metodo, (porMetodo.get(p.metodo) ?? 0) + p.valor_centavos);
  const pagos = [...porMetodo].map(([metodo, valor]) => conta(`Pago · ${escapeHtml(metodo ?? "tipo não informado")}`, valor)).join("");
  return `<section><h3>${plural(pedido.itens.length, "ovo", "ovos")}</h3>${ovos}</section>
    <section><h3>Entrega</h3><p><strong>${escapeHtml([pedido.endereco_entrega ?? "Endereço a combinar", pedido.cidade].filter(Boolean).join(", "))}</strong></p>
      <p>${escapeHtml(nomeDoDia(pedido.dia_entrega))} · ${escapeHtml(pedido.turno ?? "Turno a combinar")}</p>
      ${telefone ? `<a class="ent-telefone" href="tel:${escapeHtml(telefone)}">${escapeHtml(mostrarTelefone(telefone))}</a>` : '<p class="ent-menor">Sem telefone</p>'}</section>
    <section><h3>Observações</h3>${pedido.observacao ? `<p class="det-obs">${escapeHtml(pedido.observacao)}</p>` : '<p class="ent-menor">Nenhuma</p>'}</section>
    <section><h3>Pagamento</h3>${conta("Total", pedido.total_centavos)}${pagos || conta("Pago", 0)}
      ${pedido.faltante_centavos > 0 ? conta("Falta receber", pedido.faltante_centavos, "ent-falta") : '<p class="ent-ok">Tudo pago</p>'}</section>
    <div class="det-acoes">
      ${mapa ? `<a class="botao" href="${escapeHtml(mapa)}" target="_blank" rel="noopener noreferrer">Ir até lá</a>` : ""}
      ${marcado ? `<button type="button" data-acao="verNoMapa" data-id="${pedido.id}">Ver no mapa</button>` : ""}
      ${whats ? `<a class="botao" href="${escapeHtml(whats)}" target="_blank" rel="noopener noreferrer">WhatsApp</a>` : ""}
      <button type="button" data-acao="local" data-id="${pedido.id}">${marcado ? "Corrigir local" : "Marcar local"}</button>
      <a class="botao" href="/cadastro?pedido=${pedido.id}">Abrir pedido</a>
      ${!pedido.itens.length ? "" : entregou ? '<p class="ent-ok det-entregue">✓ Entregue</p>'
        : `<button type="button" class="principal det-entregue" data-acao="entregar" data-id="${pedido.id}">Entregue</button>`}</div>`;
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
