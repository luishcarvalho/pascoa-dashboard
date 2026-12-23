// Tela de produção: funções puras e gravação com fetch simulado conforme docs/api.md. Dados fictícios.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const fonte = nome => fs.readFileSync(path.join(__dirname, "..", "site", nome), "utf8");
const FONTE = `${fonte("comum.js")}\n${fonte("pedidos.js")}`;
const limpo = v => JSON.parse(JSON.stringify(v)); // objetos do vm têm outro protótipo

const ATAQUE = `<img src=x onerror="alert('x')"> & Cia`;
const ESCAPADO = "&lt;img src=x onerror=&quot;alert(&#39;x&#39;)&quot;&gt; &amp; Cia";
const CATALOGO = {
  temporada: 2031, data_pascoa: "2031-04-13", precos: [],
  chocolates: [{ id: 1, nome: "Blend" }], cascas: [{ id: 2, nome: "Oreo" }],
  recheios: [{ id: 1, nome: "Brigadeiro" }, { id: 5, nome: "Maracujá" }], docinhos: [{ id: 2, nome: "Ninho" }],
  inativos: { chocolates: [{ id: 3, nome: "Preto" }], cascas: [], recheios: [], docinhos: [] },
};
const ovo = (id, extra = {}) => ({
  id, tipo_ovo: "Colher", chocolate_id: 1, casca_id: null, recheio_id: 1, recheio2_id: null, docinho_id: null,
  infantil: 0, preco_centavos: 7000, status: "a_fazer", observacao: null, ...extra,
});
const pedido = (id, extra = {}) => ({
  id, temporada: 2031, versao: 1, cliente: { id: 1, nome: "Ana Exemplo", telefone: "37900000001" },
  dia_entrega: "2031-04-11", turno: "Tarde", modalidade: "entrega", endereco_entrega: "Rua Fictícia 10", cidade: "Cidade Teste",
  observacao: null, itens: [ovo(id * 10), ovo(id * 10 + 1, { status: "feito" })], pagamentos: [],
  total_centavos: 14000, pago_centavos: 14000, faltante_centavos: 0, pendencias: [], ...extra,
});

/** API em memória. `antes(rota, corpo)` pode devolver "caiu", "login" ou um status de erro. */
function ambiente(pedidos, { antes = () => null, confirmar = () => true, limiteMs = 1000, ...opcoes } = {}) {
  const chamadas = [], perguntas = [];
  const ctx = vm.createContext({
    console: { error() {} }, setTimeout, clearTimeout,
    fetch: async (url, { method, body }) => {
      const rota = `${method} ${url.replace("/api/", "")}`, corpo = body && JSON.parse(body);
      chamadas.push(corpo ? `${rota} ${corpo.status}` : rota);
      let foto = rota === "GET pedidos" ? limpo({ pedidos }) : null;
      const falha = await antes(rota, corpo);
      if (falha === "caiu") throw new TypeError("Failed to fetch");
      if (falha === "login") return { type: "opaqueredirect", status: 0, ok: false };
      if (falha) return { status: falha, ok: false, json: async () => ({ erro: { codigo: falha === 404 ? "nao_encontrado" : "erro_interno", mensagem: `Erro ${falha}` } }) };
      const id = Number(url.split("/").pop());
      if (rota === "GET catalogo") foto = CATALOGO;
      else if (method === "PATCH") {
        const p = pedidos.find(x => x.itens.some(i => i.id === id));
        p.itens.find(i => i.id === id).status = corpo.status;
        foto = { pedido: p };
      } else if (!foto) foto = { pedido: pedidos.find(x => x.id === id) };
      return { status: 200, ok: true, json: async () => limpo(foto) };
    },
  });
  vm.runInContext(FONTE, ctx);
  ctx.opcoes = { hoje: () => "2031-04-01", limiteMs, confirmar: m => { perguntas.push(m); return confirmar(m); }, ...opcoes };
  const prod = vm.runInContext("criarProducao(opcoes)", ctx);
  const e = prod.estado;
  return {
    ctx, prod, e, chamadas, perguntas, html: () => ctx.htmlTela(e),
    naTela: id => e.pedidos.flatMap(p => p.itens).find(i => i.id === id).status,
    escritas: () => chamadas.filter(c => c.startsWith("PATCH")),
  };
}
async function aberto(pedidos, opcoes) {
  const a = ambiente(pedidos, opcoes);
  await a.prod.carregar();
  return a;
}
const tags = html => html.match(/<[^>]*>/g);

