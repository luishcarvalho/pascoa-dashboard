// Tela de métricas: o que produzir e o que comprar. Carregar depois de comum.js. Contrato em docs/api.md.
//
//   1. Funções puras: números e HTML; todo dado passa por escapeHtml()
//   2. iniciar(): filtros, carga e erros

const NOME_STATUS = { a_fazer: "A fazer", feito: "Feitos", entregue: "Entregues" };
const LIMITE_MS = 20000;
const EM_MIL = { g: "kg", ml: "litros" };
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
  return paraCima(n).toLocaleString("pt-BR", { maximumFractionDigits: 1 });
}

function comUnidade(n, unidade) {
  if (EM_MIL[unidade] && n >= 1000) return `${umaCasa(n / 1000)} ${EM_MIL[unidade]}`;
  return `${umaCasa(n)} ${paraCima(n) >= 2 ? PLURAL_UNIDADE[unidade] ?? unidade : unidade}`;
}

const plural = (n, um, varios) => `${contagem(n)} ${n === 1 ? um : varios}`;

const CORES_STATUS = { a_fazer: "pendente", feito: "andando", entregue: "concluido" };
const TIPOS = [["Colher", "colher"], ["Trufado", "trufado"]];
const nomeOu = nome => escapeHtml(nome ?? "Não informado");

/** Uma linha por nome, com a barra dividida entre ovo de colher e trufado. */
function htmlPorTipo(titulo, linhas) {
  if (!linhas.length) return `<p class="con-dica">Nenhum.</p>`;
  const nomes = new Map();
  for (const l of linhas) {
    if (!nomes.has(l.nome)) nomes.set(l.nome, {});
    nomes.get(l.nome)[l.tipo_ovo] = l.quantidade;
  }
  const total = q => TIPOS.reduce((s, [tipo]) => s + (q[tipo] ?? 0), 0);
  const ordenadas = [...nomes].sort((a, b) => total(b[1]) - total(a[1]));
  return htmlTabelaBarras(titulo, TIPOS.map(([tipo, cor]) => quadradinho(cor) + tipo), ordenadas.map(([nome, q]) => ({
    nome: nomeOu(nome),
    partes: TIPOS.map(([tipo, cor]) => ({ nome: tipo, valor: q[tipo] ?? 0, cor })),
    celulas: TIPOS.map(([tipo]) => (q[tipo] ? contagem(q[tipo]) : '<span class="nada">—</span>')),
  })), contagem);
}

/** Barras de uma cor só, para comparar itens da mesma lista. */
function htmlSimples(titulo, linhas, coluna = "Ovos") {
  if (!linhas.length) return `<p class="con-dica">Nenhum.</p>`;
  return htmlTabelaBarras(titulo, [coluna], linhas.map(l => ({
    nome: nomeOu(l.nome), partes: [{ nome: l.nome ?? "Não informado", valor: l.quantidade, cor: "neutra" }], celulas: [contagem(l.quantidade)],
  })), contagem);
}

function htmlLista(linhas, texto) {
  if (!linhas.length) return `<p class="con-dica">Nada.</p>`;
  return `<ul class="con-lista">${linhas.map(l => `<li><span>${nomeOu(l.nome)}</span><strong>${escapeHtml(texto(l))}</strong></li>`).join("")}</ul>`;
}

const htmlDias = (dias, escolhido) =>
  htmlEscolhaDia({ dias: dias.map(d => ({ dia: d.dia, quantidade: d.ovos })), escolhido, unidade: ["ovo", "ovos"], todos: true });

/** `filtro` ({ temporada, dia, status }): os números já vêm filtrados da API. `temporada` só vem preenchida se for passada. */
function htmlMetricas(m, filtro = {}) {
  if (!m.total_ovos) return `<p class="con-aviso">Nenhum ovo com estes filtros.</p>`;
  const receitas = categoria => m.receitas.filter(l => (l.categoria === "docinho") === (categoria === "docinho"));
  const grupo = (titulo, linhas) => (linhas.length ? `<h4>${titulo}</h4>${htmlLista(linhas, l => umaCasa(l.quantidade))}` : "");
  const status = m.status.map(s => ({ nome: NOME_STATUS[s.status], valor: s.quantidade, cor: CORES_STATUS[s.status] }));
  const dias = m.dias.map(d => ({ nome: d.dia ? dataBr(d.dia) : "sem dia", valor: d.ovos, destaque: !filtro.dia || filtro.dia === (d.dia ?? "sem") }));
  return `
    ${htmlBloco("Andamento", `${plural(m.total_ovos, "ovo", "ovos")} em ${plural(m.total_pedidos, "pedido", "pedidos")}.`,
      htmlCartaoGrafico("Situação dos ovos", htmlRosca(status, contagem(m.total_ovos), m.total_ovos === 1 ? "ovo" : "ovos", contagem)) +
      (dias.length ? htmlCartaoGrafico("Ovos por dia de entrega", `${htmlColunas(dias)}${filtro.status || filtro.dia ? '<p class="con-dica">Este gráfico mostra todos os ovos de cada dia, sem os filtros.</p>' : ""}`) : ""), "duas")}
    ${htmlBloco("O que foi pedido", `${m.tipos.map(t => `${contagem(t.quantidade)} de ${escapeHtml(t.nome.toLowerCase())}`).join(" e ")}. Do mais pedido para o menos.`,
      htmlCartaoGrafico("Recheios", `${htmlPorTipo("Recheio", m.recheios)}<p class="con-dica">No meio a meio, cada metade conta 0,5.</p>`) +
      htmlCartaoGrafico("Docinhos", `${htmlSimples("Docinho", m.docinhos, "Unidades")}<p class="con-dica">Quantos docinhos ao todo, e não quantos ovos.</p>`) +
      htmlCartaoGrafico("Chocolates", htmlPorTipo("Chocolate", m.chocolates)) +
      htmlCartaoGrafico("Cascas", htmlSimples("Casca", m.cascas)), "duas")}
    ${htmlBloco(filtro.temporada ? "Receitas e ingredientes" : "O que fazer e comprar", filtro.temporada ? "Para os ovos acima, com as receitas de hoje. Não é o que foi comprado na época."
      : "Para os ovos acima, sempre arredondado para cima. Não desconta o que já foi comprado.",
      `${m.regras_assumidas > 0 && !filtro.temporada ? `<p class="con-aviso inteiro"><strong>Confira antes de comprar:</strong> parte das contas usa receitas a confirmar (${plural(m.regras_assumidas, "regra", "regras")}). <a href="/parametros">Conferir em Parâmetros</a></p>` : ""}` +
      htmlCartaoGrafico(filtro.temporada ? "Receitas" : "Receitas a fazer", grupo("Recheios", receitas("recheio")) + grupo("Docinhos", receitas("docinho"))) +
      htmlCartaoGrafico("Ingredientes", htmlIngredientes(m.ingredientes, linhas => htmlLista(linhas, l => comUnidade(l.quantidade, l.unidade)))), "um-dois")}`;
}

