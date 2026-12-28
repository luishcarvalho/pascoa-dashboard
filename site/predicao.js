// Tela de predição: quanto comprar para uma meta de ovos. Carregar depois de comum.js. Contrato em docs/api.md.
// A conta é feita no próprio aparelho, em segundo plano, por predicao_calculo.js.
//
//   1. Funções puras: contas e HTML; todo dado passa por escapeHtml()
//   2. iniciar(): escolhas, carga e erros

// Chance de faltar vale para cada ingrediente sozinho, se a meta se confirmar.
const NIVEIS = [
  { id: "p75", nome: "Normal", chance: "1\u00a0em\u00a04", sobra: "sobra menos" },
  { id: "p90", nome: "Com folga", chance: "1\u00a0em\u00a010", sobra: "sobra um pouco mais" },
  { id: "p95", nome: "Com muita folga", chance: "1\u00a0em\u00a020", sobra: "sobra mais" },
];
const PLURAL = { lata: "latas", caixa: "caixas", pacote: "pacotes", colher: "colheres" };
const LIMITE_MS = 20000;
const EM_MIL = { g: "kg", ml: "litros" };

// ── 1. FUNÇÕES PURAS ─────────────────────────────────────────────────────────

/** Sempre para cima, para não faltar. A folga ignora o erro da soma de frações. */
const paraCima = (n, casas = 0) => Math.ceil(n * 10 ** casas - 1e-3) / 10 ** casas;
const numero = n => n.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
const ovos = n => `${numero(n)} ${n === 1 ? "ovo" : "ovos"}`;

/** Quanto comprar: 4,2 latas → "5 latas"; 1.520 g → "1,6 kg". */
function compra(n, unidade) {
  if (EM_MIL[unidade] && n >= 1000) return `${numero(paraCima(n / 1000, 1))} ${EM_MIL[unidade]}`;
  const inteiro = paraCima(n);
  return `${numero(inteiro)} ${inteiro >= 2 ? PLURAL[unidade] ?? unidade : unidade}`;
}

/** Posição da meta calculada que atende ao pedido e o que dizer sobre ela. */
function acharMeta(dados, meta) {
  const maior = dados.metas.at(-1);
  const i = dados.metas.findIndex(m => m >= meta);
  if (dados.vendidos >= meta) {
    // Toda meta até o vendido tem o mesmo valor: o consumo exato.
    return { i: 0, total: dados.vendidos, nota: meta < dados.vendidos ? `Já foram vendidos ${ovos(dados.vendidos)}: a conta usa esse total.` : "" };
  }
  if (i < 0) return { i: dados.metas.length - 1, total: Math.max(maior, dados.vendidos), nota: `O cálculo só vai até ${ovos(maior)}: a conta usa esse total.` };
  return { i, total: dados.metas[i], nota: dados.metas[i] === meta ? "" : `A conta é feita de 10 em 10: usando ${ovos(dados.metas[i])}.` };
}

function htmlNiveis(escolhido) {
  return NIVEIS.map(n => `<label class="pre-nivel"><input type="radio" name="nivel" value="${n.id}"${n.id === escolhido ? " checked" : ""} />
    <span>${n.nome}<small>Chance de faltar cada ingrediente: ${n.chance}; ${n.sobra}</small></span></label>`).join("");
}

function htmlLista(linhas) {
  if (!linhas.length) return `<p class="con-dica">Nada para esta meta.</p>`;
  return `<ul class="con-lista">${linhas.map(l => `<li><span>${escapeHtml(l.nome)}${l.detalhe ? `<small>${escapeHtml(l.detalhe)}</small>` : ""}</span><strong>${escapeHtml(l.valor)}</strong></li>`).join("")}</ul>`;
}