test("dias em ordem, sem dia no fim, e o dia inicial", async () => {
  const lista = [pedido(1, { dia_entrega: null }), pedido(2), pedido(3, { dia_entrega: "2031-04-09" }), pedido(4)];
  const { ctx, e } = await aberto(lista);
  assert.deepEqual(limpo(ctx.listarDias(lista)), [{ dia: "2031-04-09", ovos: 2 }, { dia: "2031-04-11", ovos: 4 }, { dia: null, ovos: 2 }]);
  assert.equal(e.dia, "2031-04-09");
  assert.equal(ctx.diaPadrao(lista, "2031-04-10"), "2031-04-11");
  assert.equal(ctx.diaPadrao(lista, "2031-05-10"), "2031-04-11");
  assert.equal(ctx.diaPadrao([], "2031-05-10"), null);
});

test("agrupa por cidade, turno e modalidade, juntando grafias da mesma cidade", () => {
  const { ctx } = ambiente([]);
  const r = limpo(ctx.agrupar([
    pedido(1, { cidade: null }), pedido(2, { cidade: "Abaeté" }), pedido(3, { cidade: "divinopolis " }), pedido(4, { cidade: "Dores", turno: null }),
    pedido(5, { cidade: "Divinópolis", turno: "Manhã", modalidade: "retirada" }), pedido(6, { cidade: "Dores", modalidade: "retirada" }), pedido(7, { cidade: "Dores" }),
  ]));
  assert.deepEqual(r.map(c => [c.nome, c.total]), [["Dores", 3], ["divinopolis ", 2], ["Abaeté", 1], ["Cidade não informada", 1]]);
  assert.deepEqual(r[0].turnos.map(t => [t.nome, t.grupos.map(g => [g.nome, g.pedidos.map(p => p.id)])]),
    [["Tarde", [["Entrega", [7]], ["Retirada", [6]]]], ["Turno a combinar", [["Entrega", [4]]]]]);
  assert.deepEqual(r[1].turnos.map(t => t.nome), ["Manhã", "Tarde"]);
});

test("descrição completa do ovo, com meio a meio e opção fora do catálogo", () => {
  const { ctx } = ambiente([]);
  assert.deepEqual(limpo(ctx.descreverOvo(ovo(1, { recheio2_id: 5, casca_id: 2, docinho_id: 2, chocolate_id: 3 }), CATALOGO)),
    { principal: "Colher · ½ Brigadeiro + ½ Maracujá", detalhes: "chocolate Preto · casca Oreo · docinho Ninho" });
  assert.deepEqual(limpo(ctx.descreverOvo(ovo(1, { recheio_id: 99, chocolate_id: null }), CATALOGO)),
    { principal: "Colher · Fora do catálogo (nº 99)", detalhes: "chocolate não informado · sem docinho" });
});

test("um toque grava o status, só muda na tela com a resposta e pode ser desfeito", async () => {
  let liberar;
  const a = await aberto([pedido(1)], { antes: rota => (rota.startsWith("PATCH") && !liberar ? new Promise(r => { liberar = r; }) : null) });
  const envio = a.prod.mudarStatus(10, "feito");
  await new Promise(setImmediate);
  assert.equal(a.naTela(10), "a_fazer");
  assert.match(a.html(), /Gravando…/);
  a.prod.mudarStatus(10, "entregue"); // toque repetido enquanto grava
  liberar();
  await envio;
  assert.equal(a.naTela(10), "feito");
  assert.deepEqual(a.escritas(), ["PATCH itens/10 feito"]);
  assert.match(a.html(), /Ana Exemplo: feito/);
  await a.prod.desfazer();
  assert.equal(a.naTela(10), "a_fazer");
  assert.equal(a.e.desfazer, null);
  await a.prod.mudarStatus(10, "a_fazer"); // já está assim
  assert.equal(a.escritas().length, 2);
});

