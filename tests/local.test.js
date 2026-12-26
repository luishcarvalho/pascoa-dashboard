// Marcar local: texto colado, gravação e filtro por turno. Dados fictícios.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const FONTE = ["comum.js", "local.js", "detalhe.js", "rotas.js"].map(n => fs.readFileSync(path.join(__dirname, "..", "site", n), "utf8")).join("\n");
const limpo = v => JSON.parse(JSON.stringify(v));
const entrega = (id, extra = {}) => ({ pedido_id: id, numero: id, cliente: `Cliente ${id}`, telefone: null, turno: "Tarde", endereco_entrega: "Rua Fictícia 10",
  cidade: "Dores", lat: null, lon: null, ovos: 1, prontos: 1, entregues: 0, faltante_centavos: 0, observacao: null, ...extra });

async function aberto(entregas, responder = () => ({})) {
  const chamadas = [];
  const ctx = vm.createContext({ console: { error() {} }, setTimeout, clearTimeout, AbortController,
    fetch: async (url, { method, body }) => {
      const rota = `${method} ${url.replace("/api/", "")}`;
      if (rota.startsWith("GET rotas")) return { status: 200, ok: true, json: async () => limpo({ temporada: 2031, dia: "2031-04-11", dias: [], origem: null, entregas }) };
      chamadas.push([rota, JSON.parse(body)]);
      const { status = 200, ...corpo } = responder(rota);
      return { status, ok: status < 400, json: async () => limpo(corpo) };
    } });
  vm.runInContext(FONTE, ctx);
  const ent = vm.runInContext("criarEntregas()", ctx);
  await ent.carregar();
  return { ctx, ent, e: ent.estado, chamadas, html: () => ctx.htmlTopo(ent.estado) + ctx.htmlLista(ent.estado) };
}

test("texto colado: coordenadas, links do Google e localização do WhatsApp", async () => {
  const { ctx } = await aberto([]);
  const casa = { lat: -15.7998, lon: -47.8645 };
  for (const t of [
    "-15.7998, -47.8645", "(-15.7998, -47.8645)", " -15.7998 -47.8645 ",
    "https://www.google.com/maps?q=-15.7998,-47.8645&z=17&hl=pt-BR",
    "Ana: https://maps.google.com/?q=-15.7998%2C-47.8645",
    "https://www.google.com/maps/search/-15.7998,+-47.8645?entry=tts",
    "https://www.google.com/maps/search/?api=1&query=-15.7998%2C-47.8645",
    "https://www.google.com/maps/@-15.7998,-47.8645,3a,75y,90h,90t/data=!3m6!1e1",
    "https://www.google.com/maps/place/Rua+X/@-15.4000,-47.5000,17z/data=!3m1!4b1!4m4!3m3!8m2!3d-15.7998!4d-47.8645",
  ]) assert.deepEqual(limpo(ctx.lerLocal(t)), casa, t);
  const g = ctx.lerLocal(`15°47'59.3"S 47°51'52.2"W`);
  assert.ok(Math.abs(g.lat - casa.lat) < 1e-4 && Math.abs(g.lon - casa.lon) < 1e-4);
});

test("texto colado: link curto vai para a API; sem posição ou fora do Brasil, explica", async () => {
  const { ctx } = await aberto([]);
  assert.deepEqual(limpo(ctx.lerLocal("Olha: https://maps.app.goo.gl/AbC123?g_st=aw")), { link: "https://maps.app.goo.gl/AbC123?g_st=aw" });
  assert.match(ctx.lerLocal("https://maps.app.goo.gl/AbC123", true).erro, /não traz a posição/);
  assert.match(ctx.lerLocal("https://www.google.com/maps?q=Rua+X,+10&ftid=0x1:0x2").erro, /não traz a posição/);
  // Centro da tela não é a casa: errava por centenas de metros sem avisar.
  for (const t of ["https://www.google.com/maps/@-15.7998,-47.8645,17z?entry=ttu", "https://www.google.com/maps/place/Rua+X/@-15.7998,-47.8645,17z", "https://maps.google.com/?ll=-15.7998,-47.8645&z=17",
    "https://www.google.com/maps/@-15.7998,-47.8645,350m/data=!3m1!1e3"]) assert.match(ctx.lerLocal(t).erro, /só mostra a região/, t);
  assert.equal(ctx.lerLocal("https://maps.google.com/?ll=-15.4000,-47.5000&q=-15.7998,-47.8645").lat, -15.7998);
  assert.match(ctx.lerLocal("Rua Fictícia 10").erro, /Não achei/);
  for (const t of ["15.7998, 47.8645", "-47.8645, -15.7998", "48.85, 2.35"]) assert.match(ctx.lerLocal(t).erro, /fora do Brasil/, t);
  assert.equal(ctx.lerLocal("  ").erro, "");
});