/** Quanto o cálculo acertou nos anos já encerrados, com o peso em uso. */
function htmlConfianca(dados) {
  const testes = dados.backtest.filter(t => t.peso_ano === dados.peso_ano);
  const anos = dados.historico.map(h => `${h.temporada} (${ovos(h.ovos)})`).join(", ");
  return `<details class="pre-confianca"><summary><span class="pre-info">${icone("info")}</span>Como esta conta é feita</summary>
    <p>É uma estimativa. Ela supõe que os próximos clientes vão escolher de um jeito parecido com os ${dados.vendidos ? "desta temporada e os " : ""}dos anos anteriores${anos ? `: ${escapeHtml(anos)}` : ""}.</p>
    ${testes.map(t => `<p>Teste: prevendo ${escapeHtml(t.temporada)} só com os anos anteriores, a compra teria bastado para
      ${NIVEIS.map(n => `${Math.round(t.cobertura[n.id] * t.itens)} de ${escapeHtml(t.itens)} itens em “${n.nome}”`).join(", ")}.</p>`).join("")
      || "<p>Ainda não há anos suficientes para testar o acerto.</p>"}
    <p>Produto novo no cardápio é o que mais erra, porque não tem histórico.</p></details>`;
}

function htmlPredicao(dados, meta, nivel) {
  const { i, total } = acharMeta(dados, meta);
  const usadas = lista => lista.filter(l => l[nivel][i] > 0);
  const ingredientes = usadas(dados.ingredientes).map(l => ({
    nome: l.nome, valor: compra(l[nivel][i], l.unidade),
    detalhe: l.vendido > 0 && total > dados.vendidos ? `${compra(l.vendido, l.unidade)} só para os já vendidos` : "",
  }));
  const receitas = usadas(dados.receitas).map(l => ({ nome: l.nome, valor: numero(paraCima(l[nivel][i], 1)) }));
  return `
    ${htmlBloco(`Para vender ${ovos(total)}`, "Total da temporada, arredondado para cima. Não desconta o que já foi comprado ou feito.",
      htmlCartaoGrafico("Vendas até agora", htmlRosca([
        { nome: "Já vendidos", valor: dados.vendidos, cor: "concluido" }, { nome: "Ainda por vender", valor: total - dados.vendidos, cor: "neutra" },
      ], numero(total), total === 1 ? "ovo" : "ovos", numero)) +
      htmlCartaoGrafico("Receitas a fazer", htmlLista(receitas)) +
      htmlCartaoGrafico("O que comprar", htmlIngredientes(ingredientes, htmlLista), "inteiro"), "duas")}
    ${htmlConfianca(dados)}`;
}

const HTML_VAZIO = `<p class="con-aviso"><strong>Ainda não há nenhum ovo cadastrado.</strong><br>
  A conta precisa de pedidos, desta temporada ou das anteriores.</p>`;

/** Sem meta escolhida: o total do último ano, ou o já vendido, na dezena de cima. */
function metaInicial(dados) {
  const base = Math.max(dados.historico.at(-1)?.ovos ?? 0, dados.vendidos);
  return Math.min(Math.ceil(base / 10) * 10, dados.metas.at(-1));
}

// ── 2. PÁGINA ────────────────────────────────────────────────────────────────

/** Entrada da API → resultado, sem travar a tela. */
function calcular(entrada) {
  return new Promise((pronto, falhou) => {
    const conta = new Worker("/predicao_calculo.js");
    conta.onmessage = ev => { conta.terminate(); pronto(ev.data); };
    conta.onerror = () => { conta.terminate(); falhou(new Error("Não deu para fazer a conta.")); };
    conta.postMessage(entrada);
  });
}