for (const falha of ["caiu", 500, "login"]) {
  test(`falha ao gravar (${falha}) não mostra como feito`, async () => {
    const a = await aberto([pedido(1)], { antes: rota => (rota.startsWith("PATCH") ? falha : null) });
    await a.prod.mudarStatus(10, "feito");
    assert.equal(a.naTela(10), "a_fazer");
    assert.equal(a.e.desfazer, null);
    assert.match(a.html(), /class="prod-falha"/);
    assert.equal(/data-acao="entrar"/.test(a.html()), falha === "login");
  });
}

test("resposta que nunca chega vira falha, e a próxima leitura mostra a verdade", async () => {
  const dados = [pedido(1)];
  const a = await aberto(dados, { limiteMs: 20, antes: rota => {
    if (rota.startsWith("PATCH")) { dados[0].itens[0].status = "feito"; return new Promise(() => {}); }
  } });
  await a.prod.mudarStatus(10, "feito");
  assert.equal(a.naTela(10), "a_fazer");
  assert.match(a.html(), /Sem confirmação de “Feito”/);
  await a.prod.carregar();
  assert.equal(a.naTela(10), "feito");
  assert.doesNotMatch(a.html(), /Sem confirmação/);
});

test("leitura iniciada antes da gravação não traz de volta o status antigo", async () => {
  let segurar = false, liberar;
  const a = await aberto([pedido(1)], { antes: rota => (segurar && rota === "GET pedidos" ? new Promise(r => { liberar = r; }) : null) });
  segurar = true;
  const leitura = a.prod.carregar();
  await new Promise(setImmediate);
  await a.prod.mudarStatus(10, "feito");
  liberar();
  await leitura;
  assert.equal(a.naTela(10), "feito");
});

test("entregar tudo: avisa do faltante com o valor atual, sem impedir, e desfaz", async () => {
  const dados = [pedido(1)];
  const a = await aberto(dados);
  dados[0].faltante_centavos = 4500; // mudou em outro celular
  await a.prod.entregarPedido(1);
  assert.match(a.perguntas[0], /Falta receber R\$\s45,00/);
  assert.match(a.perguntas[0], /1 ovo ainda está como “a fazer”/);
  assert.deepEqual(dados[0].itens.map(i => i.status), ["entregue", "entregue"]);
  await a.prod.desfazer();
  assert.deepEqual(dados[0].itens.map(i => i.status), ["a_fazer", "feito"]);
});

test("entregar tudo: sem pendência não pergunta; recusado não grava", async () => {
  const pronto = await aberto([pedido(1, { itens: [ovo(10, { status: "feito" })] })]);
  await pronto.prod.entregarPedido(1);
  assert.equal(pronto.perguntas.length, 0);
  assert.equal(pronto.naTela(10), "entregue");
  const recusado = await aberto([pedido(1)], { confirmar: () => false });
  await recusado.prod.entregarPedido(1);
  assert.deepEqual(recusado.escritas(), []);
  assert.equal(recusado.e.gravando.size, 0);
});

test("entregar tudo com queda no meio: mostra só o que gravou e continua depois", async () => {
  let cair = true;
  const a = await aberto([pedido(1)], { antes: rota => (cair && rota === "PATCH itens/11" ? "caiu" : null) });
  await a.prod.entregarPedido(1);
  assert.deepEqual([a.naTela(10), a.naTela(11)], ["entregue", "feito"]);
  assert.match(a.html(), /1 ovo entregue/);
  cair = false;
  await a.prod.entregarPedido(1);
  assert.equal(a.naTela(11), "entregue");
  assert.deepEqual(a.escritas().slice(-1), ["PATCH itens/11 entregue"]);
});

test("desfazer não apaga a mudança de outra pessoa", async () => {
  const dados = [pedido(1)];
  const a = await aberto(dados);
  await a.prod.mudarStatus(10, "feito");
  dados[0].itens[0].status = "entregue";
  await a.prod.desfazer();
  assert.equal(dados[0].itens[0].status, "entregue");
  assert.match(a.html(), /Outra pessoa já tinha mudado/);
  await a.prod.mudarStatus(10, "feito");
  dados[0].itens[0].status = "entregue";
  await a.prod.carregar();
  assert.equal(a.e.desfazer, null);
});

