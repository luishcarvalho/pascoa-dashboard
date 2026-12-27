// api() de site/comum.js: opções do fetch, cancelamento e login vencido.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const FONTE = fs.readFileSync(path.join(__dirname, "..", "site", "comum.js"), "utf8");
const abrir = fetch => vm.runInNewContext(`${FONTE}\n({ api, apiComPrazo })`, { fetch, setTimeout, clearTimeout, AbortController });
const resposta = dados => ({ status: 200, ok: true, json: async () => dados });

test("o redirecionamento do login não é seguido e vira login expirado", async () => {
  let opcoes;
  const { api } = abrir(async (url, o) => { opcoes = o; return { type: "opaqueredirect", status: 0, ok: false }; });
  await assert.rejects(api("GET", "sessao"), { codigo: "nao_autenticado", status: 401 });
  assert.equal(opcoes.redirect, "manual");
});

test("sem sinal, api() continua como antes; com sinal, ele chega ao fetch", async () => {
  const vistas = [];
  const { api } = abrir(async (url, o) => { vistas.push([url, o]); return resposta({ ok: 1 }); });
  assert.deepEqual(await api("POST", "gastos", { a: 1 }), { ok: 1 });
  assert.equal(vistas[0][0], "/api/gastos");
  assert.equal(vistas[0][1].body, '{"a":1}');
  assert.equal(vistas[0][1].signal, undefined);
  const { signal } = new AbortController();
  await api("GET", "gastos", undefined, signal);
  assert.equal(vistas[1][1].signal, signal);
  assert.equal(vistas[1][1].body, undefined);
});

test("passado o limite, o envio é cancelado de verdade e conta como sem conexão", async () => {
  let sinal;
  const mudo = signal => new Promise((_, recusar) => signal.addEventListener("abort", () => recusar(signal.reason)));
  const semResposta = abrir((url, { signal }) => { sinal = signal; return mudo(signal); });
  await assert.rejects(semResposta.apiComPrazo(10, "GET", "pedidos"), { codigo: "sem_conexao" });
  assert.ok(sinal.aborted);
  // O cabeçalho chegou, mas o corpo não.
  const pelaMetade = abrir(async (url, { signal }) => ({ status: 200, ok: true, json: () => mudo(signal) }));
  await assert.rejects(pelaMetade.apiComPrazo(10, "GET", "pedidos"), { codigo: "sem_conexao" });
  // Respondeu a tempo: nada é cancelado depois.
  const rapido = abrir(async (url, { signal }) => { sinal = signal; return resposta({}); });
  await rapido.apiComPrazo(10, "GET", "pedidos");
  await new Promise(r => setTimeout(r, 20));
  assert.equal(sinal.aborted, false);
});

test("a gaveta lista todas as telas do site e marca só a atual", () => {
  const { htmlGaveta, menu } = vm.runInNewContext(`${FONTE}\n({ htmlGaveta, menu })`, {});
  const html = htmlGaveta("rotas");
  const paginas = fs.readdirSync(path.join(__dirname, "..", "site")).filter(n => n.endsWith(".html") && n !== "index.html").map(n => n.slice(0, -5));
  assert.deepEqual([...html.matchAll(/href="\/(\w+)"/g)].map(m => m[1]).sort(), paginas.sort());
  assert.deepEqual(html.match(/href="\/\w+" aria-current="page"/g), ['href="/rotas" aria-current="page"']);
  assert.match(menu("rotas"), /data-menu="rotas"[^>]*aria-label="Abrir menu"/);
});

test("pendências de Parâmetros: opção fora do cardápio não conta", () => {
  const { pendenciasDosParametros } = vm.runInNewContext(`${FONTE}\n({ pendenciasDosParametros })`, {});
  const p = { precos: [{ tipo_ovo: "Colher", faixa: "normal", confirmado: 0 }, { tipo_ovo: "Colher", faixa: "premium", confirmado: 1 }],
    receitas: [{ id: 1, confirmado: 0 }, { id: 2, confirmado: 1 }], docinhos: [{ id: 1, ativo: 1 }, { id: 2, ativo: 0 }],
    consumo: [{ id: 5, alvo: "docinho", alvo_id: 1, confirmado: 0 }, { id: 6, alvo: "docinho", alvo_id: 2, confirmado: 0 }] };
  assert.deepEqual([...pendenciasDosParametros(p)], ["precos.Colher.normal", "receitas.1", "consumo.5"]);
});

test("gráficos: tamanho proporcional ao valor e texto escapado", () => {
  const g = vm.runInNewContext(`${FONTE}\n({ htmlRosca, htmlColunas, htmlTabelaBarras })`, {});
  const mau = "<img src=x>";
  assert.deepEqual(g.htmlColunas([{ nome: "a", valor: 37 }, { nome: mau, valor: 47 }]).match(/--parte:[\d.]+/g), ["--parte:0.787", "--parte:1.000"]);
  const rosca = g.htmlRosca([{ nome: mau, valor: 3, cor: "cat1" }, { nome: "b", valor: 1, cor: "cat2" }, { nome: "c", valor: 0, cor: "cat3" }], "4", "ovos", String);
  assert.equal(rosca.match(/<title>/g).length, 2); // a fatia zerada só aparece na legenda
  assert.deepEqual(rosca.match(/\d+%/g).filter(p => p !== "0%"), ["75%", "25%", "75%", "25%"]);
  assert.doesNotMatch(rosca + g.htmlColunas([{ nome: mau, valor: 1 }]), /<img/);
  assert.doesNotMatch(g.htmlRosca([{ nome: "a", valor: 0, cor: "cat1" }], "0", "", String) + g.htmlColunas([{ nome: "a", valor: 0 }]), /NaN|Infinity/);
});

