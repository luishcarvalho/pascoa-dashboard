// Tela de entregas: links, estado com fetch simulado e HTML. Dados fictícios.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const fonte = nome => fs.readFileSync(path.join(__dirname, "..", "site", nome), "utf8");
const FONTE = `${fonte("comum.js")}\n${fonte("rotas.js")}`;
const limpo = v => JSON.parse(JSON.stringify(v));

const entrega = (id, extra = {}) => ({
  pedido_id: id, cliente: "Ana Exemplo", telefone: "37900000001", turno: "Tarde", endereco_entrega: "Rua Fictícia 10",
  cidade: "Cidade Teste", lat: null, lon: null, ovos: 2, prontos: 1, entregues: 0, faltante_centavos: 4500, observacao: null, ...extra,
});
const rota = (entregas, extra = {}) => ({
  temporada: 2031, dia: "2031-04-11", dias: [{ dia: "2031-04-11", entregas: entregas.length }, { dia: null, entregas: 1 }], origem: null, entregas, ...extra,
});
const pedido = (id, status, faltante = 4500) => ({
  id, cliente: { id: 1, nome: "Ana Exemplo", telefone: null }, faltante_centavos: faltante,
  itens: status.map((s, n) => ({ id: id * 10 + n, status: s })),
});

function ambiente(resposta, pedidos = [], { antes = () => null, confirmar = () => true, ...opcoes } = {}) {
  const chamadas = [], perguntas = [];
  const ctx = vm.createContext({
    console: { error() {} }, setTimeout, clearTimeout, AbortController,
    fetch: async (url, { method, body }) => {
      const nome = `${method} ${url.replace("/api/", "")}`, id = Number(url.split("/").pop());
      chamadas.push(nome);
      const falha = await antes(nome);
      if (falha === "caiu") throw new TypeError("Failed to fetch");
      if (falha === "login") return { type: "opaqueredirect", status: 0, ok: false };
      let r = resposta;
      if (typeof r === "function") r = r(nome);
      if (method === "PATCH") {
        const p = pedidos.find(x => x.itens.some(i => i.id === id));
        const item = p.itens.find(i => i.id === id), corpo = JSON.parse(body);
        if (![undefined, item.status].includes(corpo.status_anterior) && item.status !== corpo.status) {
          return { status: 409, ok: false, json: async () => ({ erro: { codigo: "versao_desatualizada", mensagem: "Erro 409" } }) };
        }
        item.status = corpo.status;
        r = { pedido: p };
      } else if (nome.startsWith("GET pedidos/")) r = { pedido: pedidos.find(p => p.id === id) };
      r = limpo(r);
      return { status: 200, ok: true, json: async () => r };
    },
  });
  vm.runInContext(FONTE, ctx);
  ctx.opcoes = { limiteMs: 1000, confirmar: m => { perguntas.push(m); return confirmar(m); }, ...opcoes };
  const ent = vm.runInContext("criarEntregas(opcoes)", ctx);
  const e = ent.estado;
  return { ctx, ent, e, chamadas, perguntas, html: () => ctx.htmlCabecalho(e) + ctx.htmlTopo(e) + ctx.htmlLista(e) + ctx.htmlBarra(e) };
}
async function aberto(...args) {
  const a = ambiente(...args);
  await a.ent.carregar();
  return a;
}

test("link do mapa usa coordenadas ou endereço codificado; WhatsApp só com telefone válido", () => {
  const { ctx } = ambiente();
  const busca = x => new URL(ctx.linkMapa(x)).searchParams.get("query");
  assert.equal(busca(entrega(1, { lat: -10.5, lon: -20 })), "-10.5,-20");
  assert.equal(busca(entrega(1, { endereco_entrega: 'Rua "A" & B #2' })), 'Rua "A" & B #2, Cidade Teste, Minas Gerais');
  assert.equal(busca(entrega(1, { cidade: "Dores" })), "Rua Fictícia 10, Dores do Indaiá, Minas Gerais");
  assert.equal(ctx.linkMapa(entrega(1, { endereco_entrega: null })), null);
  assert.equal(ctx.linkWhatsApp("37900000001"), "https://wa.me/5537900000001");
  assert.equal(ctx.linkWhatsApp(null), null);
  assert.equal(ctx.linkWhatsApp("123"), null);
});

test("cartão com tudo o que a entrega precisa", async () => {
  const a = await aberto(rota([entrega(1), entrega(2, { turno: null, telefone: null, endereco_entrega: null, faltante_centavos: -100 })]));
  const html = a.html();
  for (const t of [/Rua Fictícia 10/, /Cidade Teste/, /\(37\) 90000-0001/, /1 de 2 ovos prontos/, /Falta R\$\s45,00/, /Abrir no mapa/, /wa\.me\/5537900000001/,
    /Turno a combinar/, /Endereço a combinar/, /Sem telefone/, />Pago</, /href="\/cadastro\?pedido=1"/, /a receber R\$\s45,00/, /data-menu="rotas"/]) assert.match(html, t);
  assert.equal(html.match(/wa\.me/g).length, 1);
  assert.doesNotMatch(html, /Ver todas no mapa/);
});

test("mapa só com coordenadas; mesmo lugar divide o ponto", async () => {
  const lista = [entrega(1, { lat: -10, lon: -20 }), entrega(2), entrega(3, { lat: -10, lon: -20 }), entrega(4, { lat: 0, lon: 0 })];
  const a = await aberto(rota(lista));
  assert.match(a.html(), /Ver todas no mapa/);
  assert.deepEqual(limpo(a.ctx.pontosDoMapa(lista)).map(p => p.numeros), [[1, 3], [4]]);
});

