// Tela de cadastro: funções puras e fluxos com fetch simulado conforme docs/api.md. Dados fictícios.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const fonte = nome => fs.readFileSync(path.join(__dirname, "..", "site", nome), "utf8");
const FONTE = `${fonte("comum.js")}\n${fonte("cadastro.js")}`;
const limpo = v => JSON.parse(JSON.stringify(v)); // objetos do vm têm outro protótipo

const CATALOGO = {
  temporada: 2027, data_pascoa: "2027-03-28",
  chocolates: [{ id: 1, nome: "Blend" }, { id: 2, nome: "Branco" }],
  cascas: [{ id: 1, nome: "Lisa" }, { id: 2, nome: "Oreo" }],
  recheios: [
    { id: 1, nome: "Brigadeiro", faixa: "normal", infantil: 0 }, { id: 3, nome: "Ninho com Nutella", faixa: "premium", infantil: 0 },
    { id: 5, nome: "Maracujá", faixa: "normal", infantil: 0 }, { id: 7, nome: "Kids", faixa: "normal", infantil: 1 },
  ],
  docinhos: [{ id: 1, nome: "Ninho" }, { id: 2, nome: "Brigadeiro" }],
  precos: [
    { tipo_ovo: "Colher", faixa: "normal", preco_centavos: 7000 }, { tipo_ovo: "Colher", faixa: "premium", preco_centavos: 7500 },
    { tipo_ovo: "Trufado", faixa: "normal", preco_centavos: 7500 },
  ],
};
const ANA = { id: 1, nome: "Ana Exemplo", telefone: "37900000001", endereco: "Rua Fictícia 10", cidade: "Dores", observacao: null, versao: 1 };
const HTML = { id: 4, nome: 'Cliente <b>HTML</b> & Cia', telefone: "37900000004", endereco: 'Rua "Aspas" 40', cidade: "Dores", observacao: null, versao: 1 };

function pedidoSalvo(mudancas = {}) {
  const p = {
    id: 10, temporada: 2027, versao: 3, cliente: { id: 1, nome: ANA.nome, telefone: ANA.telefone },
    data_pedido: "2027-02-15", dia_entrega: "2027-03-26", turno: "Tarde", modalidade: "entrega",
    endereco_entrega: "Rua Fictícia 10", cidade: "Dores", taxa_entrega_centavos: 500, observacao: null,
    itens: [
      { id: 100, tipo_ovo: "Colher", chocolate_id: 1, casca_id: null, recheio_id: 1, recheio2_id: null, docinho_id: null, infantil: 0, preco_centavos: 7000, status: "feito", observacao: null },
      { id: 101, tipo_ovo: "Colher", chocolate_id: 3, casca_id: null, recheio_id: 9, recheio2_id: null, docinho_id: 12, infantil: 0, preco_centavos: 6500, status: "a_fazer", observacao: "Sem lactose" },
    ],
    pagamentos: [{ id: 50, valor_centavos: 5000, data: "2027-02-15", metodo: "Pix", observacao: null }],
    pendencias: [], ...mudancas,
  };
  p.total_centavos = p.itens.reduce((s, i) => s + i.preco_centavos, 0) + p.taxa_entrega_centavos;
  p.pago_centavos = p.pagamentos.reduce((s, i) => s + i.valor_centavos, 0);
  p.faltante_centavos = p.total_centavos - p.pago_centavos;
  return p;
}

/** O que a API devolveria para um POST. */
function gravado(corpo, id = 20) {
  const cliente = corpo.cliente ? { id: 9, nome: corpo.cliente.nome, telefone: corpo.cliente.telefone } : { id: 1, nome: ANA.nome, telefone: ANA.telefone };
  const { chave_envio, cliente_id, cliente: _, ...resto } = limpo(corpo);
  return pedidoSalvo({
    ...resto, id, versao: 1, cliente,
    itens: corpo.itens.map((i, n) => ({ ...i, id: 200 + n, status: "a_fazer" })),
    pagamentos: corpo.pagamentos.map((p, n) => ({ ...p, id: 300 + n })),
    pendencias: corpo.dia_entrega ? [] : ["dia_entrega"],
  });
}

const CAIU = Symbol("sem conexão");
const erro = (status, codigo, extra = {}) => ({ status, corpo: { erro: { codigo, mensagem: `Mensagem ${codigo}`, ...extra } } });
const ok = (corpo, status = 200) => ({ status, corpo });

function ambiente(rotas = {}, { guarda = {}, sessao = guarda, relogio = { hoje: "2027-02-20", agora: 1e12 }, confirmar = () => true, limiteMs = 1000 } = {}) {
  const pedidos = [];
  let chaves = 0;
  const armazem = o => ({ getItem: k => o[k] ?? null, setItem: (k, v) => { o[k] = String(v); }, removeItem: k => { delete o[k]; } });
  const ctx = vm.createContext({
    console: { error() {} }, setTimeout, clearTimeout, crypto,
    fetch: async (url, { method, body }) => {
      const chamada = { rota: `${method} ${decodeURIComponent(url.replace("/api/", ""))}`, corpo: body && JSON.parse(body) };
      pedidos.push(chamada);
      let r = rotas[chamada.rota] ?? { "GET sessao": ok({ email: "dev@exemplo.com", pix_chave: "pix@exemplo.com" }), "GET catalogo": ok(CATALOGO), "GET pedidos?temporada=2027": ok({ pedidos: [] }) }[chamada.rota];
      if (Array.isArray(r)) r = r.length > 1 ? r.shift() : r[0];
      if (typeof r === "function") r = await r(chamada.corpo);
      if (r === CAIU) throw new TypeError("Failed to fetch");
      if (r === "login") return { type: "opaqueredirect", status: 0, ok: false };
      assert.ok(r, `rota não simulada: ${chamada.rota}`);
      return { status: r.status, ok: r.status < 400, json: async () => limpo(r.corpo) };
    },
  });
  vm.runInContext(FONTE, ctx);
  ctx.opcoes = { guarda: armazem(guarda), sessao: armazem(sessao), agora: () => relogio.agora, confirmar, chave: () => `chave-${++chaves}`, hoje: () => relogio.hoje, limiteMs, esperaMs: 0 };
  const cad = vm.runInContext("criarCadastro(opcoes)", ctx);
  const html = () => ctx.htmlTela(cad.estado, cad.itemOriginal, cad.estado.tela === "resumo" && cad.rascunhoDoResumo());
  const escritas = () => pedidos.filter(p => !p.rota.startsWith("GET"));
  return { ctx, cad, e: cad.estado, pedidos, escritas, guarda, sessao, relogio, html };
}

/** Pedido novo completo de Ana, pronto para salvar. */
async function preparado(rotas, opcoes) {
  const a = ambiente({ "GET clientes?busca=ana": ok({ clientes: [ANA] }), ...rotas }, opcoes);
  await a.cad.carregarInicio();
  a.cad.novo();
  await a.cad.buscarClientes("ana");
  a.cad.escolherCliente(1);
  for (const [c, v] of [["infantil", 0], ["tipo_ovo", "Colher"], ["chocolate_id", 1], ["casca_id", 1], ["recheio_id", 1]]) a.cad.mudarItem(1, c, v);
  a.cad.semDocinhos(1);
  a.cad.escolher("modalidade", "entrega");
  for (const c of ["dia_entrega", "turno"]) a.cad.escolher(c, null);
  a.cad.escolherPagamento("tipo", null);
  return a;
}

/** Pedido salvo aberto no resumo. */
async function vendo(rotas = {}, opcoes) {
  const a = ambiente({ "GET pedidos/10": ok({ pedido: pedidoSalvo() }), ...rotas }, opcoes);
  await a.cad.carregarInicio();
  await a.cad.abrir(10);
  return a;
}

async function editando(rotas, opcoes) {
  const a = await vendo(rotas, opcoes);
  await a.cad.editar();
  return a;
}

// ── Funções puras ──

test("lerCentavos aceita os formatos digitados, sem erro de ponto flutuante", () => {
  const { ctx } = ambiente();
  const casos = {
    "70": 7000, "70,50": 7050, "70,5": 7050, "70,": 7000, "1.234,56": 123456, "1.234": 123400, "70.50": 7050,
    "R$ 70,00": 7000, " 19,99 ": 1999, "1,15": 115, "4,35": 435, "0": 0, "12.345.67": NaN, "1,234": NaN, "abc": NaN, "-5": NaN,
    "7,5,0": NaN, "99999999": NaN,
  };
  for (const [texto, valor] of Object.entries(casos)) assert.equal(ctx.lerCentavos(texto), valor, texto);
  assert.equal(ctx.lerCentavos("  "), null);
  for (const c of [0, 5, 115, 7050, 123456]) assert.equal(ctx.lerCentavos(ctx.textoCentavos(c)), c);
});

test("semana santa vai de quarta a segunda, inclusive na virada do mês", () => {
  const { ctx } = ambiente();
  assert.deepEqual(limpo(ctx.diasDaSemanaSanta("2027-03-28")), ["2027-03-24", "2027-03-25", "2027-03-26", "2027-03-27", "2027-03-28", "2027-03-29"]);
  assert.equal(ctx.diasDaSemanaSanta("2024-03-31")[5], "2024-04-01");
  assert.equal(ctx.hojeEmSaoPaulo(new Date("2027-02-20T01:00:00Z")), "2027-02-19");
});

test("telefone segue a regra da API", () => {
  const { ctx } = ambiente();
  assert.equal(ctx.normalizarTelefone("+55 (37) 90000-0001"), "37900000001");
  assert.equal(ctx.normalizarTelefone("55900000001"), "55900000001", "DDD 55 não é código do país");
  assert.equal(ctx.telefoneValido("90000-0001"), false);
  assert.equal(ctx.telefoneValido("37900000001 casa"), false);
  assert.equal(ctx.termoDeBusca("+55 37 90000-0001"), "37900000001");
  assert.equal(ctx.termoDeBusca(" José "), "José");
});

test("máscara do telefone: 8 ou 9 dígitos com DDD, digitado ou colado", () => {
  const { ctx } = ambiente();
  const digitar = texto => [...texto].reduce((campo, letra) => ctx.mascaraTelefone(campo + letra, campo), "");
  assert.equal(digitar("37"), "(37");
  assert.equal(digitar("3790000001"), "(37) 9000-0001");
  assert.equal(digitar("37900000001"), "(37) 90000-0001");
  assert.equal(digitar("379000000019"), "(37) 90000-0001", "o 12º dígito não entra");
  assert.equal(digitar("559000000019"), "(55) 90000-0001", "nem quando o DDD é 55");
  assert.equal(digitar("+5537900000001"), "(37) 90000-0001");
  assert.equal(digitar("37abc9"), "(37) 9");
  assert.equal(ctx.mascaraTelefone("+55 37 90000-0001"), "(37) 90000-0001");
  assert.equal(ctx.mascaraTelefone("5537900000001"), "(37) 90000-0001");
  assert.equal(ctx.mascaraTelefone("(37) 9000-", "(37) 9000-0"), "(37) 9000", "apagar não trava no hífen");
  assert.equal(ctx.mascaraTelefone(""), "");
  const dois = "37 90000-0001 / 37 90000-0002";
  assert.equal(ctx.mascaraTelefone(dois), dois, "colar dois números não corta em silêncio");
  assert.equal(ctx.telefoneValido(dois), false);
});

