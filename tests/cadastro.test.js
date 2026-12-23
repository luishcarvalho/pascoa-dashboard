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
const ANA = { id: 1, nome: "Ana Exemplo", telefone: "37900000001", endereco: "Rua Fictícia 10", cidade: "Cidade Teste", observacao: null, versao: 1 };
const HTML = { id: 4, nome: 'Cliente <b>HTML</b> & Cia', telefone: "37900000004", endereco: 'Rua "Aspas" 40', cidade: "Cidade Teste", observacao: null, versao: 1 };

function pedidoSalvo(mudancas = {}) {
  const p = {
    id: 10, temporada: 2027, versao: 3, cliente: { id: 1, nome: ANA.nome, telefone: ANA.telefone },
    data_pedido: "2027-02-15", dia_entrega: "2027-03-26", turno: "Tarde", modalidade: "entrega",
    endereco_entrega: "Rua Fictícia 10", cidade: "Cidade Teste", taxa_entrega_centavos: 500, observacao: null,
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

function ambiente(rotas = {}, { guarda = {}, confirmar = () => true, limiteMs = 1000 } = {}) {
  const pedidos = [];
  let chaves = 0;
  const armazem = {
    getItem: k => guarda[k] ?? null, setItem: (k, v) => { guarda[k] = String(v); }, removeItem: k => { delete guarda[k]; },
  };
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
  ctx.opcoes = { guarda: armazem, confirmar, chave: () => `chave-${++chaves}`, hoje: () => "2027-02-20", limiteMs, esperaMs: 0 };
  const cad = vm.runInContext("criarCadastro(opcoes)", ctx);
  const html = () => ctx.htmlTela(cad.estado, cad.itemOriginal);
  const escritas = () => pedidos.filter(p => !p.rota.startsWith("GET"));
  return { ctx, cad, e: cad.estado, pedidos, escritas, guarda, html };
}

/** Pedido novo completo de Ana, pronto para salvar. */
async function preparado(rotas, opcoes) {
  const a = ambiente({ "GET clientes?busca=ana": ok({ clientes: [ANA] }), ...rotas }, opcoes);
  await a.cad.carregarInicio();
  a.cad.novo();
  await a.cad.buscarClientes("ana");
  a.cad.escolherCliente(1);
  for (const [c, v] of [["tipo_ovo", "Colher"], ["chocolate_id", 1], ["recheio_id", 1]]) a.cad.mudarItem(1, c, v);
  a.cad.escolher("modalidade", "entrega");
  return a;
}

async function editando(rotas = {}, opcoes) {
  const a = ambiente({ "GET pedidos/10": ok({ pedido: pedidoSalvo() }), ...rotas }, opcoes);
  await a.cad.carregarInicio();
  await a.cad.abrir(10);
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
    "Entrega: Rua Fictícia 10, Cidade Teste", "Taxa de entrega: R$ 5,00", "Total: R$ 140,00", "Pago: R$ 50,00", "Falta: R$ 90,00",
    "Chave Pix: pix@exemplo.com", "Ainda falta combinar: dia, turno"]) assert.ok(t.includes(trecho), trecho);
  assert.ok(!t.includes("nº"), "id interno não vai para o cliente");
  assert.ok(!ctx.textoWhatsApp(p, CATALOGO, null).includes("Pix"));
  p.faltante_centavos = 0;
  assert.ok(!ctx.textoWhatsApp(p, CATALOGO, "pix@exemplo.com").includes("Chave Pix"));
  assert.equal(ctx.linkWhatsApp("37900000001", "a & b\nç"), "https://wa.me/5537900000001?text=a%20%26%20b%0A%C3%A7");
  assert.equal(ctx.linkWhatsApp(null, "x"), null);
});

test("filtro da lista ignora acento e aceita pedido sem cliente", () => {
  const { ctx } = ambiente();
  const lista = [pedidoSalvo({ cliente: { nome: "José Teste" } }), pedidoSalvo({ cliente: null, pendencias: ["turno"] })];
  assert.equal(ctx.filtrarPedidos(lista, "jose", false).length, 1);
  assert.equal(ctx.filtrarPedidos(lista, "", true).length, 1);
  assert.equal(ctx.filtrarPedidos(lista, "jose", true).length, 0);
});

// ── Pedido novo ──

