// Tela de entregas: links, estado com fetch simulado e HTML. Dados fictícios.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const fonte = nome => fs.readFileSync(path.join(__dirname, "..", "site", nome), "utf8");
const FONTE = `${fonte("comum.js")}\n${fonte("local.js")}\n${fonte("detalhe.js")}\n${fonte("rotas.js")}`;
const limpo = v => JSON.parse(JSON.stringify(v));

const entrega = (id, extra = {}) => ({
  pedido_id: id, cliente: "Ana Exemplo", telefone: "37900000001", turno: "Tarde", endereco_entrega: "Rua Fictícia 10",
  cidade: "Dores", lat: null, lon: null, ovos: 2, prontos: 1, entregues: 0, faltante_centavos: 4500, observacao: null, ...extra,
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
  assert.equal(busca(entrega(1, { endereco_entrega: 'Rua "A" & B #2' })), 'Rua "A" & B #2, Dores do Indaiá, Minas Gerais');
  assert.equal(busca(entrega(1, { cidade: "Dores" })), "Rua Fictícia 10, Dores do Indaiá, Minas Gerais");
  assert.equal(ctx.linkMapa(entrega(1, { endereco_entrega: null })), null);
  assert.equal(ctx.linkWhatsApp("37900000001"), "https://wa.me/5537900000001");
  assert.equal(ctx.linkWhatsApp(null), null);
  assert.equal(ctx.linkWhatsApp("123"), null);
});

test("cartão com o básico, que abre os detalhes; mapa sem botão de abrir", async () => {
  const a = await aberto(rota([entrega(1), entrega(2, { turno: null, telefone: null, endereco_entrega: null, faltante_centavos: -100 })]));
  const html = a.html();
  for (const t of [/Rua Fictícia 10, Dores/, /aria-label="2 ovos"[^>]*>2</, />Tarde</, /Falta R\$\s45,00/, /id="entrega-1"[^>]*data-acao="detalhe" data-id="1"/,
    /Turno a combinar/, /Endereço a combinar/, />Pago</, /a receber R\$\s45,00/, /data-menu="rotas"/]) assert.match(html, t);
  assert.doesNotMatch(html, /90000-0001|wa\.me|data-acao="(entregar|mapa)"/, "contato e Entregue ficam nos detalhes");
  a.e.mapa.erro = "O mapa não carregou.";
  assert.match(a.html(), /data-acao="mapa">Tentar de novo/);
  assert.match(html, /2 entregas sem local no mapa/);
});

test("mapa só com coordenadas; mesmo lugar divide o ponto", async () => {
  const lista = [entrega(1, { lat: -10, lon: -20 }), entrega(2), entrega(3, { lat: -10, lon: -20 }), entrega(4, { lat: 0, lon: 0 })];
  const a = await aberto(rota(lista));
  assert.deepEqual(limpo(a.ctx.pontosDoMapa(lista)).map(p => p.entregas.map(x => x.pedido_id)), [[1, 3], [4]]);
});

test("mesma casa: decide o endereço escrito, com folga na posição; vizinho nunca se junta", () => {
  const { ctx } = ambiente();
  const grupos = l => limpo(ctx.pontosDoMapa(l)).map(p => p.entregas.map(x => x.pedido_id));
  const em = (id, metros, extra) => entrega(id, { lat: -10 + metros / 111320, lon: -20, ...extra });
  assert.deepEqual(grupos([em(1, 0), em(2, 30, { endereco_entrega: "rua ficticia, 10" })]), [[1, 2]], "clique torto");
  assert.deepEqual(grupos([em(1, 0), em(2, 3, { endereco_entrega: "Rua Fictícia 12" })]), [[1], [2]], "vizinho colado");
  assert.deepEqual(grupos([em(1, 0), em(2, 3, { cidade: "Divinópolis" })]), [[1], [2]], "outra cidade");
  assert.deepEqual(grupos([em(1, 0), em(2, 400)]), [[1], [2]], "longe: um dos locais está errado");
  const semNumero = { endereco_entrega: "Rua Fictícia" };
  assert.deepEqual(grupos([em(1, 0, semNumero), em(2, 30, semNumero)]), [[1], [2]], "sem número não dá para saber");
  assert.equal(ctx.ovosPorEntregar([entrega(1, { ovos: 3, entregues: 1 }), entrega(2)]), 4);
});

