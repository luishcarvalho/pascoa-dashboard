// Tela de métricas: o que produzir e o que comprar. Carregar depois de comum.js. Contrato em docs/api.md.
//
//   1. Funções puras: números e HTML; todo dado passa por escapeHtml()
//   2. iniciar(): filtros, carga e erros

const NOME_STATUS = { a_fazer: "A fazer", feito: "Feitos", entregue: "Entregues" };
const LIMITE_MS = 20000;
const PLURAL_UNIDADE = { lata: "latas", caixa: "caixas", pacote: "pacotes", colher: "colheres" };

// ── 1. FUNÇÕES PURAS ─────────────────────────────────────────────────────────

/** Contagem de ovos: 3 → "3"; 0,5 (meio a meio) → "0,5". */
function contagem(n) {
  return n.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
}

/** Uma casa, sempre para cima, para não faltar na compra: 1,91 → 2. A folga ignora o erro da soma de frações. */
function paraCima(n) {
  return Math.ceil(n * 10 - 1e-6) / 10;
}

function umaCasa(n) {
  return paraCima(n).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

function comUnidade(n, unidade) {
  return `${umaCasa(n)} ${paraCima(n) >= 2 ? PLURAL_UNIDADE[unidade] ?? unidade : unidade}`;
}

const plural = (n, um, varios) => `${contagem(n)} ${n === 1 ? um : varios}`;

/** Lista com valor escrito. Barra só quando todas as linhas têm a mesma unidade. */
function htmlLista(linhas, texto, { barra = true, maior = Math.max(...linhas.map(l => l.quantidade)) } = {}) {
  if (!linhas.length) return `<p class="con-dica">Nenhum.</p>`;
  return `<ul class="con-lista">${linhas.map(l => `<li>
    <div class="con-linha"><span>${escapeHtml(l.nome ?? "Não informado")}</span><strong>${escapeHtml(texto(l))}</strong></div>
    ${barra ? `<div class="con-barra" aria-hidden="true"><span style="width:${(l.quantidade / maior * 100).toFixed(1)}%"></span></div>` : ""}
  </li>`).join("")}</ul>`;
}

/** Uma lista para cada tipo de ovo, todas na mesma escala. */
function htmlPorTipo(linhas) {
  const maior = Math.max(...linhas.map(l => l.quantidade));
  return ["Colher", "Trufado"].map(tipo => {
    const doTipo = linhas.filter(l => l.tipo_ovo === tipo);
    return doTipo.length ? `<h3>${tipo}</h3>${htmlLista(doTipo, l => contagem(l.quantidade), { maior })}` : "";
  }).join("");
}

function htmlDias(dias, escolhido) {
  const opcoes = dias.map(d => [d.dia ?? "sem", `${d.dia ? dataBr(d.dia) : "Sem dia combinado"} · ${plural(d.ovos, "ovo", "ovos")}`]);
  // O dia escolhido pode ter ficado sem pedidos; continua na lista para o filtro não mudar sozinho.
  if (escolhido && !opcoes.some(([v]) => v === escolhido)) {
    opcoes.push([escolhido, `${escolhido === "sem" ? "Sem dia combinado" : dataBr(escolhido)} · 0 ovos`]);
  }
  return [["", "Todos os dias"], ...opcoes].map(([valor, nome]) =>
    `<option value="${escapeHtml(valor)}"${valor === escolhido ? " selected" : ""}>${escapeHtml(nome)}</option>`).join("");
}

function htmlMetricas(m) {
  if (!m.total_ovos) return `<p class="con-aviso">Nenhum ovo com estes filtros.</p>`;
  const numero = (nome, valor) => `<div><dt>${escapeHtml(nome)}</dt><dd>${escapeHtml(valor)}</dd></div>`;
  const quantidade = l => contagem(l.quantidade);
  return `
    ${m.regras_assumidas > 0 ? `<p class="con-aviso"><strong>Confira antes de comprar:</strong> parte das contas usa receitas a confirmar (${plural(m.regras_assumidas, "regra", "regras")}).</p>` : ""}
    <h2 class="con-dica">Resumo</h2>
    <dl class="con-numeros">
      ${numero("Ovos", contagem(m.total_ovos))}${numero("Pedidos", contagem(m.total_pedidos))}
      ${m.tipos.map(t => numero(t.nome, contagem(t.quantidade))).join("")}
      ${m.status.map(s => numero(NOME_STATUS[s.status], contagem(s.quantidade))).join("")}
    </dl>
    <div class="con-grade">
      <section><h2>Recheios</h2>${htmlPorTipo(m.recheios)}
        <p class="con-dica">No meio a meio, cada metade conta 0,5.</p></section>
      <section><h2>Chocolates e cascas</h2>${htmlPorTipo(m.chocolates)}<h3>Cascas</h3>${htmlLista(m.cascas, quantidade)}</section>
      <section><h2>Docinhos</h2>${htmlLista(m.docinhos, quantidade)}</section>
      <section><h2>Receitas a fazer</h2>${htmlLista(m.receitas, l => umaCasa(l.quantidade))}
        <p class="con-dica">Arredondado para cima.</p></section>
      <section><h2>Ingredientes</h2>${htmlLista(m.ingredientes, l => comUnidade(l.quantidade, l.unidade), { barra: false })}
        <p class="con-dica">Arredondado para cima. Não desconta o que já foi comprado.</p></section>
    </div>`;
}

// ── 2. PÁGINA ────────────────────────────────────────────────────────────────

function iniciar() {
  const el = id => document.getElementById(id);
  const botoes = [...document.querySelectorAll("[data-status]")];
  const url = new URLSearchParams(location.search);
  const filtro = {
    dia: /^(sem|\d{4}-\d{2}-\d{2})$/.test(url.get("dia")) ? url.get("dia") : "",
    status: url.get("status") in NOME_STATUS ? url.get("status") : "",
  };
  let ultima = 0;
  let mostrado = null; // { consulta, html, hora } dos números na tela

  async function carregar() {
    const esta = ++ultima;
    const consulta = new URLSearchParams(Object.entries(filtro).filter(([, v]) => v)).toString();
    // O filtro fica no endereço para sobreviver ao recarregar e ao login.
    history.replaceState(null, "", location.pathname + (consulta && `?${consulta}`));
    for (const b of botoes) b.setAttribute("aria-pressed", String(b.dataset.status === filtro.status));
    el("situacao").textContent = "Carregando…";
    el("conteudo").setAttribute("aria-busy", "true");
    try {
      const m = await apiComPrazo(LIMITE_MS, "GET", `metricas${consulta && `?${consulta}`}`);
      if (esta !== ultima) return; // o filtro mudou enquanto a resposta vinha
      el("temporada").textContent = m.temporada;
      el("dia").innerHTML = htmlDias(m.dias, filtro.dia);
      mostrado = { consulta, html: htmlMetricas(m), hora: horaCurta() };
      el("conteudo").innerHTML = mostrado.html;
      el("situacao").textContent = `${filtro.status === "a_fazer" ? "Só o que falta fazer" : filtro.status ? `Só os ${NOME_STATUS[filtro.status].toLowerCase()}` : "Todos os ovos"} · ${
        filtro.dia === "sem" ? "sem dia combinado" : filtro.dia ? dataBr(filtro.dia) : "todos os dias"} · atualizado às ${mostrado.hora}`;
    } catch (e) {
      if (esta !== ultima) return;
      // Números antigos só continuam na tela se forem deste filtro.
      const anterior = mostrado?.consulta === consulta ? mostrado : null;
      el("situacao").textContent = anterior ? `Mostrando os dados de ${anterior.hora}` : "";
      el("conteudo").innerHTML = `<div class="con-aviso" role="alert">${escapeHtml(e.message)}<br>
        <button type="button" data-acao="${e.codigo === "nao_autenticado" ? "entrar" : "tentar"}">${e.codigo === "nao_autenticado" ? "Entrar" : "Tentar de novo"}</button></div>${anterior?.html ?? ""}`;
    }
    el("conteudo").removeAttribute("aria-busy");
  }

  el("menu").innerHTML = menu("metricas");
  document.querySelector(".menu [aria-current]").scrollIntoView({ block: "nearest", inline: "center" });
  el("tema").addEventListener("click", () => {
    const novo = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", novo);
    localStorage.setItem("theme", novo);
  });
  el("atualizar").addEventListener("click", carregar);
  el("dia").addEventListener("change", () => { filtro.dia = el("dia").value; carregar(); });
  for (const b of botoes) b.addEventListener("click", () => { filtro.status = b.dataset.status; carregar(); });
  el("conteudo").addEventListener("click", ev => {
    const acao = ev.target.closest("[data-acao]")?.dataset.acao;
    if (acao === "entrar") location.reload(); // o Access mostra o login e volta para cá
    if (acao === "tentar") carregar();
  });
  aoVoltar(carregar);
  carregar();
}

if (typeof document !== "undefined") iniciar();
