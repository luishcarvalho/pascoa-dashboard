// Ao voltar ao app ou pelo navegador, cada tela lê de novo e diz a hora dos dados. Dados fictícios.
const test = require("node:test");
const assert = require("node:assert/strict");
const { abrirPagina } = require("./apoio/pagina.js");

const FINANCEIRO = {
  temporada: 2027, receita_centavos: 9300, recebido_centavos: 0, a_receber_centavos: 0, gastos_centavos: 1,
  caixa_centavos: 0, lucro_previsto_centavos: 0, por_dia: [], por_cidade: [], por_recheio: [], por_metodo: [],
  gastos_por_categoria: [], devedores: [],
};
const METRICAS = {
  temporada: 2027, dias: [], total_ovos: 93, total_pedidos: 1, status: [], tipos: [], recheios: [], chocolates: [],
  cascas: [], docinhos: [], receitas: [], ingredientes: [], regras_assumidas: 0,
};
const PREDICAO = { entrada: { temporada: 2027, ovos: [{ temporada: 2027, tipo_ovo: "Colher", quantidade: 93 }], resultado: {
  vendidos: 93, metas: [0, 100], ingredientes: [], receitas: [], historico: [], peso_ano: 1, backtest: [] } } };
const RESPOSTAS = {
  financeiro: FINANCEIRO, metricas: METRICAS, predicao: PREDICAO, pedidos: { pedidos: [] },
  catalogo: { temporada: 2027 }, rotas: { temporada: 2027, dia: null, dias: [], origem: null, entregas: [] },
};
const responder = url => RESPOSTAS[url.replace("/api/", "").split("?")[0]];

for (const tela of ["pedidos", "rotas", "financeiro", "metricas", "predicao"]) {
  test(`${tela}: lê de novo ao voltar ao app e pelo navegador`, async () => {
    const p = abrirPagina(tela, responder);
    await p.pronto();
    const leituras = () => p.chamadas.filter(c => c.startsWith(tela)).length;
    assert.equal(leituras(), 1);
    await p.irEmbora();
    assert.equal(leituras(), 1);
    await p.voltarAoApp();
    assert.equal(leituras(), 2);
    await p.voltarPeloNavegador(false); // primeira abertura também dispara pageshow
    assert.equal(leituras(), 2);
    await p.voltarPeloNavegador(true);
    assert.equal(leituras(), 3);
  });
}

test("métricas e predição: voltar logo não lê de novo; depois de 5 minutos ou de uma falha, lê", async () => {
  for (const tela of ["metricas", "predicao"]) {
    let caiu = false;
    const p = abrirPagina(tela, url => { if (caiu) throw new TypeError("Failed to fetch"); return responder(url); });
    await p.pronto();
    const leituras = () => p.chamadas.filter(c => c.startsWith(tela)).length;
    await p.voltarAoApp(0);
    await p.voltarAoApp(4);
    assert.equal(leituras(), 1, tela);
    caiu = true;
    await p.voltarAoApp(2);
    assert.equal(leituras(), 2, tela);
    caiu = false;
    await p.voltarAoApp(0);
    assert.equal(leituras(), 3, tela);
    await p.voltarAoApp(0);
    assert.equal(leituras(), 3, tela);
  }
  const p = abrirPagina("financeiro", responder); // tela leve: sempre lê
  await p.pronto();
  await p.voltarAoApp(0);
  assert.equal(p.chamadas.filter(c => c.startsWith("financeiro")).length, 2);
});

for (const [tela, numero] of [["financeiro", /93,00/], ["metricas", /93/], ["predicao", /93/]]) {
  test(`${tela}: mostra a hora dos dados e, se a volta falhar, mantém os números com o aviso`, async () => {
    let caiu = false;
    const p = abrirPagina(tela, url => { if (caiu) throw new TypeError("Failed to fetch"); return responder(url); });
    await p.pronto();
    if (tela === "financeiro") p.el("escolha-temporada").value = "2027"; // no navegador, vem da opção marcada
    const hora = p.el("situacao").textContent.match(/\d{2}:\d{2}$/)?.[0];
    assert.ok(hora, p.el("situacao").textContent);
    caiu = true;
    await p.voltarAoApp();
    assert.match(p.el("situacao").textContent, new RegExp(`${hora}$`));
    assert.match(p.el("conteudo").innerHTML, numero);
    assert.match(p.el("avisos").innerHTML + p.el("conteudo").innerHTML, /Sem conexão.*data-acao="tentar"/s);
    caiu = false;
    await p.voltarAoApp();
    assert.doesNotMatch(p.el("avisos").innerHTML + p.el("conteudo").innerHTML, /Sem conexão/);
  });
}