test("pedido excluído por outra pessoa: avisa e atualiza a lista", async () => {
  const dados = [pedido(1), pedido(2)];
  const a = await aberto(dados, { antes: rota => (rota === "PATCH itens/10" ? 404 : null) });
  dados.shift();
  await a.prod.mudarStatus(10, "feito");
  assert.deepEqual(limpo(a.e.pedidos.map(p => p.id)), [2]);
  assert.match(a.html(), /excluído por outra pessoa/);
  await a.prod.carregar();
  assert.equal(a.e.aviso, null);
});

test("falha ao atualizar mantém os dados e diz de quando são; na primeira carga, só o erro", async () => {
  let falha = null;
  const a = await aberto([pedido(1)], { antes: () => falha });
  falha = "caiu";
  await a.prod.carregar();
  assert.match(a.html(), /Sem conexão/);
  assert.match(a.html(), /Mostrando os dados de/);
  assert.match(a.html(), /Ana Exemplo/);
  const b = await aberto([pedido(1)], { antes: () => "login" });
  assert.match(b.html(), /Entrar de novo/);
  assert.doesNotMatch(b.html(), /Carregando|id="dia"/);
});

test("contadores e filtro só a fazer", async () => {
  const a = await aberto([pedido(1), pedido(2, { itens: [ovo(20, { status: "entregue" })] })]);
  assert.match(a.html(), /A fazer<\/dt><dd>1<.*Feito<\/dt><dd>1<.*Entregue<\/dt><dd>1</);
  a.prod.alternarFiltro();
  const html = a.html();
  assert.match(html, /id="ovo-10-feito"/);
  assert.doesNotMatch(html, /id="ovo-11-feito"|id="ovo-20-feito"/);
  assert.match(html, /Mais 1 ovo deste pedido/);
  await a.prod.mudarStatus(10, "feito");
  assert.match(a.html(), /Nenhum ovo a fazer neste dia/);
});

test("impressão: cada turno tem dia, cidade e o ano da temporada", async () => {
  const a = await aberto([pedido(1, { observacao: "Observação longa fictícia" }), pedido(2, { turno: "Noite" })]);
  const html = a.html();
  assert.equal(html.match(/prod-cabecalho/g).length, 2);
  assert.equal(html.match(/Pedidos · sex 11\/04<\/strong> Páscoa 2031/g).length, 2);
  assert.match(html, /Observação longa fictícia/);
  assert.doesNotMatch(html, /<details/);
  assert.match(fonte("pedidos.css"), /\.prod-turno \{ break-before: page; \}/);
});

test("dados maliciosos são escapados uma vez e não mudam a estrutura", async () => {
  const montar = t => [pedido(1, {
    cliente: { id: 1, nome: t, telefone: "37900000001" }, endereco_entrega: t, cidade: t, observacao: t,
    itens: [ovo(10, { tipo_ovo: t, observacao: t })],
  })];
  const normal = await aberto(montar("Texto fictício")), hostil = await aberto(montar(ATAQUE));
  await normal.prod.mudarStatus(10, "feito");
  await hostil.prod.mudarStatus(10, "feito");
  const html = hostil.html();
  assert.deepEqual(tags(html), tags(normal.html()));
  // cliente, endereço, 2 cidades, 2 observações, tipo e barra de desfazer
  assert.equal(html.split(ESCAPADO).length - 1, 8);
  assert.doesNotMatch(html, /&amp;lt;|<img/);
});

test("sem senha antiga, deploy ou dist/data; link do cadastro e menu", async () => {
  assert.doesNotMatch(fonte("pedidos.html") + fonte("pedidos.js"), /auth\.js|dispatch|workers\.dev|data\/|Páscoa 20\d\d/i);
  const html = (await aberto([pedido(1)])).html();
  assert.match(html, /href="\/cadastro\?pedido=1"/);
  assert.match(html, /href="\/pedidos" aria-current="page"/);
});