test("preço sugerido: tabela, meio a meio premium e recheio fora do catálogo", () => {
  const { ctx } = ambiente();
  const s = (tipo_ovo, recheio_id, recheio2_id = null) => ctx.sugerirPreco({ tipo_ovo, recheio_id, recheio2_id }, CATALOGO);
  assert.equal(s("Colher", 1), 7000);
  assert.equal(s("Colher", 1, 5), 7000);
  assert.equal(s("Colher", 1, 3), 7500);
  assert.equal(s("Colher", 3, 1), 7500);
  assert.equal(s("Colher", 9), null, "faixa desconhecida");
  assert.equal(s("Colher", 9, 3), 7500, "a outra metade já define premium");
  assert.equal(s("Trufado", 3), null, "sem preço na tabela");
  assert.equal(s(null, 1), null);
});

test("texto e link do WhatsApp", () => {
  const { ctx } = ambiente();
  const p = pedidoSalvo({ dia_entrega: null, turno: null, pendencias: ["dia_entrega", "turno"] });
  p.itens[0].recheio2_id = 3;
  const t = ctx.textoWhatsApp(p, CATALOGO, "pix@exemplo.com");
  for (const trecho of ["Oi, Ana!", "meio Brigadeiro e meio Ninho com Nutella: R$ 70,00", "Dia: a combinar", "Turno: a combinar",
    "Entrega: Rua Fictícia 10, Dores", "Taxa de entrega: R$ 5,00", "Total: R$ 140,00", "Pago: R$ 50,00", "Falta: R$ 90,00",
    "Chave Pix: pix@exemplo.com", "Ainda falta combinar: dia, turno"]) assert.ok(t.includes(trecho), trecho);
  const comNumero = ctx.textoWhatsApp({ ...p, id: 987, numero: 12 }, CATALOGO, null);
  assert.match(comNumero, /pedido de Páscoa:\n\n🧾 Pedido 12\n🥚 1\. Ovo/);
  assert.ok(!comNumero.includes("987"), "id interno não vai para o cliente");
  assert.ok(!ctx.textoWhatsApp({ ...p, numero: null }, CATALOGO, null).includes("🧾"));
  assert.ok(!ctx.textoWhatsApp(p, CATALOGO, null).includes("Pix"));
  assert.ok(!ctx.textoWhatsApp({ ...p, observacao: "Anotação interna" }, CATALOGO, null).includes("Anotação interna"));
  p.faltante_centavos = 0;
  assert.ok(!ctx.textoWhatsApp(p, CATALOGO, "pix@exemplo.com").includes("Chave Pix"));
  assert.equal(ctx.linkWhatsApp("37900000001", "a & b\nç"), "https://wa.me/5537900000001?text=a%20%26%20b%0A%C3%A7");
  const emojis = ctx.linkWhatsApp("37900000001", ctx.textoWhatsApp(p, CATALOGO, null));
  assert.ok(decodeURIComponent(emojis).includes("🥚 1. Ovo"), "o emoji chega inteiro ao link");
  assert.equal(ctx.linkWhatsApp(null, "x"), null);
});

test("filtro da lista ignora acento e aceita pedido sem cliente", () => {
  const { ctx } = ambiente();
  const lista = [pedidoSalvo({ cliente: { nome: "José Teste" } }), pedidoSalvo({ cliente: null, pendencias: ["turno"] })];
  assert.equal(ctx.filtrarPedidos(lista, "jose", false).length, 1);
  assert.equal(ctx.filtrarPedidos(lista, "", true).length, 1);
  const numerados = [{ numero: 1, pendencias: [] }, { numero: 12, pendencias: [] }];
  for (const busca of ["12", "nº 12", "Nº12", "#12", " n 12 "]) assert.equal(ctx.filtrarPedidos(numerados, busca, false)[0]?.numero, 12, busca);
  assert.equal(ctx.filtrarPedidos(numerados, "1", false).length, 1);
  assert.equal(ctx.filtrarPedidos(lista, "jose", true).length, 0);
});

// ── Pedido novo ──

