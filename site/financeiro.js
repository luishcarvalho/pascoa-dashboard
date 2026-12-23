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

/** linhas: [{ nome, valor, detalhe, pedido }], com o valor em centavos. Com `pedido`, o nome abre o cadastro. */
function htmlLista(linhas, { barra = true, vazio = "Nada lançado." } = {}) {
  if (!linhas.length) return `<p class="con-dica">${escapeHtml(vazio)}</p>`;
  const maior = Math.max(...linhas.map(l => l.valor), 1);
  return `<ul class="con-lista">${linhas.map(l => `<li>
    <div class="con-linha">${l.pedido ? `<a href="/cadastro?pedido=${Number(l.pedido)}">${escapeHtml(l.nome)}</a>` : `<span>${escapeHtml(l.nome ?? "Não informado")}</span>`}<strong>${escapeHtml(reais(l.valor))}</strong></div>
    ${l.detalhe ? `<small>${escapeHtml(l.detalhe)}</small>` : ""}
    ${barra ? `<div class="con-barra" aria-hidden="true"><span style="width:${(l.valor / maior * 100).toFixed(1)}%"></span></div>` : ""}
  </li>`).join("")}</ul>`;
}

function htmlFinanceiro(f) {
  const numero = (nome, valor, dica = "") => `<div><dt>${escapeHtml(nome)}</dt>
    <dd${valor < 0 ? ' class="negativo"' : ""}>${escapeHtml(reais(valor))}</dd>${dica && `<dd class="dica">${escapeHtml(dica)}</dd>`}</div>`;
  const pedidos = f.por_dia.reduce((s, d) => s + d.pedidos, 0);
  const aMais = f.recebido_centavos + f.a_receber_centavos - f.receita_centavos;
  const dia = d => (d ? dataBr(d) : "Sem dia combinado");
  return `
    ${pedidos && !f.gastos_centavos ? `<p class="con-aviso">Nenhum gasto lançado em ${escapeHtml(f.temporada)}: caixa e lucro aparecem maiores do que são.</p>` : ""}
    <dl class="con-numeros">
      ${numero("Receita", f.receita_centavos, pedidos ? `${plural(pedidos, "pedido", "pedidos")}, média de ${reais(Math.round(f.receita_centavos / pedidos))}` : "")}
      ${numero("Recebido", f.recebido_centavos, aMais > 0 ? `inclui ${reais(aMais)} pagos a mais` : "")}
      ${numero("A receber", f.a_receber_centavos)}
      ${numero("Gastos", f.gastos_centavos)}
      ${numero("Caixa", f.caixa_centavos, "recebido − gastos")}
      ${numero("Lucro previsto", f.lucro_previsto_centavos, f.receita_centavos > 0 ? `${porcento(f.lucro_previsto_centavos / f.receita_centavos)} da receita` : "")}
    </dl>
    <p class="fin-explica">Caixa é o dinheiro que já entrou menos os gastos; lucro previsto é o que sobra quando todos pagarem.</p>
    <div class="con-grade">
      <section class="fin-largo fin-devedores"><h2>Quem deve (${f.devedores.length})</h2>${htmlLista(
        f.devedores.map(d => ({
          pedido: d.pedido_id, nome: d.cliente ?? `Pedido ${d.pedido_id}`, valor: d.faltante_centavos,
          detalhe: d.dia_entrega ? `Entrega ${dia(d.dia_entrega)}` : dia(null),
        })), { barra: false, vazio: "Ninguém deve nada." })}</section>
      <section><h2>Por dia de entrega</h2>${htmlLista(f.por_dia.map(d => ({
        nome: dia(d.dia), valor: d.total_centavos,
        detalhe: `${plural(d.pedidos, "pedido", "pedidos")}, ${plural(d.ovos, "ovo", "ovos")} · recebido ${reais(d.recebido_centavos)} · falta ${reais(d.faltante_centavos)}`,
      })), { vazio: "Nenhum pedido." })}</section>
      <section><h2>Por recheio</h2>${htmlLista(f.por_recheio.map(r => ({
        nome: r.nome, valor: r.total_centavos, detalhe: plural(r.ovos, "ovo", "ovos"),
      })), { vazio: "Nenhum pedido." })}<p class="con-dica">Sem a taxa de entrega. No meio a meio, metade para cada recheio.</p></section>
      <section><h2>Por cidade</h2>${htmlLista(f.por_cidade.map(c => ({
        nome: c.cidade, valor: c.total_centavos, detalhe: plural(c.pedidos, "pedido", "pedidos"),
      })), { vazio: "Nenhum pedido." })}</section>
      <section><h2>Recebido por método</h2>${htmlLista(f.por_metodo.map(m => ({
        nome: m.metodo, valor: m.total_centavos })), { vazio: "Nenhum pagamento." })}</section>
      <section><h2>Gastos por categoria</h2>${htmlLista(f.gastos_por_categoria.map(g => ({
        nome: g.categoria, valor: g.total_centavos,
        detalhe: f.gastos_centavos ? `${porcento(g.total_centavos / f.gastos_centavos)} dos gastos` : "",
      })), { vazio: "Nenhum gasto." })}</section>
    </div>`;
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
  document.querySelector(".menu [aria-current]").scrollIntoView({ block: "nearest", inline: "center" });
  el("tema").addEventListener("click", () => {
    const novo = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", novo);
    localStorage.setItem("theme", novo);
  });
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