test("calendário: quantidade por dia, só dias com pedido tocáveis e escolha vazia mantida", () => {
  const c = vm.runInNewContext(`${FONTE}\n({ htmlEscolhaDia, htmlCalendario, mesInicial })`, {});
  const dias = [{ dia: "2027-03-26", quantidade: 3 }, { dia: "2027-04-02", quantidade: 1 }, { dia: null, quantidade: 2 }];
  const ler = opcoes => {
    const html = c.htmlEscolhaDia({ dias, unidade: ["ovo", "ovos"], ...opcoes });
    return [html, JSON.parse(html.match(/data-calendario="([^"]*)"/)[1].replaceAll("&quot;", '"'))];
  };
  const [botao, dados] = ler({ escolhido: "2027-03-27" });
  assert.match(botao, /aria-label="Dia da entrega: sáb 27\/03, 0 ovos"/);
  const marco = c.htmlCalendario(dados, "2027-03", "2027-03-01");
  assert.deepEqual([...marco.matchAll(/data-dia="([^"]*)"/g)].map(m => m[1]), ["2027-03-26", "2027-03-27", "sem"]);
  assert.match(marco, /--vazios:2/); // 1º de março de 2027 é segunda
  assert.match(marco, /data-dia="2027-03-27" aria-current="date"/);
  assert.match(marco, /aria-label="sex 26\/03, 3 ovos">26<b>3<\/b>/);
  assert.match(marco, /data-mes="2027-02"[^>]* disabled/);
  assert.match(marco, /data-mes="2027-04" aria-label="Próximo mês">/);

  const [todos, geral] = ler({ escolhido: "", todos: true });
  assert.match(todos, /Todos os dias<\/strong><span>6 ovos/);
  assert.match(c.htmlCalendario(geral, "2027-04", "2027-03-01"), /data-dia="" aria-current="date" autofocus>Todos os dias<b>6/);
  assert.deepEqual([c.mesInicial(geral, "2027-03-28"), c.mesInicial(geral, "2027-05-01"), c.mesInicial(dados, "2027-05-01")], ["2027-04", "2027-04", "2027-03"]);
  assert.equal(c.mesInicial({ lista: [["sem", 2]], escolhido: "sem" }, "2027-03-01"), null);
  assert.match(c.htmlCalendario({ ...dados, lista: [["sem", 2]], escolhido: "sem" }, null, "2027-03-01"), /Nenhum pedido com dia marcado/);
});

test("calendário para marcar o dia de um pedido: qualquer dia, semana da Páscoa em destaque e a combinar", () => {
  const c = vm.runInNewContext(`${FONTE}\n({ htmlEscolhaDia, htmlCalendario, mesInicial })`, {});
  const html = c.htmlEscolhaDia({ dias: [{ dia: "2027-03-26", quantidade: 3 }], escolhido: undefined, unidade: ["pedido", "pedidos"], livre: { titulo: "Dia da entrega", mes: "2027-03", destaque: ["2027-03-26"] } });
  assert.match(html, /<strong>Escolher o dia<\/strong>/);
  const dados = JSON.parse(html.match(/data-calendario="([^"]*)"/)[1].replaceAll("&quot;", '"'));
  assert.equal(c.mesInicial(dados, "2026-12-23"), "2027-03");
  assert.equal(c.mesInicial({ ...dados, escolhido: "2027-04-02" }, "2026-12-23"), "2027-04");
  const mes = c.htmlCalendario(dados, "2027-03", "2026-12-23");
  assert.equal(mes.match(/data-dia="2027-03-/g).length, 31);
  assert.match(mes, /class="destaque" data-dia="2027-03-26" aria-label="sex 26\/03, 3 pedidos">26<b>3<\/b>/);
  assert.match(mes, /data-dia="sem">A combinar</);
  assert.doesNotMatch(mes, /aria-current| disabled/);
});

test("calendário de data passada: até hoje, com atalhos, sem quantidade nem a combinar", () => {
  const c = vm.runInNewContext(`${FONTE}\n({ htmlEscolhaDia, htmlCalendario })`, {});
  const html = c.htmlEscolhaDia({ id: "data-pagamento", escolhido: "2027-03-01", unidade: ["pagamento", "pagamentos"], livre: { titulo: "Data do pagamento", mes: "2027-03", destaque: [], ate: "2027-03-01" } });
  assert.match(html, /id="data-pagamento"[^>]*aria-label="Data do pagamento: Hoje, seg 01\/03"/);
  const dados = JSON.parse(html.match(/data-calendario="([^"]*)"/)[1].replaceAll("&quot;", '"'));
  const mes = c.htmlCalendario(dados, "2027-03", "2027-03-01");
  assert.equal(mes.match(/ disabled data-dia=/g).length, 30);
  assert.match(mes, /data-mes="2027-04"[^>]* disabled/);
  assert.match(mes, /data-dia="2027-02-28">Ontem<.*data-dia="2027-03-01">Hoje</);
  assert.doesNotMatch(mes, /A combinar|quantidade/);
});

test("faixa de teste só em localhost, nunca no site publicado", () => {
  const abrirEm = hostname => {
    const classes = [], document = { title: "Páscoa · Pedidos", documentElement: { classList: { add: c => classes.push(c) } }, addEventListener() {} };
    vm.runInNewContext(FONTE, { location: { hostname }, document, window: { addEventListener() {} } });
    return [classes.join(), document.title];
  };
  for (const h of ["localhost", "127.0.0.1"]) assert.deepEqual(abrirEm(h), ["teste", "TESTE · Páscoa · Pedidos"]);
  for (const h of ["pascoa-dashboard.pages.dev", "localhost.exemplo.com"]) assert.deepEqual(abrirEm(h), ["", "Páscoa · Pedidos"]);
});