test("os endereços não saem do site: nenhuma busca em outros serviços", async () => {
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

test("desfazer pelos detalhes: pergunta antes; volta a feito ou, logo depois de entregar, ao que era", async () => {
  const antigo = [pedido(1, ["entregue", "entregue"])];
  const a = await aberto(rota([entrega(1, { entregues: 2 })]), antigo);
  await a.ent.desfazerEntrega(1);
  assert.match(a.perguntas[0], /Desfazer a entrega/);
  assert.deepEqual(antigo[0].itens.map(i => i.status), ["feito", "feito"]);
  assert.doesNotMatch(a.html(), /✓ Entregue/);

  const recente = [pedido(1, ["a_fazer", "entregue"])];
  const b = await aberto(rota([entrega(1)]), recente);
  await b.ent.entregar(1);
  await b.ent.desfazerEntrega(1);
  assert.deepEqual(recente[0].itens.map(i => i.status), ["a_fazer", "feito"]);
  assert.equal(b.e.desfazer, null);

  const c = await aberto(rota([entrega(1, { entregues: 1 })]), [pedido(1, ["entregue"])], { confirmar: () => false });
  await c.ent.desfazerEntrega(1);
  assert.ok(!c.chamadas.some(n => n.startsWith("PATCH")));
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
  assert.match(a.html(), /✓ Entregue/);
});

test("status mudou no meio da entrega: não sobrescreve, relê e avisa", async () => {
  const dados = [pedido(1, ["feito", "feito"])];
  const a = await aberto(rota([entrega(1)]), dados, { antes: n => { if (n === "PATCH itens/11") dados[0].itens[1].status = "a_fazer"; } });
  await a.ent.entregar(1);
  assert.deepEqual(dados[0].itens.map(i => i.status), ["entregue", "a_fazer"]);
  assert.equal(a.chamadas.at(-1), "GET pedidos/1");
  assert.match(a.html(), /O status já tinha mudado/);
  assert.match(a.html(), /aria-label="1 ovo"[^>]*>1<[\s\S]*"ent-balao-ovos">1 já entregue/);
});

test("queda no meio não mostra como entregue", async () => {
  const a = await aberto(rota([entrega(1)]), [pedido(1, ["feito", "feito"])], { antes: n => (n === "PATCH itens/11" ? "caiu" : null) });
  await a.ent.entregar(1);
  const html = a.html();
  assert.doesNotMatch(html, /✓ Entregue/);
  assert.match(html, /"ent-balao-ovos">1 já entregue/);
  assert.match(html, /Sem confirmação\. Tente de novo/);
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

test("cartão mostra a quantidade de ovos e, separado, o número do pedido", async () => {
  const a = ambiente(rota([entrega(1, { numero: 37, ovos: 3 }), entrega(2, { numero: 71, ovos: 1 })]));
  await a.ent.carregar();
  const html = a.html();
  assert.deepEqual([...html.matchAll(/ent-numero [^>]*>(\d+)</g)].map(m => m[1]), ["3", "1"]);
  assert.deepEqual([...html.matchAll(/numero-pedido"[^>]*>(\d+)</g)].map(m => m[1]), ["37", "71"]);
});

test("pin do mapa: número escapado, casinha só na origem", () => {
  const { ctx } = ambiente();
  assert.match(ctx.htmlPino("2·4", "turno-manha"), /turno-manha.*<b>2·4<\/b>/);
  assert.match(ctx.htmlPino("10·12"), /<b class="longo">/);
  assert.match(ctx.htmlPino("<i>"), /&lt;i&gt;/);
  const casa = ctx.htmlPino("casa", "origem");
  assert.match(casa, /ent-pino-casa/);
  assert.doesNotMatch(casa, /<b/);
});

test("balão do pin: nome, ovos e endereço, escapados; valor só quando falta receber", () => {
  const { ctx } = ambiente();
  const h = ctx.htmlBalao([entrega(1, { numero: 87, cliente: "<b>Ana", endereco_entrega: "Rua <i>1" }), entrega(2, { faltante_centavos: 0, ovos: 1, entregues: 1 })]);
  assert.match(h, /&lt;b&gt;Ana[\s\S]*>87<[\s\S]*Rua &lt;i&gt;1, Dores[\s\S]*2\sovos\s· Tarde[\s\S]*Falta R\$\s45,00[\s\S]*1\sovo\s· Tarde[\s\S]*✓ Entregue[\s\S]*Pago/);
  assert.equal(h.match(/Falta R/g).length, 1);
  assert.doesNotMatch(h, /<i>|37900000001/);
});

test("detalhes do pedido: tudo escapado, com Entregue e o local", async () => {
  const mau = "<img src=x>";
  const p = { id: 1, numero: 87, temporada: 2031, cliente: { id: 1, nome: mau, telefone: "37900000001" }, dia_entrega: "2031-04-11", turno: "Tarde", endereco_entrega: "Rua Fictícia 10",
    cidade: "Dores", observacao: mau, total_centavos: 16000, pago_centavos: 8000, faltante_centavos: 8000,
    pagamentos: [["Pix", 3000], ["<b>", 2000], ["Pix", 1000], [null, 2000]].map(([metodo, valor_centavos]) => ({ metodo, valor_centavos })), itens: [
      { id: 1, tipo_ovo: "Colher", chocolate_id: 1, casca_id: 1, recheio_id: 1, recheio2_id: 2, docinho_id: null, infantil: 1, status: "a_fazer", observacao: mau },
      { id: 2, tipo_ovo: "Trufado", chocolate_id: 1, casca_id: null, recheio_id: 9, recheio2_id: null, docinho_id: 1, infantil: 0, status: "entregue", observacao: null }] };
  const nomes = { temporada: 2031, chocolates: [{ id: 1, nome: "Blend" }], cascas: [{ id: 1, nome: "Lisa" }], docinhos: [{ id: 1, nome: "Coco" }],
    recheios: [{ id: 1, nome: "Doce A" }, { id: 2, nome: "Doce B" }], inativos: { recheios: [{ id: 9, nome: "Antigo" }] } };
  const a = await aberto(nome => (nome.startsWith("GET catalogo") ? nomes : rota([entrega(1, { lat: -10, lon: -20 })])), [p]);
  a.chamadas.length = 0;
  const { pedido: lido, catalogo } = await a.ent.lerDetalhe(1);
  await a.ent.lerDetalhe(1);
  assert.deepEqual(a.chamadas, ["GET pedidos/1", "GET catalogo?temporada=2031", "GET pedidos/1"], "catálogo lido uma vez");

  const h = a.ctx.htmlDetalhe(a.e.rota.entregas[0], lido, catalogo);
  for (const t of [/2 ovos/, /½ Doce A \+ ½ Doce B/, /infantil/, /A fazer/, /Trufado · Antigo/, /docinho: Coco/, /Rua Fictícia 10, Dores/, /R\$\s160,00/, /Falta receber<\/span><span>R\$\s80,00/,
    /<a class="ent-telefone" href="https:\/\/wa\.me\/5537900000001/, /\/cadastro\?pedido=1/]) assert.match(h, t);
  assert.match(h, /Pago · Pix<\/span><span>R\$\s40,00[\s\S]*Pago · &lt;b&gt;<[\s\S]*Pago · tipo não informado<\/span><span>R\$\s20,00/);
  assert.match(a.ctx.htmlDetalhe(a.e.rota.entregas[0], { ...lido, pagamentos: [] }, catalogo), /<span>Pago<\/span><span>R\$\s0,00/);
  assert.doesNotMatch(h, /<img|<input/);
  assert.match(h, /data-acao="local" data-id="1" aria-label="Corrigir local"[\s\S]*data-acao="entregar" data-id="1"/);
  assert.doesNotMatch(h, /tel:|google\.com\/maps|verNoMapa/);
  const mudou = a.ctx.htmlDetalhe(a.e.rota.entregas[0], { ...lido, endereco_entrega: "Rua Nova 5", faltante_centavos: 0 }, catalogo);
  assert.match(mudou, /aria-label="Marcar local"/, "endereço mudou: a posição antiga não vale");
  assert.match(mudou, /Tudo pago/);
  const pronto = a.ctx.htmlDetalhe(a.e.rota.entregas[0], { ...lido, itens: lido.itens.map(i => ({ ...i, status: "entregue" })) }, catalogo);
  assert.match(pronto, /data-acao="desfazerEntrega" data-id="1"[\s\S]*✓ Entregue/);
  assert.doesNotMatch(pronto, /data-acao="entregar"/);
});