test("financeiro e métricas: números de outro filtro não ficam na tela depois de uma falha", async () => {
  for (const [tela, seletor] of [["financeiro", "escolha-temporada"], ["metricas", "campo-dia"]]) {
    let caiu = false;
    const p = abrirPagina(tela, url => { if (caiu) throw new TypeError("Failed to fetch"); return responder(url); });
    await p.pronto();
    caiu = true;
    if (tela === "financeiro") { p.el(seletor).value = "2026"; p.el(seletor).disparar("change"); }
    else p.el(seletor).disparar("escolher-dia", { detail: "2027-03-26" });
    await p.pronto();
    assert.doesNotMatch(p.el("conteudo").innerHTML, /93/);
    assert.equal(p.el("situacao").textContent, "");
  }
});

test("métricas: trocar de temporada limpa o dia, mantém a situação e volta para a atual", async () => {
  const p = abrirPagina("metricas", url => ({ ...METRICAS, temporada: Number(url.match(/temporada=(\d+)/)?.[1] ?? 2027) }));
  await p.pronto();
  assert.match(p.el("escolha-temporada").innerHTML, /2027" selected.*2026.*2025.*2024/);
  assert.equal(p.el("escolha-temporada").disabled, false);
  p.el("campo-dia").disparar("escolher-dia", { detail: "2027-03-26" });
  await p.pronto();
  assert.equal(p.chamadas.at(-1), "metricas?dia=2027-03-26");
  for (const [ano, chamada] of [["2026", "metricas?temporada=2026"], ["2027", "metricas"]]) {
    p.el("escolha-temporada").value = ano;
    p.el("escolha-temporada").disparar("change");
    await p.pronto();
    assert.equal(p.chamadas.at(-1), chamada);
  }
});

test("predição: voltar ao app não apaga a meta que está sendo digitada", async () => {
  const p = abrirPagina("predicao", responder);
  await p.pronto();
  p.document.activeElement = p.el("meta");
  p.el("meta").value = "";
  await p.voltarAoApp();
  assert.equal(p.el("meta").value, "");
});

test("predição: refaz a conta só quando os pedidos mudam", async () => {
  let resposta = PREDICAO;
  const p = abrirPagina("predicao", () => resposta);
  const contas = () => p.chamadas.filter(c => c === "(conta)").length;
  await p.pronto();
  await p.voltarAoApp();
  assert.equal(contas(), 1);
  resposta = { entrada: { ...PREDICAO.entrada, ovos: [{ temporada: 2027, tipo_ovo: "Colher", quantidade: 94 }], resultado: { ...PREDICAO.entrada.resultado, vendidos: 94 } } };
  await p.voltarAoApp();
  assert.equal(contas(), 2);
  assert.match(p.el("conteudo").innerHTML, /94/);
});

test("predição: conta que falha mantém o resultado anterior e tenta de novo; sem ovos, explica", async () => {
  let resposta = PREDICAO;
  const p = abrirPagina("predicao", () => resposta);
  await p.pronto();
  resposta = { entrada: { ...PREDICAO.entrada, temporada: 2028, resultado: undefined } };
  for (let i = 0; i < 2; i++) {
    await p.voltarAoApp();
    assert.match(p.el("avisos").innerHTML, /Não deu para fazer a conta.*data-acao="tentar"/s);
    assert.match(p.el("conteudo").innerHTML, /93/);
  }
  assert.equal(p.chamadas.filter(c => c === "(conta)").length, 3);
  resposta = { entrada: { temporada: 2027, ovos: [] } };
  await p.voltarAoApp();
  assert.match(p.el("conteudo").innerHTML, /nenhum ovo cadastrado/);
  assert.equal(p.el("escolhas").hidden, true);
});