test("marcar local: manda o endereço da tela e atualiza todas as entregas do lugar", async () => {
  const a = await aberto([entrega(1), entrega(2), entrega(3, { cidade: "Outra" })], () => ({ lat: -19, lon: -45, pedidos: [1, 2, 99] }));
  assert.equal(a.html().match(/Marcar local<\/button>/g).length, 3);
  assert.equal(await a.ent.marcarLocal(1, { lat: -19, lon: -45 }), null);
  assert.deepEqual(a.chamadas, [["PUT pedidos/1/local", { endereco_entrega: "Rua Fictícia 10", cidade: "Dores", lat: -19, lon: -45 }]]);
  assert.equal(a.html().match(/Marcar local<\/button>/g).length, 1, "só falta o de outra cidade");
  assert.match(a.html(), /1 entrega sem local no mapa/);
  await a.ent.marcarLocal(1, null);
  assert.deepEqual(a.chamadas[1][1].lat, null);
});

test("marcar local: erro volta como mensagem e nada muda na tela", async () => {
  const a = await aberto([entrega(1)], () => ({ status: 409, erro: { codigo: "versao_desatualizada", mensagem: "x" } }));
  assert.match(await a.ent.marcarLocal(1, { lat: -19, lon: -45 }), /mudou em outro aparelho/);
  assert.equal(a.e.rota.entregas[0].lat, null);
  assert.match(await a.ent.marcarLocal(77, null), /saiu da lista/);
});

test("filtro por turno: vale para lista, contas e mapa, sem mudar o número da parada", async () => {
  const a = await aberto([entrega(1, { turno: "Manhã", lat: -19, lon: -45 }), entrega(2, { faltante_centavos: 500 }), entrega(3, { turno: null })]);
  assert.match(a.html(), /id="turno-todos"[^>]*aria-pressed="true"/);
  a.ent.escolherTurno("Tarde");
  const h = a.html();
  assert.match(h, /id="turno-Tarde"[^>]*aria-pressed="true"/);
  assert.deepEqual([...h.matchAll(/ent-numero [\w-]+">(\d+)</g)].map(m => m[1]), ["2"]);
  assert.match(h, /1 entrega por fazer<\/strong> · a receber R\$\s5,00/);
  a.ent.escolherTurno("sem");
  assert.match(a.html(), /Cliente 3/);
  assert.doesNotMatch((await aberto([entrega(1)])).html(), /ent-turnos/, "com um turno só não há o que filtrar");
});

test("pontos: cor do turno que ainda falta entregar; tudo entregue fica apagado", async () => {
  const { ctx } = await aberto([]);
  const p = { lat: -19, lon: -45 };
  const pontos = l => limpo(ctx.pontosDoMapa(l)).map(x => [x.turno, x.entregue, x.numeros]);
  assert.deepEqual(pontos([entrega(1, { ...p, turno: "Manhã", entregues: 1 }), entrega(2, p)]), [["Tarde", false, [1, 2]]]);
  assert.deepEqual(pontos([entrega(1, { ...p, entregues: 1 })]), [["Tarde", true, [1]]]);
});

test("janela: dados escapados e Salvar só com um ponto", async () => {
  const { ctx } = await aberto([]);
  const mau = '<img src=x onerror="a">';
  const h = ctx.htmlLocal({ cliente: mau, endereco: mau, link: "https://www.google.com/maps", ponto: null });
  assert.doesNotMatch(h, /<img/);
  assert.match(h, /data-local="salvar" disabled/);
  assert.doesNotMatch(h, /Tirar do mapa/);
  assert.match(ctx.htmlLocal({ cliente: "A", endereco: "B", link: "x", ponto: { lat: 1, lon: 1 } }), /Tirar do mapa/);
});