test("nada externo sai sem toque: a página não inclui o Leaflet nem consulta outros serviços", async () => {
  assert.doesNotMatch(fonte("rotas.html"), /leaflet|unpkg|auth\.js/i);
  assert.doesNotMatch(fonte("rotas.js"), /nominatim|geocod|workers\.dev|api\.github|dist\/data/i);
  const a = await aberto(rota([entrega(1, { lat: -10, lon: -20 })]));
  assert.deepEqual(a.chamadas, ["GET rotas"]);
});

test("entregue: avisa do faltante, grava todos os ovos e desfaz", async () => {
  const dados = [pedido(1, ["a_fazer", "feito", "entregue"])];
  const a = await aberto(rota([entrega(1)]), dados);
  await a.ent.entregar(1);
  assert.match(a.perguntas[0], /Falta receber R\$\s45,00/);
  assert.deepEqual(dados[0].itens.map(i => i.status), ["entregue", "entregue", "entregue"]);
  assert.match(a.html(), /✓ Entregue/);
  assert.match(a.html(), /Nenhuma entrega por fazer/);
  await a.ent.desfazer();
  assert.deepEqual(dados[0].itens.map(i => i.status), ["a_fazer", "feito", "entregue"]);
  assert.doesNotMatch(a.html(), /✓ Entregue/);
});

test("recusar o aviso não grava; pago e pronto não pergunta", async () => {
  const a = await aberto(rota([entrega(1)]), [pedido(1, ["feito"])], { confirmar: () => false });
  await a.ent.entregar(1);
  assert.ok(!a.chamadas.some(c => c.startsWith("PATCH")));
  const b = await aberto(rota([entrega(1)]), [pedido(1, ["feito"], 0)]);
  await b.ent.entregar(1);
  assert.equal(b.perguntas.length, 0);
  assert.ok(b.chamadas.includes("PATCH itens/10"));
});

test("toque duplo em Entregue: um envio e uma pergunta só", async () => {
  const a = await aberto(rota([entrega(1)]), [pedido(1, ["feito"])]);
  await Promise.all([a.ent.entregar(1), a.ent.entregar(1)]);
  assert.deepEqual(a.chamadas.slice(1), ["GET pedidos/1", "PATCH itens/10"]);
  assert.equal(a.perguntas.length, 1);
  assert.doesNotMatch(a.html(), /data-acao="entregar"/);
});

test("status mudou no meio da entrega: não sobrescreve, relê e avisa", async () => {
  const dados = [pedido(1, ["feito", "feito"])];
  const a = await aberto(rota([entrega(1)]), dados, { antes: n => { if (n === "PATCH itens/11") dados[0].itens[1].status = "a_fazer"; } });
  await a.ent.entregar(1);
  assert.deepEqual(dados[0].itens.map(i => i.status), ["entregue", "a_fazer"]);
  assert.equal(a.chamadas.at(-1), "GET pedidos/1");
  assert.match(a.html(), /O status já tinha mudado/);
  assert.match(a.html(), /1 de 2 ovos prontos/);
});

test("queda no meio não mostra como entregue", async () => {
  const a = await aberto(rota([entrega(1)]), [pedido(1, ["feito", "feito"])], { antes: n => (n === "PATCH itens/11" ? "caiu" : null) });
  await a.ent.entregar(1);
  const html = a.html();
  assert.doesNotMatch(html, /✓ Entregue/);
  assert.match(html, /1 ovo já entregue/);
  assert.match(html, /Sem confirmação\. Toque de novo/);
  assert.match(html, /entregue \(1 de 2 ovos\)/);
});

test("trocar de dia: pede o dia à API e, se falhar, continua no anterior", async () => {
  let falha = null;
  const a = await aberto(nome => rota([entrega(1)], nome.endsWith("dia=sem") ? { dia: null } : {}), [], { antes: () => falha });
  await a.ent.carregar(null);
  assert.equal(a.chamadas.at(-1), "GET rotas?dia=sem");
  assert.equal(a.e.rota.dia, null);
  await a.ent.carregar(); // atualizar mantém o dia
  assert.equal(a.chamadas.at(-1), "GET rotas?dia=sem");
  falha = "caiu";
  await a.ent.carregar("2031-04-11");
  assert.equal(a.e.rota.dia, null);
  assert.match(a.html(), /Sem conexão/);
  assert.match(a.html(), /Ana Exemplo/);
});

test("login expirado oferece entrar de novo", async () => {
  const a = await aberto(rota([]), [], { antes: () => "login" });
  assert.match(a.html(), /data-acao="entrar"/);
});

test("dados maliciosos são escapados e não mudam a estrutura", async () => {
  const ATAQUE = `<img src=x onerror="alert('x')"> & Cia`;
  const montar = t => rota([entrega(1, { cliente: t, telefone: t, turno: t, endereco_entrega: t, cidade: t, observacao: t })]);
  const normal = (await aberto(montar("Texto fictício"))).html(), hostil = (await aberto(montar(ATAQUE))).html();
  const nomes = html => html.match(/<\/?[a-z0-9]+/g);
  assert.deepEqual(nomes(hostil), nomes(normal));
  assert.doesNotMatch(hostil, /<img|&amp;lt;/);
});

test("cartão mostra a ordem da parada e, separado, o número do pedido", async () => {
  const a = ambiente(rota([entrega(1, { numero: 37 }), entrega(2, { numero: 71 })]));
  await a.ent.carregar();
  const html = a.html();
  assert.deepEqual([...html.matchAll(/ent-numero">(\d+)</g)].map(m => m[1]), ["1", "2"]);
  assert.deepEqual([...html.matchAll(/numero-pedido"[^>]*>(\d+)</g)].map(m => m[1]), ["37", "71"]);
});