function iniciar() {
  const el = id => document.getElementById(id);
  const url = new URLSearchParams(location.search);
  let nivel = NIVEIS.some(n => n.id === url.get("nivel")) ? url.get("nivel") : "p90";
  let meta = /^\d{1,4}$/.test(url.get("meta")) ? Number(url.get("meta")) : null;
  let dados = null;
  let ultima = 0;
  let lidoEm = 0; // hora da última leitura que deu certo; 0 enquanto carrega ou depois de uma falha
  let situacao = ""; // da última leitura que deu certo
  let calculada = ""; // entrada do resultado na tela: sem mudança nos pedidos, não refaz a conta

  function mostrar() {
    // As escolhas ficam no endereço para sobreviver ao recarregar e ao login.
    history.replaceState(null, "", `${location.pathname}?${new URLSearchParams({ meta, nivel })}`);
    el("nota-meta").textContent = acharMeta(dados, meta).nota;
    const aberta = el("conteudo").querySelector("details")?.open;
    el("conteudo").innerHTML = htmlPredicao(dados, meta, nivel);
    if (aberta) el("conteudo").querySelector("details").open = true;
  }

  async function carregar() {
    const esta = ++ultima;
    lidoEm = 0;
    // Na primeira vez não há nada na tela: a espera ocupa o centro. Depois, o resultado anterior continua à vista.
    const esperar = (titulo, texto) => { if (dados) el("situacao").textContent = titulo; else el("conteudo").innerHTML = htmlEspera(titulo, texto); };
    el("escolhas").hidden = !dados;
    el("avisos").innerHTML = "";
    esperar("Buscando os pedidos…");
    el("conteudo").setAttribute("aria-busy", "true");
    try {
      const { entrada } = await apiComPrazo(LIMITE_MS, "GET", "predicao");
      if (esta !== ultima) return;
      const texto = JSON.stringify(entrada);
      if (texto !== calculada) {
        esperar("Calculando…", "Simulando milhares de vendas para saber quanto comprar. Pode levar alguns segundos.");
        const resultado = entrada.ovos.length ? await calcular(entrada) : null;
        if (esta !== ultima) return;
        dados = resultado;
        calculada = texto;
      }
      el("escolhas").hidden = !dados;
      situacao = `Atualizado às ${horaCurta()}`;
      el("situacao").textContent = situacao;
      el("avisos").innerHTML = "";
      if (dados) {
        meta ??= metaInicial(dados);
        if (document.activeElement !== el("meta")) el("meta").value = meta; // não apaga o que está sendo digitado
        mostrar();
      } else {
        el("conteudo").innerHTML = HTML_VAZIO;
      }
      lidoEm = Date.now();
    } catch (e) {
      if (esta !== ultima) return;
      const erro = `<div class="con-aviso" role="alert">${escapeHtml(e.message)}<br>
        <button type="button" data-acao="${e.codigo === "nao_autenticado" ? "entrar" : "tentar"}">${e.codigo === "nao_autenticado" ? "Entrar" : "Tentar de novo"}</button></div>`;
      // Com um cálculo já na tela, ele continua, com a hora em que foi conferido.
      el("situacao").textContent = dados ? situacao : "";
      el("avisos").innerHTML = dados ? erro : "";
      if (!dados) { el("escolhas").hidden = true; el("conteudo").innerHTML = erro; }
    }
    el("conteudo").removeAttribute("aria-busy");
  }

  el("menu").innerHTML = menu("predicao");
  el("atualizar").innerHTML = icone("atualizar");
  el("niveis").innerHTML = htmlNiveis(nivel);
  el("atualizar").addEventListener("click", carregar);
  el("escolhas").addEventListener("submit", ev => ev.preventDefault());
  el("meta").addEventListener("input", () => {
    if (!/^\d+$/.test(el("meta").value.trim())) return; // ainda digitando
    meta = Number(el("meta").value);
    mostrar();
  });
  el("meta").addEventListener("blur", () => { el("meta").value = meta; });
  for (const b of document.querySelectorAll("[data-passo]")) b.addEventListener("click", () => {
    const passo = Number(b.dataset.passo);
    // 87 com + vai para 90 e com − vai para 80.
    const dezena = passo > 0 ? Math.floor(meta / 10) * 10 : Math.ceil(meta / 10) * 10;
    meta = Math.min(Math.max(dezena + passo, 0), dados.metas.at(-1));
    el("meta").value = meta;
    mostrar();
  });
  el("niveis").addEventListener("change", ev => { nivel = ev.target.value; mostrar(); });
  for (const parte of ["avisos", "conteudo"]) el(parte).addEventListener("click", ev => {
    const acao = ev.target.closest("[data-acao]")?.dataset.acao;
    if (acao === "entrar") location.reload(); // o Access mostra o login e volta para cá
    if (acao === "tentar") carregar();
  });
  aoVoltar(carregar, () => lidoEm);
  carregar();
}

if (typeof document !== "undefined") iniciar();
