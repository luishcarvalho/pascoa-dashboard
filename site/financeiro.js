// Tela do financeiro. Carregar depois de comum.js. Contrato em docs/api.md.
//
//   1. Funções puras: dados → HTML; todo dado passa por escapeHtml()
//   2. iniciar(): temporada, carga e erros

const PRIMEIRA_TEMPORADA = 2024; // a mais antiga do histórico importado
const LIMITE_MS = 20000;

// ── 1. FUNÇÕES PURAS ─────────────────────────────────────────────────────────

const plural = (n, um, varios) => `${n.toLocaleString("pt-BR")} ${n === 1 ? um : varios}`;
const porcento = n => `${(n * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;

function htmlTemporadas(recente, escolhida) {
  let opcoes = "";
  for (let ano = recente; ano >= PRIMEIRA_TEMPORADA; ano--) {
    opcoes += `<option value="${ano}"${ano === escolhida ? " selected" : ""}>${ano}</option>`;
  }
  return opcoes;
}

const LINHAS_A_VISTA = 6;
const nomeDoDia = d => (d ? dataBr(d) : "Sem dia combinado");

/** As maiores à vista e o resto recolhido, para a lista não tomar a tela. */
function htmlComResto(linhas, montar) {
  if (linhas.length <= LINHAS_A_VISTA + 1) return montar(linhas);
  const resto = linhas.slice(LINHAS_A_VISTA);
  return `${montar(linhas.slice(0, LINHAS_A_VISTA))}<details class="con-mais"><summary>Ver mais ${resto.length}</summary>${montar(resto)}</details>`;
}

/** Barras de uma cor só: [{ nome, valor, detalhe }], valor em centavos. */
function htmlSimples(titulo, linhas, vazio) {
  if (!linhas.length) return `<p class="con-dica">${vazio}</p>`;
  return htmlTabelaBarras(titulo, ["Valor"], linhas.map(l => ({
    nome: `${escapeHtml(l.nome ?? "Não informado")}${l.detalhe ? ` <small>${escapeHtml(l.detalhe)}</small>` : ""}`,
    partes: [{ nome: l.nome ?? "Não informado", valor: l.valor, cor: "neutra" }], celulas: [escapeHtml(reais(l.valor))],
  })), reais);
}

function htmlDevedores(devedores) {
  if (!devedores.length) return `<p class="con-dica">Ninguém deve nada.</p>`;
  return htmlComResto(devedores, linhas => `<ul class="con-lista fin-devedores">${linhas.map(d => `<li>
    <div><span>${escapeHtml(d.cliente ?? "Cliente não informado")}</span>
      <small>${etiquetaPedido(d.numero)} ${d.dia_entrega ? `<span class="fin-largo">Entrega </span>${nomeDoDia(d.dia_entrega)}` : nomeDoDia(null)}</small></div>
    <strong>${escapeHtml(reais(d.faltante_centavos))}</strong>
    <a class="botao icone" href="/cadastro?pedido=${Number(d.pedido_id)}" aria-label="${escapeHtml(`Abrir pedido de ${d.cliente ?? "cliente não informado"}`)}">${icone("avancar")}</a></li>`).join("")}</ul>`);
}

function htmlPorDia(dias) {
  if (!dias.length) return `<p class="con-dica">Nenhum pedido.</p>`;
  return htmlTabelaBarras("Dia", [`${quadradinho("concluido")}Recebido`, `${quadradinho("falta")}Falta`], dias.map(d => ({
    nome: `${escapeHtml(nomeDoDia(d.dia))} <small>${plural(d.ovos, "ovo", "ovos")}</small>`,
    partes: [{ nome: "Recebido", valor: d.recebido_centavos, cor: "concluido" }, { nome: "Falta", valor: d.faltante_centavos, cor: "falta" }],
    celulas: [d.recebido_centavos, d.faltante_centavos].map(v => (v ? escapeHtml(reais(v)) : '<span class="nada">–</span>')),
  })), reais);
}

/** A conta em duas colunas: o que já aconteceu e como fica quando todos pagarem. */
function htmlConta(f) {
  const celula = v => `<td${v < 0 ? ' class="negativo"' : ""}>${escapeHtml(reais(v))}</td>`;
  const nada = '<td><span class="nada">—</span></td>';
  const margem = f.receita_centavos > 0 ? porcento(f.lucro_previsto_centavos / f.receita_centavos) : "";
  return `<table class="tabela fin-conta"><thead><tr><th></th><th scope="col">Hoje</th><th scope="col">Quando todos pagarem</th></tr></thead><tbody>
      <tr><th scope="row">Entrou</th>${celula(f.recebido_centavos)}${celula(f.receita_centavos)}</tr>
      <tr><th scope="row">Gastos</th>${celula(-f.gastos_centavos)}${nada}</tr>
      <tr class="fin-sobra"><th scope="row">Sobra</th>${celula(f.caixa_centavos)}${celula(f.lucro_previsto_centavos)}</tr>
      ${margem ? `<tr class="fin-margem"><th scope="row">Margem<span class="fin-largo"> de lucro</span></th>${nada}<td${f.lucro_previsto_centavos < 0 ? ' class="negativo"' : ""}>${margem}</td></tr>` : ""}</tbody></table>
    <p class="con-dica">Sobra é o que entrou menos os gastos. ${margem ? "A margem é a parte das vendas que vira lucro." : ""}</p>`;
}

function htmlFinanceiro(f) {
  const pedidos = f.por_dia.reduce((s, d) => s + d.pedidos, 0);
  const aMais = f.recebido_centavos + f.a_receber_centavos - f.receita_centavos;
  const gastos = [...CATEGORIAS_GASTO, ...f.gastos_por_categoria.map(g => g.categoria).filter(c => !CATEGORIAS_GASTO.includes(c))]
    .map(nome => ({ nome: nome ?? "Não informado", cor: corDaCategoria(nome), valor: f.gastos_por_categoria.find(g => g.categoria === nome)?.total_centavos ?? 0 }))
    .filter(g => g.valor);
  return `
    ${pedidos && !f.gastos_centavos ? `<p class="con-aviso">Nenhum gasto lançado em ${escapeHtml(f.temporada)}: a sobra e a margem aparecem maiores do que são.</p>` : ""}
    ${htmlBloco("Resumo", pedidos ? `${plural(pedidos, "pedido", "pedidos")}, média de ${reais(Math.round(f.receita_centavos / pedidos))}.` : "Nenhum pedido ainda.",
      htmlCartaoGrafico("Vendas", htmlRosca([
        { nome: "Recebido", valor: f.recebido_centavos, cor: "concluido" }, { nome: "A receber", valor: f.a_receber_centavos, cor: "falta" },
      ], reaisRedondos(f.receita_centavos), "vendidos", reais) + (aMais > 0 ? `<p class="con-dica">Recebido inclui ${reais(aMais)} pagos a mais.</p>` : "")) +
      htmlCartaoGrafico("Gastos", gastos.length ? htmlRosca(gastos, reaisRedondos(f.gastos_centavos), "gastos", reais) : `<p class="con-dica">Nenhum gasto.</p>`) +
      htmlCartaoGrafico("Quanto sobra", htmlConta(f), "inteiro"), "duas")}
    ${htmlBloco("A receber", f.a_receber_centavos ? `Faltam ${escapeHtml(reais(f.a_receber_centavos))}. Toque na seta para abrir o pedido.` : "Tudo pago.",
      htmlCartaoGrafico(`Quem deve (${f.devedores.length})`, htmlDevedores(f.devedores)) +
      htmlCartaoGrafico("Por dia de entrega", htmlPorDia(f.por_dia)), "duas")}
    ${htmlBloco("De onde vêm as vendas", "Do maior valor para o menor.",
      htmlCartaoGrafico("Por recheio", `${htmlComResto(f.por_recheio, l => htmlSimples("Recheio", l.map(r => ({
        nome: r.nome, valor: r.total_centavos, detalhe: plural(r.ovos, "ovo", "ovos") })), "Nenhum pedido."))}<p class="con-dica">Sem a taxa de entrega. No meio a meio, metade para cada recheio.</p>`) +
      `<div class="pilha">${htmlCartaoGrafico("Por cidade", htmlComResto(f.por_cidade, l => htmlSimples("Cidade", l.map(c => ({
        nome: c.cidade, valor: c.total_centavos, detalhe: plural(c.pedidos, "pedido", "pedidos") })), "Nenhum pedido."))) +
        htmlCartaoGrafico("Como os clientes pagam", htmlSimples("Método", f.por_metodo.map(m => ({ nome: m.metodo, valor: m.total_centavos })), "Nenhum pagamento."))}</div>`, "duas")}`;
}

// ── 2. PÁGINA ────────────────────────────────────────────────────────────────

function iniciar() {
  const el = id => document.getElementById(id);
  const seletor = el("escolha-temporada");
  let ultima = 0;
  let mostrado = null; // { ano, html, hora } dos números na tela

  async function carregar() {
    const esta = ++ultima;
    const ano = seletor.value;
    el("situacao").textContent = "Carregando…";
    el("conteudo").setAttribute("aria-busy", "true");
    try {
      const f = await apiComPrazo(LIMITE_MS, "GET", `financeiro${ano && `?temporada=${ano}`}`);
      if (esta !== ultima) return; // a temporada mudou enquanto a resposta vinha
      // Sem temporada no pedido, a API responde com a mais recente.
      if (!ano) { seletor.innerHTML = htmlTemporadas(f.temporada, f.temporada); seletor.disabled = false; }
      el("temporada").textContent = f.temporada;
      mostrado = { ano: String(f.temporada), html: htmlFinanceiro(f), hora: horaCurta() };
      el("conteudo").innerHTML = mostrado.html;
      el("situacao").textContent = `Atualizado às ${mostrado.hora}`;
    } catch (e) {
      if (esta !== ultima) return;
      // Números antigos só continuam na tela se forem desta temporada.
      const anterior = mostrado?.ano === ano ? mostrado : null;
      el("situacao").textContent = anterior ? `Mostrando os dados de ${anterior.hora}` : "";
      el("conteudo").innerHTML = `<div class="con-aviso" role="alert">${escapeHtml(e.message)}<br>
        <button type="button" data-acao="${e.codigo === "nao_autenticado" ? "entrar" : "tentar"}">${e.codigo === "nao_autenticado" ? "Entrar" : "Tentar de novo"}</button></div>${anterior?.html ?? ""}`;
    }
    el("conteudo").removeAttribute("aria-busy");
  }

  el("menu").innerHTML = menu("financeiro");
  el("atualizar").innerHTML = icone("atualizar");
  el("atualizar").addEventListener("click", carregar);
  seletor.addEventListener("change", carregar);
  el("conteudo").addEventListener("click", ev => {
    const acao = ev.target.closest("[data-acao]")?.dataset.acao;
    if (acao === "entrar") location.reload(); // o Access mostra o login e volta para cá
    if (acao === "tentar") carregar();
  });
  aoVoltar(carregar);
  carregar();
}

if (typeof document !== "undefined") iniciar();