test("cliente conhecido: corpo do POST e limpeza do rascunho", async () => {
  const a = await preparado({ "POST pedidos": c => ok({ pedido: gravado(c) }, 201) });
  a.cad.escolher("dia_entrega", "2027-03-26");
  a.cad.escolher("turno", "Manhã");
  a.cad.escolherPagamento("tipo", "sinal"); a.cad.escolherPagamento("metodo", "Pix");
  a.cad.digitar("pagamento.valor", "35");
  assert.ok(a.guarda.cadastro_rascunho.includes("chave-1"));
  await a.cad.salvar();
  assert.deepEqual(a.escritas()[0].corpo, {
    chave_envio: "chave-1", temporada: 2027, cliente_id: 1, dia_entrega: "2027-03-26", turno: "Manhã", modalidade: "entrega",
    endereco_entrega: "Rua Fictícia 10", cidade: "Dores", taxa_entrega_centavos: 0, observacao: null,
    itens: [{ tipo_ovo: "Colher", chocolate_id: 1, casca_id: 1, recheio_id: 1, recheio2_id: null, docinhos: {}, infantil: 0, preco_centavos: 7000, observacao: null }],
    pagamentos: [{ valor_centavos: 3500, data: "2027-02-20", metodo: "Pix", observacao: null }],
  });
  assert.equal(a.e.tela, "salvo");
  assert.equal(a.guarda.cadastro_rascunho, undefined);
  assert.match(a.html(), /href="https:\/\/wa\.me\/5537900000001\?text=/);
  a.cad.novo();
  assert.equal(a.e.form.chave_envio, "chave-2");
});

test("cliente novo: endereço acompanha até ser editado, e sem telefone oferece copiar", async () => {
  const a = await preparado({ "POST pedidos": c => ok({ pedido: gravado(c) }, 201) });
  a.cad.trocarCliente();
  await a.cad.buscarClientes("b");
  a.e.form.busca = "Bia Fictícia";
  a.cad.clienteNovo();
  assert.equal(a.e.form.cliente_novo.nome, "Bia Fictícia");
  a.cad.digitar("cliente_novo.endereco", "Rua Nova 1");
  assert.equal(a.e.form.endereco, "Rua Nova 1");
  a.cad.digitar("endereco", "Rua do Trabalho 2");
  a.cad.digitar("cliente_novo.endereco", "Rua Nova 3");
  a.cad.escolherCidade("cidade", "Dores");
  await a.cad.salvar();
  const { corpo } = a.escritas()[0];
  assert.deepEqual(corpo.cliente, { nome: "Bia Fictícia", telefone: null, endereco: "Rua Nova 3", cidade: null });
  assert.ok(!("cliente_id" in corpo));
  assert.equal(corpo.endereco_entrega, "Rua do Trabalho 2");
  assert.ok(!a.html().includes("wa.me"));
  assert.ok(a.html().includes("Copiar texto"));
});

test("entrega sem cidade não salva; retirada e entrega antiga sem cidade, sim", async () => {
  const a = await preparado({ "POST pedidos": c => ok({ pedido: gravado(c) }, 201) });
  a.cad.escolherCidade("cidade", "Dores"); // já era a escolhida: tira
  await a.cad.salvar();
  assert.deepEqual([a.escritas().length, a.e.campos.cidade], [0, "Escolha a cidade."]);
  assert.match(a.html(), /Escolha a cidade\./);
  a.cad.escolher("modalidade", "retirada");
  await a.cad.salvar();
  assert.equal(a.escritas().length, 1);
  const semCidade = pedidoSalvo({ cidade: null });
  const b = await editando({ "GET pedidos/10": ok({ pedido: semCidade }), "PATCH pedidos/10": ok({ pedido: { ...semCidade, versao: 4 } }) });
  b.cad.digitar("observacao", "x");
  await b.cad.salvar();
  assert.equal(b.escritas().length, 1);
});

test("retirada não envia endereço nem taxa escondidos", async () => {
  const a = await preparado({ "POST pedidos": c => ok({ pedido: gravado(c) }, 201) });
  a.cad.digitar("taxa", "10");
  a.cad.escolher("modalidade", "retirada");
  await a.cad.salvar();
  assert.equal(a.escritas()[0].corpo.endereco_entrega, null);
  assert.equal(a.escritas()[0].corpo.taxa_entrega_centavos, 0);
});

test("validação local marca os campos e não chama a API", async () => {
  const a = ambiente();
  await a.cad.carregarInicio();
  a.cad.novo();
  a.cad.mudarItem(1, "meio", true);
  await a.cad.salvar();
  assert.deepEqual(Object.keys(a.e.campos).sort(), ["cliente_id", "dia_entrega", "itens.0.casca_id", "itens.0.chocolate_id", "itens.0.docinhos", "itens.0.infantil", "itens.0.preco_centavos", "itens.0.recheio_id", "itens.0.tipo_ovo", "modalidade", "pagamento", "turno"]);
  assert.equal(a.escritas().length, 0);
  assert.match(a.html(), /data-erro="itens\.0\.recheio_id">Escolha 2 recheios\./);
  assert.match(a.html(), /data-erro="itens\.0\.casca_id">Escolha a casca\./);
  assert.match(a.html(), />Chocolate<.*>Casca<.*>0 de 2 recheios<.*role="switch".*>Brigadeiro</s);
  assert.doesNotMatch(a.html(), /Nenhuma</);
  assert.match(a.html(), /role="switch" aria-checked="true"[^>]*><i><\/i>Meio a meio/);
});

test("busca de cliente: só a última resposta vale e exige 2 caracteres", async () => {
  let soltar;
  const a = ambiente({
    "GET clientes?busca=an": () => new Promise(r => { soltar = () => r(ok({ clientes: [HTML] })); }),
    "GET clientes?busca=ana": ok({ clientes: [ANA] }),
  });
  await a.cad.carregarInicio();
  a.cad.novo();
  a.cad.buscarClientes("a");
  assert.equal(a.pedidos.filter(p => p.rota.includes("clientes")).length, 0);
  const antiga = a.cad.buscarClientes("an");
  while (!soltar) await new Promise(r => setTimeout(r, 2));
  await a.cad.buscarClientes("ana");
  soltar();
  await antiga;
  assert.deepEqual(a.e.clientes.lista.map(c => c.id), [1]);
});

test("preço automático acompanha o recheio até ser editado; apagar volta à tabela", async () => {
  const a = await preparado();
  const i = () => a.e.form.itens[0];
  a.cad.mudarItem(1, "meio", true);
  a.cad.mudarItem(1, "recheio2_id", 3);
  assert.equal(i().preco, "75,00");
  a.cad.digitar("itens.1.preco", "60");
  a.cad.mudarItem(1, "meio", false);
  assert.equal(i().preco, "60");
  assert.equal(i().recheio2_id, null);
  a.cad.digitar("itens.1.preco", "");
  assert.equal(i().preco, "70,00");
});

test("pedido novo não traz nenhum botão marcado; pedido salvo mostra o que foi gravado", async () => {
  const a = ambiente();
  await a.cad.carregarInicio();
  a.cad.novo();
  assert.doesNotMatch(a.html(), /aria-pressed="true"/);
  a.cad.escolherPagamento("tipo", "sinal");
  assert.equal(a.html().match(/aria-pressed="true"/g).length, 1, "nem o método");
  a.cad.escolherPagamento("tipo", null);
  assert.match(a.html(), /<strong>Escolher o dia<\/strong>/);
  await a.cad.salvar();
  assert.match(a.html(), /data-erro="dia_entrega">Escolha o dia/);
  assert.match(a.html(), /data-erro="turno">Escolha o turno/);
  assert.match(a.html(), /data-erro="itens\.0\.docinhos">Informe os docinhos/);
  assert.equal(a.e.campos.pagamento, undefined, "Ainda não também é resposta");
  // O que falta escolher continua faltando depois de recarregar a aba.
  a.cad.digitar("observacao", "x");
  const b = ambiente({}, { guarda: a.guarda });
  await b.cad.carregarInicio();
  await b.cad.salvar();
  assert.ok(b.e.campos.turno && b.e.campos["itens.0.docinhos"]);

  const salvo = await editando({ "GET pedidos/10": ok({ pedido: pedidoSalvo({ dia_entrega: null, turno: null }) }) });
  assert.equal(salvo.html().match(/aria-pressed="true"[^>]*>A combinar/g).length, 1);
  assert.match(salvo.html(), /<strong>A combinar<\/strong>/);
  await salvo.cad.salvar();
  assert.equal(salvo.e.tela, "salvo", "editar não obriga a escolher pagamento");
});

test("embalagem: começa vazia, é obrigatória e não muda com o recheio", async () => {
  const a = ambiente();
  await a.cad.carregarInicio();
  a.cad.novo();
  const marcada = () => a.html().match(/data-valor="(\d)" data-campo="infantil"[^>]*aria-pressed="true"/)?.[1];
  assert.match(a.html(), />Embalagem<.*>Infantil<.*>Normal<.*>Tipo</s);
  a.cad.mudarRecheio(1, 7);
  assert.equal(marcada(), undefined, "nem o Kids escolhe sozinho");
  await a.cad.salvar();
  assert.match(a.html(), /data-erro="itens\.0\.infantil">Escolha a embalagem\./);
  assert.equal(a.escritas().length, 0);
  a.cad.mudarItem(1, "infantil", 0);
  assert.equal(marcada(), "0");
  assert.equal(a.e.campos["itens.0.infantil"], undefined);
  a.cad.mudarItem(1, "infantil", 1);
  a.cad.mudarRecheio(1, 1);
  assert.equal(marcada(), "1");
});

test("meio a meio: a mesma lista marca até dois recheios", async () => {
  const a = await preparado();
  const i = () => a.e.form.itens[0], par = () => [i().recheio_id, i().recheio2_id].join();
  const marcados = () => [...a.html().matchAll(/data-acao="mudarRecheio" data-valor="(\d+)"[^>]*aria-pressed="true"/g)].map(m => m[1]).join();
  a.cad.mudarRecheio(1, 3);
  assert.equal(par(), "3,", "sem meio a meio, troca");
  a.cad.mudarRecheio(1, 1);
  a.cad.mudarItem(1, "meio", true);
  await a.cad.salvar();
  assert.match(a.html(), /1 de 2 recheios/);
  assert.match(a.html(), /data-erro="itens\.0\.recheio2_id">Escolha mais um recheio\./);
  a.cad.mudarRecheio(1, 3);
  assert.deepEqual([par(), marcados(), i().preco, a.e.campos["itens.0.recheio2_id"]], ["1,3", "1,3", "75,00", undefined]);
  a.cad.mudarRecheio(1, 7);
  assert.equal(par(), "1,7", "o terceiro troca o segundo");
  a.cad.mudarRecheio(1, 1);
  assert.equal(par(), "7,", "desmarcar o primeiro promove o segundo");
  a.cad.mudarRecheio(1, 7);
  assert.equal(par(), ",");
  a.cad.mudarRecheio(1, 3);
  a.cad.mudarRecheio(1, 1);
  a.cad.mudarItem(1, "meio", false);
  assert.equal(par(), "3,", "desligar fica com o primeiro");
});

test("duplicar e remover ovo", async () => {
  const a = await preparado();
  a.cad.digitar("itens.1.preco", "65");
  a.cad.duplicarItem(1);
  assert.deepEqual(a.e.form.itens.map(i => [i.uid, i.recheio_id, i.preco]).join("|"), "1,1,65|2,1,65");
  await a.cad.removerItem(1);
  await a.cad.removerItem(2);
  assert.deepEqual(limpo(a.e.form.itens.map(i => i.uid)), [2], "o último ovo não sai");
});

// ── Erros ──

test("sem conexão: mantém tudo, reenvia a mesma chave e o botão fica bloqueado no envio", async () => {
  const a = await preparado({ "POST pedidos": [CAIU, c => ok({ pedido: gravado(c) })] });
  const envio = a.cad.salvar();
  assert.equal(a.e.enviando, true);
  assert.match(a.html(), /id="b-salvar"[^>]* disabled>Enviando/);
  a.cad.salvar();
  await envio;
  assert.equal(a.escritas().length, 1, "toque duplo não envia de novo");
  assert.equal(a.e.aviso.codigo, "sem_conexao");
  assert.equal(a.e.enviando, false);
  await a.cad.salvar();
  assert.deepEqual(a.escritas().map(p => p.corpo.chave_envio), ["chave-1", "chave-1"]);
  assert.equal(a.e.tela, "salvo");
});

test("rede muda: passa do limite e vira sem conexão", async () => {
  const a = await preparado({ "POST pedidos": () => new Promise(() => {}) }, { limiteMs: 20 });
  await a.cad.salvar();
  assert.equal(a.e.aviso.codigo, "sem_conexao");
  assert.equal(a.e.form.incerto, true);
});

test("aba recarregada: o rascunho volta com a mesma chave, mesmo sem internet", async () => {
  const a = await preparado({ "POST pedidos": CAIU });
  a.cad.digitar("observacao", "Tocar a campainha");
  await a.cad.salvar();
  const b = ambiente({ "GET sessao": CAIU, "GET catalogo": CAIU, "GET pedidos?temporada=2027": CAIU, "POST pedidos": c => ok({ pedido: gravado(c) }) }, { guarda: a.guarda });
  await b.cad.carregarInicio();
  assert.equal(b.e.tela, "form");
  assert.equal(b.e.form.chave_envio, "chave-1");
  assert.equal(b.e.form.observacao, "Tocar a campainha");
  await b.cad.salvar();
  assert.equal(b.e.tela, "salvo");
});

test("reenvio com mudanças depois de queda: vira edição e manda só a diferença por PATCH", async () => {
  let primeiro;
  const a = await preparado({
    "POST pedidos": [c => { primeiro = gravado(c); return CAIU; }, () => ok({ pedido: primeiro })],
    "PATCH pedidos/20": () => ok({ pedido: { ...primeiro, versao: 2, turno: "Noite" } }),
  });
  await a.cad.salvar();
  a.cad.escolher("turno", "Noite");
  a.cad.mudarItem(1, "recheio_id", 3);
  a.cad.duplicarItem(1);
  a.cad.escolherPagamento("tipo", "sinal"); a.cad.escolherPagamento("metodo", "Pix");
  a.cad.digitar("pagamento.valor", "20");
  await a.cad.salvar();
  assert.equal(a.e.tela, "form", "não aparece como salvo");
  assert.equal(a.e.aviso.codigo, "ja_gravado");
  assert.match(a.e.aviso.mensagem, /pagamento preenchido ainda não foi gravado/);
  assert.equal(a.e.form.pagamento.valor, "20");
  a.cad.escolherPagamento("tipo", null);
  await a.cad.salvar();
  const { rota, corpo } = a.escritas().at(-1);
  assert.equal(rota, "PATCH pedidos/20");
  assert.deepEqual(Object.keys(corpo).sort(), ["itens", "turno", "versao"]);
  assert.equal(corpo.versao, 1);
  assert.deepEqual(corpo.itens[0], { id: 200, recheio_id: 3, preco_centavos: 7500 });
  assert.equal(corpo.itens[1].id, undefined);
  assert.equal(a.e.tela, "salvo");
});

test("reenvio igual não acusa diferença por normalização da API", async () => {
  let primeiro;
  const a = await preparado({ "POST pedidos": [c => { primeiro = gravado(c); return CAIU; }, () => ok({ pedido: primeiro })] });
  a.cad.trocarCliente();
  a.cad.clienteNovo();
  a.cad.digitar("cliente_novo.nome", "  Bia Fictícia ");
  a.cad.escolherCidade("cidade", "Dores");
  a.cad.digitar("cliente_novo.telefone", "+55 (37) 90000-0009");
  a.cad.digitar("observacao", " com espaço  ");
  a.cad.escolherPagamento("tipo", "total"); a.cad.escolherPagamento("metodo", "Pix");
  await a.cad.salvar();
  await a.cad.salvar();
  assert.equal(a.e.tela, "salvo");
});

test("reenvio com cliente trocado avisa quem foi gravado e o que foi digitado", async () => {
  let primeiro;
  const a = await preparado({ "POST pedidos": [c => { primeiro = gravado(c); return CAIU; }, () => ok({ pedido: primeiro })] });
  await a.cad.salvar();
  a.cad.trocarCliente();
  a.cad.clienteNovo();
  a.cad.digitar("cliente_novo.nome", "Caio Fictício");
  a.cad.escolherCidade("cidade", "Dores");
  await a.cad.salvar();
  assert.match(a.e.aviso.mensagem, /gravado foi Ana Exemplo.*Caio Fictício/);
});

test("chave de pedido excluído: só vira pedido novo com um toque", async () => {
  const a = await preparado({ "POST pedidos": [CAIU, erro(404, "nao_encontrado"), c => ok({ pedido: gravado(c) }, 201)] });
  await a.cad.salvar();
  await a.cad.salvar();
  assert.equal(a.e.aviso.codigo, "excluido");
  assert.ok(a.html().includes("Salvar como pedido novo"));
  await a.cad.salvarComoNovo();
  assert.deepEqual(a.escritas().map(p => p.corpo.chave_envio), ["chave-1", "chave-1", "chave-2"]);
  assert.equal(a.e.tela, "salvo");
});

test("login expirado: mantém o rascunho e oferece entrar de novo", async () => {
  const a = await preparado({ "POST pedidos": "login" });
  await a.cad.salvar();
  assert.equal(a.e.aviso.codigo, "nao_autenticado");
  assert.ok(a.html().includes("Entrar de novo"));
  assert.equal(JSON.parse(a.guarda.cadastro_rascunho).form.chave_envio, "chave-1");
});

test("telefone em uso: usa o cliente existente sem perder o endereço digitado", async () => {
  const a = await preparado({
    "POST pedidos": [erro(409, "telefone_em_uso", { cliente_id: 1 }), c => ok({ pedido: gravado(c) }, 201)],
    "GET clientes/1": ok({ cliente: ANA }),
  });
  a.cad.trocarCliente();
  a.cad.clienteNovo();
  a.cad.digitar("cliente_novo.nome", "Ana");
  a.cad.digitar("cliente_novo.telefone", "37 90000-0001");
  a.cad.digitar("cliente_novo.endereco", "Rua Mudou 5");
  a.cad.escolherCidade("cidade", "Dores");
  await a.cad.salvar();
  assert.ok(a.html().includes("Usar o cliente existente"));
  await a.cad.usarClienteExistente();
  await a.cad.salvar();
  const { corpo } = a.escritas().at(-1);
  assert.equal(corpo.cliente_id, 1);
  assert.equal(corpo.cliente, undefined);
  assert.equal(corpo.endereco_entrega, "Rua Mudou 5");
  assert.equal(corpo.chave_envio, "chave-1");
});

test("campos inválidos da API vão para o campo certo; os sem lugar aparecem no rodapé", async () => {
  const a = await preparado({ "POST pedidos": erro(400, "dados_invalidos", { campos: { "itens.0.docinhos": "Docinho inválido.", "algo.novo": "Erro <solto>." } }) });
  a.cad.alternarItem(1);
  await a.cad.salvar();
  assert.equal(a.e.form.itens[0].aberto, true);
  assert.match(a.html(), /data-erro="itens\.0\.docinhos">Docinho inválido\./);
  assert.ok(a.html().includes("<li>Erro &lt;solto&gt;.</li>"));
});

// ── Edição ──

test("edição: PATCH leva só o que mudou e a lista completa de ovos", async () => {
  const a = await editando({ "PATCH pedidos/10": ok({ pedido: pedidoSalvo({ versao: 4 }) }) });
  a.cad.escolher("turno", null);
  a.cad.mudarDocinho(1, 2, 1);
  await a.cad.salvar();
  assert.deepEqual(a.escritas()[0].corpo, { versao: 3, turno: null, itens: [{ id: 100, docinhos: { 2: 1 } }, { id: 101 }] });
});

test("edição sem mudança não chama a API; só o pedido mudado não mexe nos ovos", async () => {
  const a = await editando({ "PATCH pedidos/10": ok({ pedido: pedidoSalvo() }) });
  await a.cad.salvar();
  assert.equal(a.escritas().length, 0);
  assert.equal(a.e.tela, "salvo");
  await a.cad.abrir(10);
  await a.cad.editar();
  a.cad.digitar("observacao", "Nova");
  await a.cad.salvar();
  assert.deepEqual(a.escritas()[0].corpo, { versao: 3, observacao: "Nova" });
});

test("opção fora do catálogo continua visível e marcada, e não se perde", async () => {
  const a = await editando();
  a.cad.alternarItem(2);
  assert.match(a.html(), /aria-pressed="true">Fora do catálogo \(nº 9\)/);
  a.cad.mudarItem(2, "recheio_id", 1);
  assert.match(a.html(), /aria-pressed="false">Fora do catálogo \(nº 9\)/);
  assert.equal(a.e.form.itens[1].chocolate_id, 3);
});

test("ovo salvo: trocar o recheio sugere o preço novo sem trocar sozinho", async () => {
  const a = await editando();
  a.cad.alternarItem(1);
  assert.ok(!a.html().includes("Usar preço da tabela"));
  a.cad.mudarItem(1, "recheio_id", 3);
  assert.equal(a.e.form.itens[0].preco, "70,00");
  assert.match(a.html(), /Usar preço da tabela: R\$\s75,00/);
  a.cad.usarPrecoDaTabela(1);
  assert.equal(a.e.form.itens[0].preco, "75,00");
  a.cad.mudarItem(1, "recheio_id", 1);
  assert.match(a.html(), /Usar preço da tabela: R\$\s70,00/, "voltar ao recheio original também sugere");
});

test("versão desatualizada: avisa e só recarrega com confirmação", async () => {
  let aceita = false;
  const a = await editando({ "PATCH pedidos/10": erro(409, "versao_desatualizada") }, { confirmar: () => aceita });
  a.cad.digitar("observacao", "Minha");
  await a.cad.salvar();
  assert.ok(a.html().includes("Recarregar o pedido"));
  await a.cad.recarregar();
  assert.equal(a.e.form.observacao, "Minha");
  aceita = true;
  await a.cad.recarregar();
  assert.equal(a.e.form.observacao, "");
});

test("409 da própria alteração, cuja resposta se perdeu, conta como salvo", async () => {
  const depois = pedidoSalvo({ versao: 4, observacao: "Minha" });
  const a = await editando({
    "GET pedidos/10": [ok({ pedido: pedidoSalvo() }), ok({ pedido: depois })],
    "PATCH pedidos/10": [CAIU, erro(409, "versao_desatualizada")],
  });
  a.cad.digitar("observacao", "Minha");
  await a.cad.salvar();
  await a.cad.salvar();
  assert.equal(a.e.tela, "salvo");
  assert.equal(a.e.salvo.versao, 4);
});

test("pagamentos na edição: adiciona, remove e não toca na versão nem nas mudanças da tela", async () => {
  const novo = { id: 51, valor_centavos: 3550, data: "2027-02-20", metodo: "Dinheiro", observacao: null };
  const com = pedidoSalvo({ versao: 9, pagamentos: [...pedidoSalvo().pagamentos, novo] });
  const a = await editando({ "POST pedidos/10/pagamentos": ok({ pedido: com }, 201), "DELETE pagamentos/50": ok({ pedido: pedidoSalvo({ pagamentos: [novo] }) }) });
  a.cad.digitar("observacao", "Não salva ainda");
  a.cad.escolherPagamento("tipo", "sinal"); a.cad.escolherPagamento("metodo", "Pix");
  a.cad.escolherPagamento("metodo", "Dinheiro");
  a.cad.digitar("pagamento.valor", "35,50");
  await a.cad.salvar();
  assert.ok(a.e.campos.pagamento, "pagamento pendente não some ao salvar");
  await a.cad.adicionarPagamento();
  assert.deepEqual(a.escritas()[0].corpo, { chave_envio: "chave-1", valor_centavos: 3550, data: "2027-02-20", metodo: "Dinheiro", observacao: null });
  assert.deepEqual(limpo(a.ctx.totaisDoForm(a.e.form, a.e.original)), { total: 14000, pago: 8550, faltante: 5450 });
  assert.equal(a.e.form.versao, 3);
  assert.equal(a.e.form.observacao, "Não salva ainda");
  await a.cad.removerPagamento(50);
  assert.equal(a.e.original.pago_centavos, 3550);
});

/**
 * O pedido 10 em memória, com as regras da API: versão, chave_envio dos pagamentos e ids dos ovos.
 * `perder` é a lista do que fazer com cada escrita: "resposta" grava e perde a resposta; "envio" não grava.
 */
function servidor(perder = []) {
  const s = { pedido: pedidoSalvo(), perder, removidas: new Set(), proximo: 500 };
  const devolver = () => ok({ pedido: limpo(s.pedido) });
  const mudar = m => { s.pedido = pedidoSalvo({ ...s.pedido, ...m }); };
  const escrita = acao => corpo => {
    const falha = s.perder.shift();
    if (falha === "envio") return CAIU;
    const r = acao(corpo);
    return falha === "resposta" ? CAIU : r;
  };
  s.mudar = mudar;
  s.pagar = (valor_centavos, chave_envio = null, metodo = "Pix") =>
    mudar({ pagamentos: [...s.pedido.pagamentos, { id: s.proximo++, valor_centavos, data: "2027-02-20", metodo, observacao: null, chave_envio }] });
  s.rotas = {
    "GET pedidos/10": devolver,
    "POST pedidos/10/pagamentos": escrita(c => {
      assert.ok(c.chave_envio, "todo pagamento leva chave_envio");
      if (s.removidas.has(c.chave_envio)) return erro(404, "nao_encontrado");
      if (s.pedido.pagamentos.some(p => p.chave_envio === c.chave_envio)) return devolver();
      s.pagar(c.valor_centavos, c.chave_envio, c.metodo);
      return { ...devolver(), status: 201 };
    }),
    "DELETE pagamentos/50": () => { mudar({ pagamentos: s.pedido.pagamentos.filter(p => p.id !== 50) }); return devolver(); },
    "PATCH pedidos/10": escrita(({ versao, itens, ...c }) => {
      if (versao !== s.pedido.versao) return erro(409, "versao_desatualizada");
      const novos = itens?.map(i => (i.id ? { ...s.pedido.itens.find(x => x.id === i.id), ...i } : { ...i, id: s.proximo++, status: "a_fazer" }));
      mudar({ ...c, versao: versao + 1, ...(novos && { itens: novos.sort((a, b) => a.id - b.id) }) });
      return devolver();
    }),
  };
  return s;
}

/** Edição do pedido 10 com 35 reais preenchidos em "Outro valor". */
async function pagando(s, opcoes) {
  const a = await editando(s.rotas, opcoes);
  a.cad.escolherPagamento("tipo", "sinal"); a.cad.escolherPagamento("metodo", "Pix");
  a.cad.digitar("pagamento.valor", "35");
  return a;
}

test("pagamento com resposta perdida não é lançado duas vezes, com ou sem outra ação no meio", async () => {
  for (const meio of [
    () => {},
    a => a.cad.removerPagamento(50), // atualiza a lista, já com o pagamento que se perdeu
    async a => { a.cad.verResumo(); await a.cad.excluirPedido(); await a.cad.editar(); }, // ela desiste de cancelar
    a => { a.cad.escolherPagamento("tipo", null); a.cad.escolherPagamento("tipo", "sinal"); a.cad.escolherPagamento("metodo", "Pix"); },
  ]) {
    const s = servidor(["resposta"]);
    const a = await pagando(s, { confirmar: m => !m.startsWith("Cancelar") });
    await a.cad.adicionarPagamento();
    assert.equal(a.e.aviso.codigo, "sem_conexao");
    await meio(a);
    if (a.e.form.pagamento.tipo) await a.cad.adicionarPagamento();
    assert.equal(s.pedido.pagamentos.filter(p => p.valor_centavos === 3500).length, 1, String(meio));
    assert.equal(a.e.form.pagamento.tipo, undefined);
    assert.equal(a.e.form.pagamento.incerto, false);
    assert.equal(a.e.original.pago_centavos, s.pedido.pago_centavos);
  }
});

test("pagamento: a chave fica no rascunho, serve ao reenvio e troca depois do sucesso", async () => {
  const s = servidor(["envio"]);
  const a = await pagando(s);
  const chave = a.e.form.pagamento.chave;
  assert.ok(chave);
  assert.equal(JSON.parse(a.guarda.cadastro_rascunho).form.pagamento.chave, chave);
  await a.cad.adicionarPagamento();
  const b = ambiente(s.rotas, { guarda: a.guarda });
  await b.cad.carregarInicio();
  await b.cad.adicionarPagamento();
  assert.equal(b.escritas()[0].corpo.chave_envio, chave);
  assert.equal(b.e.form.pagamento.chave, null);
  b.cad.escolherPagamento("tipo", "sinal"); b.cad.escolherPagamento("metodo", "Pix");
  assert.ok(b.e.form.pagamento.chave);
  b.cad.digitar("pagamento.valor", "35");
  b.e.form.pagamento.chave = "outra-chave"; // o gerador simulado de `b` recomeça do 1
  await b.cad.adicionarPagamento();
  assert.equal(s.pedido.pagamentos.length, 3, "dois pagamentos iguais de propósito são dois");
});

test("pagamento mudado depois da resposta perdida: mostra o que foi gravado e não lança outro", async () => {
  const s = servidor(["resposta"]);
  const a = await pagando(s);
  await a.cad.adicionarPagamento();
  a.cad.digitar("pagamento.valor", "40");
  await a.cad.adicionarPagamento();
  assert.deepEqual(s.pedido.pagamentos.map(p => p.valor_centavos), [5000, 3500]);
  assert.equal(a.e.aviso.codigo, "pagamento_ja_gravado");
  assert.match(a.e.aviso.mensagem, /R\$\s35,00/);
  assert.equal(a.e.form.pagamento.tipo, undefined);
});

test("pagamento removido depois da resposta perdida: só um novo toque lança outro", async () => {
  const s = servidor(["resposta"]);
  const a = await pagando(s);
  await a.cad.adicionarPagamento();
  s.removidas.add(a.e.form.pagamento.chave);
  s.mudar({ pagamentos: s.pedido.pagamentos.slice(0, 1) });
  await a.cad.adicionarPagamento();
  assert.equal(a.e.aviso.codigo, "pagamento_removido");
  assert.equal(s.pedido.pagamentos.length, 1);
  await a.cad.adicionarPagamento();
  assert.equal(s.pedido.pagamentos.length, 2);
});

test("toque duplo em Adicionar pagamento envia uma vez", async () => {
  const s = servidor();
  const a = await pagando(s);
  await Promise.all([a.cad.adicionarPagamento(), a.cad.adicionarPagamento()]);
  assert.equal(a.escritas().length, 1);
});

test("tudo que falta: usa o pedido relido e pede confirmação se o valor mudou", async () => {
  const s = servidor();
  const perguntas = [];
  let aceita = false;
  const a = await editando(s.rotas, { confirmar: m => { perguntas.push(m); return aceita; } });
  s.pagar(3000);
  a.cad.escolherPagamento("tipo", "total"); a.cad.escolherPagamento("metodo", "Pix");
  await a.cad.adicionarPagamento();
  assert.equal(a.escritas().length, 0);
  assert.match(perguntas[0], /Pago agora: R\$\s80,00\nFalta agora: R\$\s60,00/);
  assert.equal(a.e.original.pago_centavos, 8000, "a tela já mostra o valor novo");
  aceita = true;
  s.pagar(1000);
  await a.cad.adicionarPagamento();
  assert.equal(a.escritas()[0].corpo.valor_centavos, 5000);
  assert.equal(s.pedido.faltante_centavos, 0);
  assert.equal(perguntas.length, 2);
});

test("tudo que falta: pedido já pago em outro aparelho não é cobrado de novo; sem mudança, não pergunta", async () => {
  const s = servidor();
  let perguntas = 0;
  const a = await editando(s.rotas, { confirmar: () => { perguntas++; return true; } });
  s.pagar(9000);
  a.cad.escolherPagamento("tipo", "total"); a.cad.escolherPagamento("metodo", "Pix");
  await a.cad.adicionarPagamento();
  assert.equal(a.escritas().length, 0);
  assert.match(a.e.aviso.mensagem, /já está todo pago/);
  assert.equal(a.e.form.pagamento.tipo, undefined);

  const t = servidor(["resposta"]);
  const b = await editando(t.rotas, { confirmar: () => { perguntas++; return true; } });
  b.cad.escolherPagamento("tipo", "total"); b.cad.escolherPagamento("metodo", "Pix");
  await b.cad.adicionarPagamento();
  await b.cad.adicionarPagamento();
  assert.equal(b.escritas().length, 1, "o próprio pagamento, relido, conta como lançado");
  assert.equal(b.e.aviso, null);
  assert.equal(t.pedido.faltante_centavos, 0);
  assert.equal(perguntas, 0);
});

test("tudo que falta não cobra ovo que ainda não foi salvo", async () => {
  const s = servidor();
  const a = await editando(s.rotas);
  a.cad.duplicarItem(1);
  a.cad.escolherPagamento("tipo", "total"); a.cad.escolherPagamento("metodo", "Pix");
  await a.cad.adicionarPagamento();
  assert.equal(a.escritas().length, 0);
  assert.match(a.html(), /data-erro="pagamentos\.0\.valor_centavos">[^<]*salve o pedido/);
  await a.cad.removerItem(a.e.form.itens[1].uid);
  a.cad.digitar("observacao", "não altera o total");
  await a.cad.adicionarPagamento();
  assert.equal(a.escritas()[0].corpo.valor_centavos, 9000);
});

test("edição com resposta perdida: reconhece a própria alteração e grava só a diferença", async () => {
  const s = servidor(["resposta"]);
  const a = await editando(s.rotas);
  a.cad.escolher("turno", "Noite");
  a.cad.duplicarItem(1); // entra no meio da lista; na API, vai para o fim
  const novo = a.e.form.itens[1].uid;
  a.cad.mudarItem(novo, "casca_id", 1); // o ovo antigo não tinha casca; o novo precisa ter
  await a.cad.salvar();
  a.cad.digitar("observacao", "Entregar no portão");
  a.cad.mudarDocinho(novo, 2, 1);
  // A aba recarrega no meio: o que foi enviado está no rascunho.
  const b = ambiente(s.rotas, { guarda: a.guarda });
  await b.cad.carregarInicio();
  await b.cad.salvar();
  assert.equal(b.e.tela, "salvo");
  assert.deepEqual(b.escritas().at(-1).corpo, { versao: 4, observacao: "Entregar no portão", itens: [{ id: 100 }, { id: 500, docinhos: { 2: 1 } }, { id: 101 }] });
  assert.deepEqual([s.pedido.turno, s.pedido.observacao, s.pedido.itens.length], ["Noite", "Entregar no portão", 3]);
});

test("edição com resposta perdida e desfeita na tela: o que gravou volta ao que ela vê", async () => {
  const s = servidor(["resposta"]);
  const a = await editando(s.rotas);
  a.cad.escolher("turno", "Noite");
  await a.cad.salvar();
  a.cad.escolher("turno", "Tarde");
  await a.cad.salvar();
  assert.equal(a.e.tela, "salvo");
  assert.equal(s.pedido.turno, "Tarde");
});

test("edição com resposta perdida e mudança de outra pessoa: o aviso continua e nada é gravado por cima", async () => {
  for (const [falha, versao] of [["resposta", 5], ["envio", 4]]) {
    const s = servidor([falha]);
    const a = await editando(s.rotas);
    a.cad.escolher("turno", "Noite");
    await a.cad.salvar();
    s.mudar({ cidade: "Divinópolis", versao });
    a.cad.digitar("observacao", "Minha");
    await a.cad.salvar();
    assert.equal(a.e.aviso.codigo, "versao_desatualizada", falha);
    assert.equal(a.e.form.observacao, "Minha");
    assert.equal(s.pedido.observacao, null);
  }
});

test("retirada e volta para entrega não perde a taxa", async () => {
  const s = servidor();
  const a = await editando(s.rotas);
  a.cad.escolher("modalidade", "retirada");
  assert.equal(a.ctx.totaisDoForm(a.e.form, a.e.original).total, 13500);
  a.cad.escolher("modalidade", "retirada");
  a.cad.escolher("modalidade", "entrega");
  assert.equal(a.e.form.taxa, "5,00");
  await a.cad.salvar();
  assert.equal(a.escritas().length, 0, "nada mudou");
});

test("dia: qualquer data do calendário, ou a combinar", async () => {
  const s = servidor();
  const a = await editando(s.rotas);
  assert.match(a.html(), /id="dia"[^>]*aria-label="Dia da entrega: sex 26\/03"/);
  a.cad.escolher("dia_entrega", null);
  assert.match(a.html(), /<strong>A combinar<\/strong>/);
  a.cad.escolher("dia_entrega", "2027-03-20");
  await a.cad.salvar();
  assert.deepEqual(a.escritas()[0].corpo, { versao: 3, dia_entrega: "2027-03-20" });
});

test("pedido de outra temporada usa o catálogo, os preços e os dias dela, também no rascunho", async () => {
  const de2026 = { ...CATALOGO, temporada: 2026, data_pascoa: "2026-04-05", precos: [{ tipo_ovo: "Colher", faixa: "normal", preco_centavos: 6000 }] };
  const rotas = {
    "GET pedidos/10": ok({ pedido: pedidoSalvo({ temporada: 2026, dia_entrega: "2026-04-03" }) }), "GET catalogo?temporada=2026": ok(de2026),
    "PATCH pedidos/10": ok({ pedido: pedidoSalvo({ temporada: 2026 }) }),
  };
  const a = await editando(rotas);
  assert.match(a.html(), /<strong>sex 03\/04<\/strong>/);
  assert.match(a.html(), /&quot;mes&quot;:&quot;2026-04&quot;/, "o calendário abre no mês da Páscoa dela");
  a.cad.adicionarItem();
  for (const [c, v] of [["infantil", 0], ["tipo_ovo", "Colher"], ["chocolate_id", 1], ["casca_id", 1], ["recheio_id", 1]]) a.cad.mudarItem(3, c, v);
  a.cad.semDocinhos(3);
  assert.equal(a.e.form.itens[2].preco, "60,00");
  const b = ambiente(rotas, { guarda: a.guarda });
  await b.cad.carregarInicio();
  assert.equal(b.e.catalogo.temporada, 2026);
  b.cad.voltar();
  assert.match(b.html(), /<h1>Pedidos</);
  await b.cad.descartar();
  b.cad.novo();
  assert.equal(b.e.catalogo.temporada, 2027);
});

test("data do pagamento é a do dia em que ela escolhe o tipo; a digitada fica", async () => {
  const a = await preparado();
  a.relogio.hoje = "2027-02-23";
  a.cad.escolherPagamento("tipo", "total"); a.cad.escolherPagamento("metodo", "Pix");
  assert.equal(a.e.form.pagamento.data, "2027-02-23");
  a.cad.digitar("pagamento.data", "2027-02-01");
  a.cad.escolherPagamento("tipo", "sinal"); a.cad.escolherPagamento("metodo", "Pix");
  assert.equal(a.e.form.pagamento.data, "2027-02-01");
});

test("resposta ao pedido novo é sempre conferida: aba duplicada não diz salvo com outro conteúdo", async () => {
  let primeiro;
  const rotas = { "POST pedidos": c => ok({ pedido: primeiro ??= gravado(c) }) };
  const a = await preparado(rotas);
  const b = ambiente(rotas, { guarda: { ...a.guarda } });
  await b.cad.carregarInicio();
  await a.cad.salvar();
  assert.equal(a.e.tela, "salvo");
  b.cad.duplicarItem(1);
  await b.cad.salvar();
  assert.equal(b.e.tela, "form");
  assert.equal(b.e.aviso.codigo, "ja_gravado");
  assert.equal(b.e.form.itens.length, 2);
});

// ── Rascunho no aparelho ──

test("rascunho sobrevive a fechar a aba, vale 48 horas da última mudança e some ao salvar", async () => {
  const H = 3600e3;
  const a = await preparado({ "POST pedidos": c => ok({ pedido: gravado(c) }, 201) }, { sessao: {} });
  a.relogio.agora += 40 * H;
  a.cad.digitar("observacao", "última mudança");
  const nova = async depois => {
    const b = ambiente({}, { guarda: { ...a.guarda }, sessao: {}, relogio: { hoje: "2027-02-22", agora: a.relogio.agora + depois } });
    await b.cad.carregarInicio();
    return b;
  };
  assert.equal((await nova(47 * H)).e.form.observacao, "última mudança");
  const vencido = await nova(49 * H);
  assert.equal(vencido.e.form, null);
  assert.equal(vencido.guarda.cadastro_rascunho, undefined);
  await a.cad.salvar();
  assert.equal(a.guarda.cadastro_rascunho, undefined);
});

test("rascunho vencido é apagado antes de qualquer resposta da API; o de gastos também", async () => {
  const guarda = { cadastro_rascunho: JSON.stringify({ v: 1, em: 1, form: {} }), gastos_rascunho: JSON.stringify({ v: 1, em: 1, form: {} }) };
  const a = ambiente({ "GET sessao": CAIU, "GET catalogo": CAIU }, { guarda, sessao: {} });
  await a.cad.carregarInicio();
  assert.deepEqual(guarda, {});
});

test("só ver um pedido não deixa dados dele guardados no aparelho; recarregar volta a ele", async () => {
  const s = servidor();
  const a = await editando(s.rotas, { sessao: {} });
  assert.deepEqual(a.guarda, {});
  s.pagar(1000);
  const b = ambiente(s.rotas, { guarda: a.guarda, sessao: a.sessao });
  await b.cad.carregarInicio();
  assert.equal(b.e.form.pedido_id, 10);
  assert.equal(b.e.original.pago_centavos, 6000, "lido de novo");
});

test("duas abas com o mesmo rascunho: a segunda a mexer é avisada e não grava por cima", async () => {
  const a = await preparado({}, { sessao: {} });
  const b = ambiente({}, { guarda: a.guarda, sessao: {} });
  await b.cad.carregarInicio();
  assert.equal(b.e.form.chave_envio, "chave-1");
  b.cad.digitar("observacao", "da aba B");
  a.cad.conferirAba(); // evento "storage"
  assert.equal(a.e.outraAba, "mudou");
  assert.match(a.html(), /data-acao="usarOutraAba"/);
  a.cad.digitar("observacao", "da aba A");
  assert.equal(JSON.parse(a.guarda.cadastro_rascunho).form.observacao, "da aba B");
  assert.equal(a.e.form.observacao, "da aba A", "o que ela digitou continua na tela");
  await a.cad.descartar();
  assert.equal(JSON.parse(a.guarda.cadastro_rascunho).form.observacao, "da aba B", "descartar aqui não apaga o da outra");

  a.cad.novo();
  a.cad.digitar("observacao", "outro pedido");
  assert.equal(a.e.outraAba, "mudou");
  await a.cad.usarOutraAba();
  assert.equal(a.e.form.observacao, "da aba B");
  assert.equal(a.e.outraAba, null);
  a.cad.digitar("observacao", "assumido pela A");
  b.cad.conferirAba();
  assert.equal(b.e.outraAba, "mudou");
  await b.cad.ficarComEste();
  assert.equal(JSON.parse(a.guarda.cadastro_rascunho).form.observacao, "da aba B");
});

test("rascunho salvo em outra aba: esta avisa e não o ressuscita sozinha", async () => {
  const a = await preparado({}, { sessao: {} });
  const b = ambiente({ "POST pedidos": c => ok({ pedido: gravado(c) }, 201) }, { guarda: a.guarda, sessao: {} });
  await b.cad.carregarInicio();
  await b.cad.salvar();
  a.cad.digitar("observacao", "aba esquecida");
  assert.equal(a.e.outraAba, "sumiu");
  assert.equal(a.guarda.cadastro_rascunho, undefined);
  await a.cad.usarOutraAba();
  assert.equal(a.e.form, null);
  assert.equal(a.e.tela, "lista");
});

test("tela Pedido salvo volta depois de recarregar a aba, e some ao sair dela", async () => {
  const s = servidor();
  const a = await editando(s.rotas, { sessao: {} });
  a.cad.escolher("turno", "Noite");
  await a.cad.salvar();
  assert.deepEqual(a.guarda, {});
  const b = ambiente(s.rotas, { guarda: a.guarda, sessao: a.sessao });
  await b.cad.carregarInicio();
  assert.equal(b.e.tela, "salvo");
  assert.match(b.html(), /Confirmar no WhatsApp/);
  b.cad.voltar();
  const c = ambiente(s.rotas, { guarda: a.guarda, sessao: a.sessao });
  await c.cad.carregarInicio();
  assert.equal(c.e.tela, "lista");
});

test("voltar ao app recarrega a lista e não toca no formulário aberto", async () => {
  const a = await editando();
  const buscas = () => a.pedidos.filter(p => p.rota.startsWith("GET pedidos?")).length;
  const antes = buscas();
  a.cad.digitar("observacao", "digitando");
  await a.cad.voltouAoApp();
  assert.equal(a.e.form.observacao, "digitando");
  assert.equal(a.e.tela, "form");
  assert.equal(buscas(), antes);
  a.cad.voltar();
  const naLista = buscas();
  await a.cad.voltouAoApp();
  assert.equal(buscas(), naLista + 1);
});

test("lista: a resposta antiga não cobre a nova", async () => {
  let soltar;
  const a = ambiente();
  await a.cad.carregarInicio();
  const b = ambiente({ "GET pedidos?temporada=2027": [ok({ pedidos: [] }), () => new Promise(r => { soltar = () => r(ok({ pedidos: [] })); }), ok({ pedidos: [pedidoSalvo()] })] });
  await b.cad.carregarInicio();
  const antiga = b.cad.carregarLista();
  await b.cad.carregarLista();
  soltar();
  await antiga;
  assert.equal(b.e.pedidos.length, 1);
});

// ── Navegação e segurança ──

test("voltar guarda o rascunho mudado, descarta o intacto e outro pedido pede confirmação", async () => {
  let respostas = 0;
  const a = ambiente({ "GET pedidos/10": ok({ pedido: pedidoSalvo() }) }, { confirmar: () => { respostas++; return false; } });
  await a.cad.carregarInicio();
  a.cad.novo();
  a.cad.voltar();
  assert.equal(a.e.form, null);
  a.cad.novo();
  a.cad.escolher("turno", "Noite");
  a.cad.voltar();
  assert.ok(a.html().includes("Continuar rascunho"));
  await a.cad.abrir(10);
  assert.equal(a.e.tela, "resumo");
  assert.equal(respostas, 0, "só ver não mexe no rascunho do outro");
  await a.cad.editar();
  assert.equal(respostas, 1);
  assert.equal(a.e.tela, "resumo");
  assert.equal(a.e.form.turno, "Noite");
});

test("dados hostis são escapados em todas as telas", async () => {
  const cliente = { id: 4, nome: HTML.nome, telefone: HTML.telefone };
  const p = pedidoSalvo({ cliente, observacao: "</textarea><img src=x>", endereco_entrega: '" onfocus="x' });
  p.itens[1].observacao = "<img src=y>";
  const a = ambiente({
    "GET pedidos?temporada=2027": ok({ pedidos: [p] }), "GET pedidos/10": ok({ pedido: p }), "GET clientes?busca=cli": ok({ clientes: [HTML] }),
  });
  await a.cad.carregarInicio();
  const telas = [a.html()];
  a.cad.novo();
  await a.cad.buscarClientes("cli");
  telas.push(a.html());
  a.cad.escolherCliente(4);
  telas.push(a.html());
  await a.cad.abrir(10);
  assert.equal(a.e.tela, "resumo");
  telas.push(a.html());
  await a.cad.editar();
  a.cad.alternarItem(2);
  telas.push(a.html());
  await a.cad.salvar();
  assert.equal(a.e.tela, "salvo");
  telas.push(a.html());
  for (const h of telas) {
    assert.ok(h.includes("Cliente &lt;b&gt;HTML&lt;/b&gt; &amp; Cia") || h.includes("Oi, Cliente"));
    assert.ok(!/<b>|<img|" onfocus/.test(h));
  }
});

// ── Correção do cliente ──

const BIA = { ...ANA, versao: 5, observacao: "Prefere mensagem" };

test("corrigir cliente: PATCH só com o que mudou, sem tocar no endereço do pedido se ela recusar", async () => {
  const perguntas = [];
  const a = await editando({
    "GET clientes/1": ok({ cliente: BIA }),
    "PATCH clientes/1": c => ok({ cliente: { ...BIA, ...c, versao: 6 } }),
  }, { confirmar: m => { perguntas.push(m); return false; } });
  a.cad.digitar("observacao", "Rascunho do pedido");
  await a.cad.abrirCliente();
  assert.equal(a.e.tela, "cliente");
  assert.ok(a.html().includes("Prefere mensagem</textarea>"));
  a.cad.digitar("edicao.nome", " Ana Corrigida ");
  a.cad.digitar("edicao.endereco", "Rua Mudou 5");
  a.cad.digitar("edicao.observacao", "");
  await a.cad.salvarCliente();
  assert.deepEqual(a.escritas()[0].corpo, { versao: 5, nome: "Ana Corrigida", endereco: "Rua Mudou 5", observacao: null });
  assert.equal(a.e.tela, "form");
  assert.match(perguntas[0], /No pedido: Rua Fictícia 10, Dores\nNo cadastro: Rua Mudou 5, Dores/);
  assert.equal(a.e.form.endereco, "Rua Fictícia 10");
  assert.equal(a.e.form.observacao, "Rascunho do pedido");
  assert.ok(a.html().includes("Ana Corrigida"));
});

test("corrigir cliente no pedido novo: aceitar leva o endereço ao pedido; só o nome não pergunta", async () => {
  let perguntas = 0;
  const a = await preparado({
    "GET clientes/1": ok({ cliente: BIA }), "PATCH clientes/1": c => ok({ cliente: { ...BIA, ...c } }),
  }, { confirmar: () => { perguntas++; return true; } });
  await a.cad.abrirCliente();
  a.cad.digitar("edicao.nome", "Ana Outra");
  await a.cad.salvarCliente();
  assert.equal(perguntas, 0);
  await a.cad.abrirCliente();
  a.cad.digitar("edicao.endereco", "Rua Mudou 5");
  await a.cad.salvarCliente();
  assert.equal(perguntas, 1);
  assert.equal(a.e.form.endereco, "Rua Mudou 5");
  assert.equal(a.e.form.cliente.id, 1);
});

test("corrigir cliente: telefone em uso mostra o dono e mantém o digitado; versão antiga oferece recarregar", async () => {
  const a = await editando({
    "GET clientes/1": ok({ cliente: BIA }), "GET clientes/4": ok({ cliente: HTML }),
    "PATCH clientes/1": [erro(409, "telefone_em_uso", { cliente_id: 4 }), erro(409, "versao_desatualizada")],
  });
  await a.cad.abrirCliente();
  a.cad.digitar("edicao.telefone", "123");
  await a.cad.salvarCliente();
  assert.equal(a.escritas().length, 0);
  a.cad.digitar("edicao.telefone", "(37) 90000-0004");
  await a.cad.salvarCliente();
  assert.match(a.html(), /já é de Cliente &lt;b&gt;HTML/);
  assert.equal(a.e.edicao.campos.telefone, "(37) 90000-0004");
  await a.cad.salvarCliente();
  assert.ok(a.html().includes("Recarregar o cadastro"));
  await a.cad.recarregarCliente();
  assert.equal(a.e.edicao.campos.telefone, ANA.telefone);
});

test("corrigir cliente: resposta perdida conta como salva; recarregar a aba mantém pedido e correção", async () => {
  const depois = { ...BIA, nome: "Ana Nova", versao: 6 };
  const a = await editando({ "GET clientes/1": ok({ cliente: BIA }), "PATCH clientes/1": CAIU });
  a.cad.digitar("observacao", "Do pedido");
  await a.cad.abrirCliente();
  a.cad.digitar("edicao.nome", "Ana Nova");
  await a.cad.salvarCliente();
  assert.equal(a.e.aviso.codigo, "sem_conexao");
  const b = ambiente({ "GET clientes/1": ok({ cliente: depois }), "PATCH clientes/1": erro(409, "versao_desatualizada") }, { guarda: a.guarda });
  await b.cad.carregarInicio();
  assert.equal(b.e.tela, "cliente");
  await b.cad.salvarCliente();
  assert.equal(b.e.tela, "form");
  assert.equal(b.e.form.cliente.nome, "Ana Nova");
  assert.equal(b.e.form.observacao, "Do pedido");
});

// ── Excluir pedido ──

test("excluir: confirma com nome, valor e pagamento conferido na hora", async () => {
  let aceita = false;
  const perguntas = [];
  const a = await vendo({ "DELETE pedidos/10?versao=3": { status: 204 } }, { confirmar: m => { perguntas.push(m); return aceita; } });
  await a.cad.excluirPedido();
  assert.match(perguntas[0], /Ana Exemplo, no valor de R\$\s140,00/);
  assert.match(perguntas[0], /devolva ao cliente os R\$\s50,00 já pagos/);
  assert.equal(a.escritas().length, 0);
  assert.equal(a.e.tela, "resumo");
  aceita = true;
  await a.cad.excluirPedido();
  assert.equal(a.e.tela, "lista");
  assert.equal(a.guarda.cadastro_rascunho, undefined);
  assert.ok(a.html().includes("Pedido de Ana Exemplo cancelado."));
});

test("excluir: versão antiga não pergunta nem apaga; 409 na hora avisa; 404 volta à lista", async () => {
  let perguntas = 0;
  const confirmar = () => { perguntas++; return true; };
  const inicial = ok({ pedido: pedidoSalvo() });
  const a = await vendo({ "GET pedidos/10": [inicial, ok({ pedido: pedidoSalvo({ versao: 4 }) })] }, { confirmar });
  await a.cad.excluirPedido();
  assert.equal(perguntas, 0);
  assert.match(a.html(), /mudou desde que você abriu/);
  assert.equal(a.e.salvo.versao, 4, "já mostra o atual");
  const b = await vendo({ "DELETE pedidos/10?versao=3": erro(409, "versao_desatualizada") });
  await b.cad.excluirPedido();
  assert.ok(b.html().includes("Recarregar o pedido"));
  await b.cad.recarregar();
  assert.deepEqual([b.e.tela, b.e.aviso], ["resumo", null]);
  const c = await vendo({ "GET pedidos/10": [inicial, inicial, erro(404, "nao_encontrado")], "DELETE pedidos/10?versao=3": CAIU });
  await c.cad.excluirPedido();
  assert.equal(c.e.aviso.codigo, "exclusao_incerta");
  await c.cad.excluirPedido();
  assert.equal(c.e.tela, "lista");
  assert.ok(c.html().includes("já estava cancelado"));
});

test("excluir depois de uma edição sem resposta: mostra o que gravou, avisa da perda e apaga a versão vista", async () => {
  const s = servidor(["resposta"]);
  s.rotas["DELETE pedidos/10?versao=4"] = { status: 204 };
  const perguntas = [];
  const a = await editando(s.rotas, { confirmar: m => { perguntas.push(m); return true; } });
  a.cad.escolher("turno", "Noite");
  await a.cad.salvar();
  a.cad.verResumo();
  await a.cad.recarregar();
  assert.equal(a.e.salvo.turno, "Noite");
  await a.cad.excluirPedido();
  assert.match(perguntas.at(-1), /não salvou também será perdido/);
  assert.equal(a.escritas().at(-1).rota, "DELETE pedidos/10?versao=4");
  assert.deepEqual([a.e.tela, a.e.form, a.guarda.cadastro_rascunho], ["lista", null, undefined]);
});

// ── Resumo do pedido ──

test("resumo: mostra o pedido sem nenhum campo, e só Editar abre o formulário", async () => {
  const a = await vendo();
  const h = a.html();
  assert.equal(a.e.tela, "resumo");
  assert.equal(a.e.form, null);
  assert.doesNotMatch(h, /<input|<textarea|aria-pressed|data-acao="(salvar|mudar\w+|escolher\w*|removerPagamento)"/);
  for (const t of [/Ana Exemplo/, /\(37\) 90000-0001/, />Feito</, />A fazer</, /Sem lactose/, /sex 26\/03/, /Tarde/, /Rua Fictícia 10, Dores/, /R\$\s140,00/, /R\$\s90,00/, /Confirmar no WhatsApp/, /Cancelar pedido/]) assert.match(h, t);
  await a.cad.editar();
  assert.equal(a.e.tela, "form");
  assert.match(a.html(), /Editar pedido/);
  assert.doesNotMatch(a.html(), /Cancelar pedido/);
  assert.equal(a.escritas().length, 0);
});

test("resumo: o que falta combinar e pedido sem pagamento ficam claros", async () => {
  const a = await vendo({ "GET pedidos/10": ok({ pedido: pedidoSalvo({ dia_entrega: null, turno: null, endereco_entrega: null, pagamentos: [] }) }) });
  assert.equal(a.html().match(/class="cad-pendente">A combinar/g).length, 3);
  assert.match(a.html(), /Nenhum pagamento registrado/);
});

test("resumo: sair da edição sem salvar mostra o que vale e guarda as mudanças; descartar apaga", async () => {
  const a = await editando();
  a.cad.verResumo();
  assert.equal(a.e.form, null, "sem mudança não sobra rascunho");
  assert.doesNotMatch(a.html(), /Mudanças não salvas/);
  await a.cad.editar();
  a.cad.escolher("turno", "Noite");
  a.cad.verResumo();
  assert.match(a.html(), /Mudanças não salvas/);
  assert.match(a.html(), /<dd>Tarde</);
  // Recarregar a aba volta ao resumo, com o rascunho à mão.
  const b = ambiente({ "GET pedidos/10": ok({ pedido: pedidoSalvo() }) }, { guarda: a.guarda });
  await b.cad.carregarInicio();
  assert.equal(b.e.tela, "resumo");
  await b.cad.editar();
  assert.deepEqual([b.e.tela, b.e.form.turno], ["form", "Noite"]);
  b.cad.verResumo();
  await b.cad.descartar();
  assert.deepEqual([b.e.tela, b.e.form, b.guarda.cadastro_rascunho], ["resumo", null, undefined]);
});

test("chegar de outra tela abre a lista; recarregar mantém o pedido; o que não foi salvo não se perde", async () => {
  const rotas = { "GET pedidos/20": ok({ pedido: pedidoSalvo({ id: 20 }) }), "GET pedidos/10": ok({ pedido: pedidoSalvo() }) };
  const a = await preparado({ "POST pedidos": c => ok({ pedido: gravado(c) }, 201) });
  await a.cad.salvar();
  assert.equal(a.e.tela, "salvo");
  const recarregou = ambiente(rotas, { guarda: { ...a.guarda } });
  await recarregou.cad.carregarInicio();
  assert.equal(recarregou.e.tela, "salvo");
  const abrir = async (guarda, id = null) => { const x = ambiente(rotas, { guarda }); await x.cad.carregarInicio(id, true); return x; };
  const chegou = await abrir(a.guarda);
  assert.deepEqual([chegou.e.tela, chegou.e.salvo], ["lista", null]);
  assert.match(chegou.html(), /Novo pedido/);
  await chegou.cad.carregarInicio();
  assert.equal(chegou.e.tela, "lista", "recarregar depois não traz o pedido de volta");
  assert.equal((await abrir((await vendo()).guarda)).e.tela, "lista");
  assert.equal((await abrir({}, 10)).e.tela, "resumo", "o link de um pedido continua abrindo o pedido");
  const mudado = await editando();
  mudado.cad.escolher("turno", "Noite");
  mudado.cad.verResumo();
  const b = await abrir(mudado.guarda);
  assert.equal(b.e.tela, "lista");
  assert.match(b.html(), /Continuar rascunho/);
});

test("resumo: ao voltar ao app mostra o que mudou em outro aparelho, e a edição parte daí", async () => {
  const novo = pedidoSalvo({ versao: 4, turno: "Manhã" });
  const a = await vendo({ "GET pedidos/10": [ok({ pedido: pedidoSalvo() }), ok({ pedido: novo })] });
  await a.cad.voltouAoApp();
  assert.match(a.html(), /<dd>Manhã</);
  await a.cad.editar();
  assert.equal(a.e.form.versao, 4);
});

test("resumo: voltar mantém o filtro da lista", async () => {
  const a = await vendo();
  a.e.dia = "2027-03-26";
  a.cad.voltar();
  assert.deepEqual([a.e.tela, a.e.dia, a.e.salvo], ["lista", "2027-03-26", null]);
});

// ── Situação do ovo ──

test("situação do ovo: aparece no pedido salvo, grava na hora e não perde o que foi mudado na tela", async () => {
  const feito = pedidoSalvo({ versao: 9 });
  feito.itens[1].status = "feito";
  const a = await editando({ "PATCH itens/101": ok({ pedido: feito }) });
  const marcado = () => [...a.html().matchAll(/aria-pressed="true"[^>]*>(A fazer|Feito|Entregue)</g)].map(m => m[1]);
  assert.deepEqual(marcado(), ["Feito", "A fazer"]);
  a.cad.escolher("turno", "Noite");
  await a.cad.mudarSituacao(2, "feito");
  assert.deepEqual(limpo(a.escritas().at(-1)), { rota: "PATCH itens/101", corpo: { status: "feito", status_anterior: "a_fazer" } });
  assert.deepEqual(marcado(), ["Feito", "Feito"]);
  assert.deepEqual([a.e.form.turno, a.e.form.versao], ["Noite", 3]);
  await a.cad.mudarSituacao(2, "feito"); // já está
  assert.equal(a.escritas().length, 1);
  a.cad.adicionarItem(); // ovo ainda não salvo não tem situação
  assert.equal(a.html().match(/class="cad-situacao"/g).length, 2);
});

test("situação mudada em outro aparelho: avisa e mostra a atual", async () => {
  const outro = pedidoSalvo();
  outro.itens[1].status = "entregue";
  const a = await editando({ "GET pedidos/10": [ok({ pedido: pedidoSalvo() }), ok({ pedido: outro })], "PATCH itens/101": erro(409, "versao_desatualizada") });
  await a.cad.mudarSituacao(2, "feito");
  assert.match(a.e.aviso.mensagem, /já tinha mudado/);
  assert.equal(a.e.original.itens[1].status, "entregue");
  assert.equal(a.e.enviando, false);
});

test("situação do pedido na lista", () => {
  const { ctx } = ambiente();
  const s = (...st) => ctx.situacaoDoPedido(st.map(status => ({ status })));
  assert.deepEqual([s("a_fazer"), s("feito", "a_fazer"), s("feito"), s("entregue", "feito"), s("entregue", "entregue")],
    ["a fazer", "1 de 2 feitos", "feito", "feitos", "entregues"]);
});

// ── Opções inativas, menu e link direto ──

test("opção inativa aparece pelo nome, e sem a marca no texto do WhatsApp", async () => {
  const catalogo = { ...CATALOGO, inativos: { chocolates: [{ id: 3, nome: "Preto" }], cascas: [], recheios: [{ id: 9, nome: "Antigo <i>" }], docinhos: [] } };
  const a = await editando({ "GET catalogo": ok(catalogo) });
  a.cad.alternarItem(2);
  assert.match(a.html(), /aria-pressed="true">Antigo &lt;i&gt; \(fora do catálogo\)/);
  assert.match(a.html(), /Fora do catálogo \(nº 12\)/, "sem nome na API, mostra o número");
  const t = a.ctx.textoWhatsApp(pedidoSalvo(), catalogo, null);
  assert.match(t, /chocolate Preto, recheio Antigo <i>, docinho já combinado/);
  assert.ok(!t.includes("fora do catálogo"));
});

test("menu só na lista", async () => {
  const a = ambiente();
  await a.cad.carregarInicio();
  assert.match(a.html(), /data-menu="cadastro"/);
  a.cad.novo();
  assert.ok(!a.html().includes('data-menu'));
});

test("link direto abre o resumo; com rascunho, só pergunta ao editar e respeita a recusa", async () => {
  const rotas = { "GET pedidos/10": ok({ pedido: pedidoSalvo() }) };
  const a = ambiente(rotas);
  await a.cad.carregarInicio(10);
  assert.deepEqual([a.e.tela, a.e.salvo.id], ["resumo", 10]);
  assert.equal(a.guarda.cadastro_abrir, undefined);

  const r = await preparado(rotas);
  let aceita = false, perguntas = 0;
  const confirmar = () => { perguntas++; return aceita; };
  const b = ambiente(rotas, { guarda: r.guarda, confirmar });
  await b.cad.carregarInicio(10);
  assert.equal(perguntas, 0);
  await b.cad.editar();
  assert.equal(perguntas, 1);
  assert.equal(b.e.tela, "resumo");
  assert.equal(b.e.form.pedido_id, null);
  aceita = true;
  const c = ambiente(rotas, { guarda: r.guarda, confirmar });
  await c.cad.carregarInicio(10);
  await c.cad.editar();
  assert.equal(c.e.form.pedido_id, 10);
});

test("link direto sem conexão: guarda o destino para tentar de novo; pedido excluído avisa e esquece", async () => {
  const a = ambiente({ "GET pedidos/10": [CAIU, ok({ pedido: pedidoSalvo() })] });
  await a.cad.carregarInicio(10);
  assert.equal(a.e.tela, "lista");
  assert.match(a.html(), /data-acao="abrir" data-valor="10">Tentar abrir de novo/);
  await a.cad.carregarInicio();
  assert.equal(a.e.salvo.id, 10);
  const b = ambiente({ "GET pedidos/10": erro(404, "nao_encontrado") });
  await b.cad.carregarInicio(10);
  assert.ok(b.html().includes("não existe ou foi excluído"));
  assert.equal(b.guarda.cadastro_abrir, undefined);
});

test("botão 50%: metade do total, sem passar do que falta, e avisa quando não há total", async () => {
  const a = await preparado();
  const { total } = a.ctx.totaisDoForm(a.e.form, null);
  a.cad.escolherPagamento("tipo", "sinal");
  assert.match(a.html(), /data-acao="pagarSinal"[^>]*>50%</);
  a.cad.pagarSinal();
  assert.equal(a.ctx.lerCentavos(a.e.form.pagamento.valor), Math.ceil(total / 2));

  const vazio = ambiente();
  await vazio.cad.carregarInicio();
  vazio.cad.novo();
  vazio.cad.escolherPagamento("tipo", "sinal");
  vazio.cad.pagarSinal();
  assert.equal(vazio.e.form.pagamento.valor, "");
  assert.match(vazio.html(), /data-erro="pagamentos\.0\.valor_centavos">Escolha os ovos antes/);

  const salvo = await editando({});
  salvo.e.original.pago_centavos = salvo.ctx.totaisDoForm(salvo.e.form, salvo.e.original).total - 1000;
  salvo.cad.escolherPagamento("tipo", "sinal");
  salvo.cad.pagarSinal();
  assert.equal(salvo.e.form.pagamento.valor, "10,00");
});

test("taxa de entrega e sinal vêm dos parâmetros, e dá para mudar no pedido", async () => {
  const a = ambiente({ "GET catalogo": ok({ ...CATALOGO, taxa_entrega_centavos: 800, sinal_percentual: 40 }) });
  await a.cad.carregarInicio();
  a.cad.novo();
  a.cad.escolher("modalidade", "entrega");
  assert.equal(a.e.form.taxa, "8,00");
  a.cad.digitar("taxa", "5");
  a.cad.escolher("modalidade", "retirada");
  assert.equal(a.e.form.taxa, "");
  a.cad.escolher("modalidade", "entrega");
  assert.equal(a.e.form.taxa, "5", "a digitada volta");
  a.cad.digitar("itens.1.preco", "95");
  a.cad.escolherPagamento("tipo", "sinal");
  assert.match(a.html(), />40%</);
  a.cad.pagarSinal();
  assert.equal(a.e.form.pagamento.valor, "40,00");
});

test("lista: filtro por dia e números acompanham o que está à vista; depois de salvar, volta a mostrar todos", async () => {
  const p = (id, dia, ovos, total, falta) => ({ ...pedidoSalvo({ id, numero: id, dia_entrega: dia, pendencias: dia ? [] : ["dia_entrega"] }), itens: Array(ovos).fill({}), total_centavos: total, faltante_centavos: falta });
  const pedidos = [p(1, "2027-03-26", 2, 15000, 5000), p(2, "2027-03-26", 1, 8000, -500), p(3, null, 1, 7000, 7000)];
  const a = ambiente({ "GET pedidos?temporada=2027": ok({ pedidos }) });
  await a.cad.carregarInicio();
  const numeros = () => [...a.ctx.htmlNumeros(a.e).matchAll(/<dd[^>]*>([^<]*)</g)].map(m => m[1].replace(/\s/g, " "));
  assert.deepEqual(numeros(), ["3", "4", "R$ 300,00", "R$ 120,00"], "pago a mais não abate a dívida dos outros");
  assert.match(a.html(), /Todos os dias<\/strong><span>3 pedidos/);
  a.e.dia = "2027-03-26";
  assert.deepEqual(numeros(), ["2", "3", "R$ 230,00", "R$ 50,00"]);
  assert.match(a.html(), /sex 26\/03<\/strong><span>2 pedidos/);
  a.e.dia = "sem";
  assert.deepEqual([numeros()[0], (a.html().match(/class="cad-cartao"/g) ?? []).length], ["1", 1]);
  Object.assign(a.e, { tela: "salvo", salvo: pedidos[0] });
  a.cad.voltar();
  assert.equal(a.e.dia, "");
});

// ── Cidade: só as da lista ──

test("cidade em botões: cliente novo leva ao pedido, tocar de novo tira, e não há campo livre", async () => {
  const a = await preparado({ "POST pedidos": c => ok({ pedido: gravado(c) }, 201) });
  a.cad.trocarCliente();
  a.cad.clienteNovo();
  a.cad.digitar("cliente_novo.nome", "Bia Fictícia");
  assert.doesNotMatch(a.html(), /<input[^>]*cidade/);
  a.cad.escolherCidade("cliente_novo.cidade", "Divinópolis");
  assert.equal(a.e.form.cidade, "Divinópolis");
  assert.equal(a.html().match(/data-valor="Divinópolis"[^>]*aria-pressed="true"/g).length, 2, "no cliente e no pedido");
  a.cad.escolherCidade("cidade", "Divinópolis");
  assert.equal(a.e.form.cidade, "");
  a.cad.escolherCidade("cidade", "Dores");
  await a.cad.salvar();
  assert.equal(a.escritas()[0].corpo.cidade, "Dores");
  assert.equal(a.escritas()[0].corpo.cliente.cidade, "Divinópolis");
});

test("cidade antiga: continua no pedido salvo, não vai para um pedido novo e grafia diferente conta como a mesma", async () => {
  const { ctx } = ambiente();
  assert.deepEqual([" divinopolis", "DORES", "Abaeté", null].map(c => vm.runInContext("cidadeDaLista", ctx)(c)), ["Divinópolis", "Dores", "", ""]);
  const botoes = h => [...h.matchAll(/data-valor="([^"]*)"[^>]*aria-pressed="(\w+)"/g)].map(m => `${m[1]} ${m[2]}`);
  assert.deepEqual(botoes(ctx.htmlCidade("Cidade", {}, "cidade", "cidade", "Abaeté", "Abaeté")), ["Dores false", "Divinópolis false", "Abaeté true"]);
  assert.deepEqual(botoes(ctx.htmlCidade("Cidade", {}, "cidade", "cidade", "Dores", "Abaeté")), ["Dores true", "Divinópolis false", "Abaeté false"]);
  assert.deepEqual(botoes(ctx.htmlCidade("Cidade", {}, "cidade", "cidade", "divinopolis", "divinopolis")), ["Dores false", "Divinópolis true"]);
  assert.doesNotMatch(ctx.htmlCidade("Cidade", {}, "cidade", "cidade", '<img src="x">', null), /<img/);
});

// ── Docinhos por quantidade ──

const COM_DOCINHOS = {
  ...CATALOGO,
  recheios: [{ id: 1, nome: "Brigadeiro", faixa: "normal", infantil: 0, docinho_id: 3 }, { id: 6, nome: "Prestígio", faixa: "normal", infantil: 0, docinho_id: null },
    { id: 7, nome: "Kids", faixa: "normal", infantil: 1, docinho_id: 7 }],
  docinhos: [{ id: 3, nome: "Brigadeiro e morangos", quantidades: { 1: 6, 3: 3 } }, { id: 7, nome: "Kids", quantidades: { 1: 3, 5: 1, 6: 2, 7: 2 } }],
  docinho_unidades: [[1, "Brigadeiro"], [2, "Ninho"], [3, "Morango"], [4, "Ferrero Rocher"], [5, "Tortuguita"], [6, "Bala Fini"], [7, "Marshmallow"]].map(([id, nome]) => ({ id, nome })),
};
async function comDocinhos() {
  const a = ambiente({ "GET catalogo": ok(COM_DOCINHOS) });
  await a.cad.carregarInicio();
  a.cad.novo();
  return Object.assign(a, { ovo: () => limpo(a.e.form.itens[0]) });
}

test("docinhos: vêm com o recheio, recolhidos, e seguem a troca de recheio", async () => {
  const a = await comDocinhos();
  a.cad.mudarItem(1, "tipo_ovo", "Colher");
  assert.equal(a.ovo().docinhos, undefined);
  a.cad.mudarRecheio(1, 7);
  assert.deepEqual(a.ovo().docinhos, { 1: 3, 5: 1, 6: 2, 7: 2 });
  assert.match(a.html(), /aria-expanded="false">\s*<span><span class="cad-rotulo">Docinhos<\/span>3 Brigadeiro \+ 1 Tortuguita \+ 2 Bala Fini \+ 2 Marshmallow/);
  assert.doesNotMatch(a.html(), /mudarDocinho/);
  a.cad.mudarRecheio(1, 1);
  assert.deepEqual(a.ovo().docinhos, { 1: 6, 3: 3 });
  a.cad.mudarItem(1, "tipo_ovo", "Trufado");
  assert.deepEqual(a.ovo().docinhos, {});
});

test("docinhos: mudança à mão conta, não se perde ao trocar o recheio e volta ao padrão com um toque", async () => {
  const a = await comDocinhos();
  a.cad.mudarItem(1, "tipo_ovo", "Colher"); a.cad.mudarRecheio(1, 1);
  a.cad.mudarDocinho(1, 4, 1); a.cad.mudarDocinho(1, 3, -1);
  assert.deepEqual(a.ovo().docinhos, { 1: 6, 3: 2, 4: 1 });
  a.cad.mudarRecheio(1, 7);
  assert.deepEqual(a.ovo().docinhos, { 1: 6, 3: 2, 4: 1 });
  assert.match(a.html(), /mudado à mão[\s\S]*aria-label="Mais Ferrero Rocher"[\s\S]*Usar o padrão do recheio/);
  a.cad.mudarItem(1, "docinhos_manual", false);
  assert.deepEqual([a.ovo().docinhos, a.ovo().docinhos_manual], [{ 1: 3, 5: 1, 6: 2, 7: 2 }, false]);
  a.cad.mudarDocinho(1, 2, -1);
  assert.equal(a.ovo().docinhos[2], undefined, "não passa de zero para baixo");
  // Desfazer a mudança à mão volta a seguir o recheio.
  a.cad.mudarDocinho(1, 2, 1); a.cad.mudarDocinho(1, 2, -1);
  assert.equal(a.ovo().docinhos_manual, false);
});

test("docinhos: recheio sem padrão abre a seção e exige escolha; no meio a meio vale o primeiro recheio", async () => {
  const a = await comDocinhos();
  a.cad.mudarItem(1, "tipo_ovo", "Colher"); a.cad.mudarRecheio(1, 6);
  assert.match(a.html(), /Escolha as quantidades/);
  assert.match(a.html(), /mudarDocinho/);
  await a.cad.salvar();
  assert.match(a.html(), /data-erro="itens\.0\.docinhos">Informe os docinhos/);
  a.cad.semDocinhos(1);
  assert.equal(a.e.campos["itens.0.docinhos"], undefined);
  assert.deepEqual(a.ovo().docinhos, {});
  a.cad.mudarItem(1, "docinhos_manual", false);
  a.cad.mudarItem(1, "meio", true); a.cad.mudarRecheio(1, 6); a.cad.mudarRecheio(1, 1); a.cad.mudarRecheio(1, 7);
  assert.deepEqual([a.ovo().recheio_id, a.ovo().recheio2_id, a.ovo().docinhos], [1, 7, { 1: 6, 3: 3 }]);
});

test("docinhos: WhatsApp e resumo trazem as quantidades; ovo antigo continua com o nome do combinado", async () => {
  const { ctx } = ambiente();
  const i = { tipo_ovo: "Colher", chocolate_id: 1, casca_id: 1, recheio_id: 1, recheio2_id: null, infantil: 0 };
  assert.match(ctx.descreverOvo({ ...i, docinho_id: null, docinhos: { 1: 6, 4: 2 } }, COM_DOCINHOS), /docinhos: 6 Brigadeiro \+ 2 Ferrero Rocher$/);
  assert.doesNotMatch(ctx.descreverOvo({ ...i, docinho_id: null, docinhos: {} }, COM_DOCINHOS), /docinho/);
  assert.match(ctx.descreverOvo({ ...i, docinho_id: 3, docinhos: null }, COM_DOCINHOS), /docinho Brigadeiro e morangos$/);
});