// ── 2. PÁGINA ────────────────────────────────────────────────────────────────

function iniciar() {
  const el = id => document.getElementById(id);
  const botoes = [...document.querySelectorAll("[data-status]")];
  const url = new URLSearchParams(location.search);
  const filtro = {
    temporada: "", // vazia é a mais recente
    dia: /^(sem|\d{4}-\d{2}-\d{2})$/.test(url.get("dia")) ? url.get("dia") : "",
    status: url.get("status") in NOME_STATUS ? url.get("status") : "",
  };
  const seletor = el("escolha-temporada");
  let recente = null; // ano da temporada mais recente
  let ultima = 0;
  let dias = null; // últimos dias recebidos; o botão mostra a escolha antes de a resposta chegar
  let lidoEm = 0; // hora da última leitura que deu certo; 0 enquanto carrega ou depois de uma falha
  let mostrado = null; // { consulta, html, hora } dos números na tela

  function desenharDia() {
    const focado = document.activeElement?.id === "dia";
    el("campo-dia").innerHTML = htmlDias(dias, filtro.dia);
    if (focado) el("dia").focus({ preventScroll: true });
  }

  async function carregar() {
    const esta = ++ultima;
    lidoEm = 0;
    const consulta = new URLSearchParams(Object.entries(filtro).filter(([, v]) => v)).toString();
    // O filtro fica no endereço para sobreviver ao recarregar e ao login. A temporada passada não fica: a tela sempre
    // abre na atual, como o Financeiro, e o dia dela não serviria.
    const noEndereco = filtro.temporada ? new URLSearchParams(filtro.status && { status: filtro.status }).toString() : consulta;
    history.replaceState(null, "", location.pathname + (noEndereco && `?${noEndereco}`));
    for (const b of botoes) b.setAttribute("aria-pressed", String(b.dataset.status === filtro.status));
    if (dias) desenharDia();
    el("situacao").textContent = "Carregando…";
    el("conteudo").setAttribute("aria-busy", "true");
    try {
      const m = await apiComPrazo(LIMITE_MS, "GET", `metricas${consulta && `?${consulta}`}`);
      if (esta !== ultima) return; // o filtro mudou enquanto a resposta vinha
      if (!recente) { recente = m.temporada; seletor.innerHTML = htmlTemporadas(recente, recente); seletor.disabled = false; }
      dias = m.dias;
      desenharDia();
      mostrado = { consulta, html: htmlMetricas(m, filtro), hora: horaCurta() };
      el("conteudo").innerHTML = mostrado.html;
      el("situacao").textContent = `${filtro.status === "a_fazer" ? "Só o que falta fazer" : filtro.status ? `Só os ${NOME_STATUS[filtro.status].toLowerCase()}` : "Todos os ovos"} · ${
        filtro.dia === "sem" ? "sem dia combinado" : filtro.dia ? dataBr(filtro.dia) : "todos os dias"} · atualizado às ${mostrado.hora}`;
      lidoEm = Date.now();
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
  el("atualizar").innerHTML = icone("atualizar");
  el("atualizar").addEventListener("click", carregar);
  seletor.addEventListener("change", () => {
    // O dia é de uma temporada só; o botão volta com os dias da nova.
    Object.assign(filtro, { temporada: Number(seletor.value) === recente ? "" : seletor.value, dia: "" });
    dias = null;
    el("campo-dia").innerHTML = '<button type="button" id="dia" class="escolha-dia" disabled>Todos os dias</button>';
    carregar();
  });
  el("campo-dia").addEventListener("escolher-dia", ev => { filtro.dia = ev.detail; carregar(); });
  for (const b of botoes) b.addEventListener("click", () => { filtro.status = b.dataset.status; carregar(); });
  el("conteudo").addEventListener("click", ev => {
    const acao = ev.target.closest("[data-acao]")?.dataset.acao;
    if (acao === "entrar") location.reload(); // o Access mostra o login e volta para cá
    if (acao === "tentar") carregar();
  });
  aoVoltar(carregar, () => lidoEm);
  carregar();
}

if (typeof document !== "undefined") iniciar();