test("cliente conhecido: corpo do POST e limpeza do rascunho", async () => {
  const a = await preparado({ "POST pedidos": c => ok({ pedido: gravado(c) }, 201) });
  a.cad.escolher("dia_entrega", "2027-03-26");
  a.cad.escolher("turno", "Manhã");
  a.cad.escolherPagamento("tipo", "sinal");
  a.cad.digitar("pagamento.valor", "35");
  assert.ok(a.guarda.cadastro_rascunho.includes("chave-1"));
  await a.cad.salvar();
  assert.deepEqual(a.escritas()[0].corpo, {
    chave_envio: "chave-1", temporada: 2027, cliente_id: 1, dia_entrega: "2027-03-26", turno: "Manhã", modalidade: "entrega",
    endereco_entrega: "Rua Fictícia 10", cidade: "Cidade Teste", taxa_entrega_centavos: 0, observacao: null,
    itens: [{ tipo_ovo: "Colher", chocolate_id: 1, casca_id: null, recheio_id: 1, recheio2_id: null, docinho_id: null, infantil: 0, preco_centavos: 7000, observacao: null }],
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
  await a.cad.salvar();
  const { corpo } = a.escritas()[0];
  assert.deepEqual(corpo.cliente, { nome: "Bia Fictícia", telefone: null, endereco: "Rua Nova 3", cidade: null });
  assert.ok(!("cliente_id" in corpo));
  assert.equal(corpo.endereco_entrega, "Rua do Trabalho 2");
  assert.ok(!a.html().includes("wa.me"));
  assert.ok(a.html().includes("Copiar texto"));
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
  assert.deepEqual(Object.keys(a.e.campos).sort(), ["cliente_id", "itens.0.chocolate_id", "itens.0.preco_centavos", "itens.0.recheio2_id", "itens.0.recheio_id", "itens.0.tipo_ovo", "modalidade"]);
  assert.equal(a.escritas().length, 0);
  assert.match(a.html(), /data-erro="itens\.0\.recheio_id">Escolha o recheio\./);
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
  a.cad.mudarItem(1, "recheio_id", 7);
  assert.equal(i().infantil, 1);
});

test("duplicar e remover ovo", async () => {
  const a = await preparado();
  a.cad.digitar("itens.1.preco", "65");
  a.cad.duplicarItem(1);
  assert.deepEqual(a.e.form.itens.map(i => [i.uid, i.recheio_id, i.preco]).join("|"), "1,1,65|2,1,65");
  a.cad.removerItem(1);
  a.cad.removerItem(2);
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
  a.cad.escolherPagamento("tipo", "sinal");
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
  a.cad.digitar("cliente_novo.telefone", "+55 (37) 90000-0009");
  a.cad.digitar("observacao", " com espaço  ");
  a.cad.escolherPagamento("tipo", "total");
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
  const a = await preparado({ "POST pedidos": erro(400, "dados_invalidos", { campos: { "itens.0.docinho_id": "Docinho inválido.", "algo.novo": "Erro <solto>." } }) });
  a.cad.alternarItem(1);
  await a.cad.salvar();
  assert.equal(a.e.form.itens[0].aberto, true);
  assert.match(a.html(), /data-erro="itens\.0\.docinho_id">Docinho inválido\./);
  assert.ok(a.html().includes("<li>Erro &lt;solto&gt;.</li>"));
});

// ── Edição ──

test("edição: PATCH leva só o que mudou e a lista completa de ovos", async () => {
  const a = await editando({ "PATCH pedidos/10": ok({ pedido: pedidoSalvo({ versao: 4 }) }) });
  a.cad.escolher("turno", null);
  a.cad.mudarItem(1, "docinho_id", 2);
  await a.cad.salvar();
  assert.deepEqual(a.escritas()[0].corpo, { versao: 3, turno: null, itens: [{ id: 100, docinho_id: 2 }, { id: 101 }] });
});

test("edição sem mudança não chama a API; só o pedido mudado não mexe nos ovos", async () => {
  const a = await editando({ "PATCH pedidos/10": ok({ pedido: pedidoSalvo() }) });
  await a.cad.salvar();
  assert.equal(a.escritas().length, 0);
  assert.equal(a.e.tela, "salvo");
  await a.cad.abrir(10);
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
  a.cad.escolherPagamento("tipo", "sinal");
  a.cad.escolherPagamento("metodo", "Dinheiro");
  a.cad.digitar("pagamento.valor", "35,50");
  await a.cad.salvar();
  assert.ok(a.e.campos.pagamento, "pagamento pendente não some ao salvar");
  await a.cad.adicionarPagamento();
  assert.deepEqual(a.escritas()[0].corpo, { valor_centavos: 3550, data: "2027-02-20", metodo: "Dinheiro", observacao: null });
  assert.deepEqual(limpo(a.ctx.totaisDoForm(a.e.form, a.e.original)), { total: 14000, pago: 8550, faltante: 5450 });
  assert.equal(a.e.form.versao, 3);
  assert.equal(a.e.form.observacao, "Não salva ainda");
  await a.cad.removerPagamento(50);
  assert.equal(a.e.original.pago_centavos, 3550);
});

test("pagamento com resposta perdida não é lançado duas vezes", async () => {
  const novo = { id: 51, valor_centavos: 1000, data: "2027-02-20", metodo: "Pix", observacao: null };
  const com = pedidoSalvo({ pagamentos: [...pedidoSalvo().pagamentos, novo] });
  const a = await editando({
    "GET pedidos/10": [ok({ pedido: pedidoSalvo() }), ok({ pedido: com })],
    "POST pedidos/10/pagamentos": CAIU,
  });
  a.cad.escolherPagamento("tipo", "sinal");
  a.cad.digitar("pagamento.valor", "10");
  await a.cad.adicionarPagamento();
  await a.cad.adicionarPagamento();
  assert.equal(a.escritas().length, 1);
  assert.equal(a.e.original.pagamentos.length, 2);
  assert.equal(a.e.form.pagamento.tipo, null);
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
  assert.equal(respostas, 1);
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
  assert.match(perguntas[0], /No pedido: Rua Fictícia 10, Cidade Teste\nNo cadastro: Rua Mudou 5, Cidade Teste/);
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
  const a = await editando({ "DELETE pedidos/10?versao=3": { status: 204 } }, { confirmar: m => { perguntas.push(m); return aceita; } });
  await a.cad.excluirPedido();
  assert.match(perguntas[0], /Ana Exemplo, no valor de R\$\s140,00/);
  assert.match(perguntas[0], /R\$\s50,00 em pagamento/);
  assert.equal(a.escritas().length, 0);
  assert.equal(a.e.tela, "form");
  aceita = true;
  await a.cad.excluirPedido();
  assert.equal(a.e.tela, "lista");
  assert.equal(a.guarda.cadastro_rascunho, undefined);
  assert.ok(a.html().includes("Pedido de Ana Exemplo excluído."));
});

test("excluir: versão antiga não pergunta nem apaga; 409 na hora avisa; 404 volta à lista", async () => {
  let perguntas = 0;
  const confirmar = () => { perguntas++; return true; };
  const inicial = ok({ pedido: pedidoSalvo() });
  const a = await editando({ "GET pedidos/10": [inicial, ok({ pedido: pedidoSalvo({ versao: 4 }) })] }, { confirmar });
  await a.cad.excluirPedido();
  assert.equal(perguntas, 0);
  assert.ok(a.html().includes("Recarregar o pedido"));
  const b = await editando({ "DELETE pedidos/10?versao=3": erro(409, "versao_desatualizada") });
  await b.cad.excluirPedido();
  assert.ok(b.html().includes("Recarregar o pedido"));
  const c = await editando({ "GET pedidos/10": [inicial, inicial, erro(404, "nao_encontrado")], "DELETE pedidos/10?versao=3": CAIU });
  await c.cad.excluirPedido();
  assert.equal(c.e.aviso.codigo, "exclusao_incerta");
  await c.cad.excluirPedido();
  assert.equal(c.e.tela, "lista");
  assert.ok(c.html().includes("já estava excluído"));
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
  assert.match(a.html(), /href="\/cadastro" aria-current="page"/);
  a.cad.novo();
  assert.ok(!a.html().includes('class="menu"'));
});

test("link direto abre o pedido; com rascunho, pergunta e respeita a recusa", async () => {
  const rotas = { "GET pedidos/10": ok({ pedido: pedidoSalvo() }) };
  const a = ambiente(rotas);
  await a.cad.carregarInicio(10);
  assert.equal(a.e.form.pedido_id, 10);
  assert.equal(a.guarda.cadastro_abrir, undefined);

  const r = await preparado(rotas);
  let aceita = false, perguntas = 0;
  const confirmar = () => { perguntas++; return aceita; };
  const b = ambiente(rotas, { guarda: r.guarda, confirmar });
  await b.cad.carregarInicio(10);
  assert.equal(perguntas, 1);
  assert.equal(b.e.tela, "form");
  assert.equal(b.e.form.pedido_id, null);
  aceita = true;
  const c = ambiente(rotas, { guarda: r.guarda, confirmar });
  await c.cad.carregarInicio(10);
  assert.equal(c.e.form.pedido_id, 10);
});

test("link direto sem conexão: guarda o destino para tentar de novo; pedido excluído avisa e esquece", async () => {
  const a = ambiente({ "GET pedidos/10": [CAIU, ok({ pedido: pedidoSalvo() })] });
  await a.cad.carregarInicio(10);
  assert.equal(a.e.tela, "lista");
  assert.match(a.html(), /data-acao="abrir" data-valor="10">Tentar abrir de novo/);
  await a.cad.carregarInicio();
  assert.equal(a.e.form.pedido_id, 10);
  const b = ambiente({ "GET pedidos/10": erro(404, "nao_encontrado") });
  await b.cad.carregarInicio(10);
  assert.ok(b.html().includes("não existe ou foi excluído"));
  assert.equal(b.guarda.cadastro_abrir, undefined);
});
