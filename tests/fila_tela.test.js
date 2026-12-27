// Tela Pronta entrega e a abertura do pedido no Cadastro, com fetch simulado. Dados fictícios.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const FONTE = ["comum.js", "cadastro.js", "fila.js"].map(n => fs.readFileSync(path.join(__dirname, "..", "site", n), "utf8")).join("\n");
const limpo = v => JSON.parse(JSON.stringify(v));
const CATALOGO = {
  temporada: 2027, data_pascoa: "2027-03-28", chocolates: [{ id: 1, nome: "Blend" }], cascas: [{ id: 1, nome: "Lisa" }],
  recheios: [{ id: 1, nome: "Brigadeiro", faixa: "normal" }, { id: 2, nome: "Ninho", faixa: "premium" }, { id: 3, nome: "Coco", faixa: "normal" }],
  docinhos: [], precos: [{ tipo_ovo: "Colher", faixa: "normal", preco_centavos: 7500 }, { tipo_ovo: "Colher", faixa: "premium", preco_centavos: 8000 }],
};
const pessoa = (id, extra = {}) => ({ id, nome: `Pessoa ${id}`, telefone: null, quantidade: 1, observacao: null, versao: 1, criado_em: "2027-03-28T13:00:00.000Z", passou: 0, ...extra });
const ovo = (id, extra = {}) => ({ id, tipo_ovo: "Colher", chocolate_id: 1, casca_id: 1, recheio_id: 1, recheio2_id: null, docinho_id: null, infantil: 0, preco_centavos: 7500, observacao: null, pedido_origem_numero: null, ...extra });
const dados = (pessoas, ovos, sairam = []) => ({ temporada: 2027, pessoas, ovos, sairam });
const erro = (status, codigo) => ({ status, corpo: { erro: { codigo, mensagem: `Mensagem ${codigo}` } } });
const CAIU = Symbol("caiu");

function ambiente(rotas, { confirmar = () => true } = {}) {
  const chamadas = [], perguntas = [], guarda = {};
  const ctx = vm.createContext({
    console: { error() {} }, setTimeout, clearTimeout, AbortController, crypto, URLSearchParams,
    guarda: { getItem: k => guarda[k] ?? null, setItem: (k, v) => { guarda[k] = String(v); }, removeItem: k => { delete guarda[k]; } },
    fetch: async (url, { method, body }) => {
      const rota = `${method} ${url.replace("/api/", "")}`;
      chamadas.push({ rota, corpo: body && JSON.parse(body) });
      let r = rotas[rota] ?? { "GET catalogo": CATALOGO, "GET sessao": { pix_chave: null }, "GET pedidos?temporada=2027": { pedidos: [] } }[rota];
      if (typeof r === "function") r = r(body && JSON.parse(body));
      if (r === CAIU) throw new TypeError("Failed to fetch");
      if (r === undefined) throw new Error(`Sem resposta para ${rota}`);
      const { status, corpo } = r?.status ? r : { status: 200, corpo: r };
      return { status, ok: status < 400, json: async () => limpo(corpo) };
    },
  });
  vm.runInContext(FONTE, ctx);
  ctx.confirmar = m => { perguntas.push(m); return confirmar(m); };
  const fila = vm.runInContext("criarFila({ confirmar })", ctx);
  return { ctx, fila, e: fila.estado, chamadas, perguntas, guarda, html: () => ctx.htmlFila(fila.estado, fila.linkDoPedido()), envios: () => chamadas.filter(c => !c.rota.startsWith("GET")) };
}
async function aberta(...args) { const a = ambiente(...args); await a.fila.carregar(); return a; }

test("reparte por ordem de chegada; quem passou a vez fica no lugar, mas sem ovo", () => {
  const { ctx } = ambiente({});
  const r = limpo(ctx.repartirOvos([pessoa(1, { quantidade: 2, passou: 1 }), pessoa(2, { quantidade: 2 }), pessoa(3, { quantidade: 2 }), pessoa(4)], 3));
  assert.deepEqual(r.lista.map(p => [p.lugar, p.recebe]), [[1, 0], [2, 2], [3, 1], [4, 0]]);
  assert.equal(r.proxima, 2);
  assert.equal(ctx.repartirOvos([pessoa(1)], 0).proxima, null);
  assert.equal(ctx.repartirOvos([pessoa(1, { passou: 1 })], 5).proxima, null);
});

test("lista: só a próxima tem os botões de atender, e todo dado sai escapado", async () => {
  const mau = "<img src=x>";
  const a = await aberta({ "GET fila": dados(
    [pessoa(1, { nome: mau, observacao: mau, telefone: "37900000001" }), pessoa(2, { quantidade: 2 }), pessoa(3), pessoa(4, { passou: 1 })],
    [ovo(1), ovo(2), ovo(3, { pedido_origem_numero: 12, observacao: mau })].slice(0, 2),
    [{ ...pessoa(9, { nome: mau }), motivo: "comprou", pedido: { id: 7, numero: 5 } }]) });
  const html = a.html();
  assert.doesNotMatch(html, /<img/);
  assert.equal(html.match(/data-acao="vender"/g).length, 1);
  assert.equal(html.match(/data-acao="passar"/g).length, 1);
  for (const t of [/Dá para atender/, /Só dá 1 de 2/, /Sem ovo por enquanto/, /Passou a vez/, /data-acao="voltarVez"/, /Comprou, pedido 5/, /wa\.me\/5537900000001/]) assert.match(html, t);
  assert.match((await aberta({ "GET fila": dados([pessoa(1, { passou: 1 })], [ovo(1)]) })).html(), /Todos passaram a vez/);
});

test("abas: a fila abre primeiro, os ovos ficam na outra, e sair do formulário volta para a mesma aba", async () => {
  const mau = "<img src=x>";
  const a = await aberta({ "GET fila": dados([pessoa(1)], [ovo(1), ovo(2), ovo(3, { pedido_origem_numero: 12, observacao: mau })], [{ ...pessoa(9), motivo: "desistiu", pedido: null }]) });
  assert.match(a.html(), /data-valor="fila" aria-pressed="true"/);
  assert.match(a.html(), /data-acao="novaPessoa"[\s\S]*Já saíram da fila/);
  assert.doesNotMatch(a.html(), /data-acao="(novoOvo|retirar)"/);
  a.fila.abrirAba("ovos");
  const html = a.html();
  assert.match(html, /data-valor="ovos" aria-pressed="true"/);
  for (const t of [/2 × Colher/, /Do pedido 12, cancelado/, /data-acao="novoOvo"/]) assert.match(html, t);
  assert.doesNotMatch(html, /<img|data-acao="(novaPessoa|vender)"|Já saíram/);
  a.fila.novoOvo();
  await a.fila.voltar();
  assert.equal(a.e.tela, "lista");
  assert.match(a.html(), /data-acao="novoOvo"/);
});

test("mensagem da vez junta os ovos iguais", () => {
  const { ctx } = ambiente({});
  const t = ctx.textoDaVez(pessoa(1, { nome: "Ana Exemplo" }), [ovo(1), ovo(2), ovo(3, { recheio_id: 2, preco_centavos: 8000 })], CATALOGO);
  assert.match(t, /^Oi, Ana!/);
  assert.match(t, /🥚 Ovo Colher, chocolate Blend, recheio Brigadeiro, casca Lisa: R\$ 75,00 \(2 disponíveis\)\n🥚 .*Ninho.*: R\$ 80,00\n/);
});

test("entrar na fila: valida, recusa telefone repetido e, sem resposta, reenvia a mesma chave", async () => {
  let vez = 0;
  const a = await aberta({ "GET fila": dados([pessoa(1, { telefone: "37900000001" })], []), "POST fila": () => (vez++ ? { id: 2 } : CAIU) });
  a.fila.novaPessoa();
  await a.fila.salvar();
  assert.equal(a.e.campos.nome, "Informe o nome.");
  a.fila.digitar("nome", "Bia");
  a.fila.digitar("telefone", "(37) 90000-0001");
  await a.fila.salvar();
  assert.match(a.e.campos.telefone, /já está na fila: Pessoa 1/);
  a.fila.digitar("telefone", "(37) 90000-0002");
  a.fila.contar(-1); a.fila.contar(1);
  await a.fila.salvar();
  assert.match(a.html(), /estreito" inert[\s\S]*Tentar de novo/);
  await a.fila.salvar();
  assert.equal(a.e.tela, "lista");
  const [um, dois] = a.envios();
  assert.deepEqual(um, dois);
  assert.deepEqual({ ...um.corpo, chave_envio: 0 }, { chave_envio: 0, temporada: 2027, nome: "Bia", telefone: "37900000002", quantidade: 2, observacao: null });
});

test("ovo extra: nada pré-marcado, preço da tabela, meio a meio e quantidade", async () => {
  const a = await aberta({ "GET fila": dados([], []), "POST ovos_prontos": { ovos: 2 } });
  a.fila.novoOvo();
  assert.doesNotMatch(a.html(), /aria-pressed="true"|duplicarItem/);
  await a.fila.salvar();
  assert.equal(a.envios().length, 0);
  assert.ok(a.e.campos["itens.0.casca_id"] && !a.e.campos.cliente_id);
  a.fila.mudarOvo({ infantil: 0 }); a.fila.mudarOvo({ tipo_ovo: "Colher" }); a.fila.mudarOvo({ chocolate_id: 1 });
  a.fila.mudarOvo({ casca_id: 1 }); a.fila.mudarOvo({ meio: true });
  a.fila.mudarRecheioDoOvo(1); a.fila.mudarRecheioDoOvo(2); a.fila.semDocinhosNoOvo(); a.fila.mudarDocinhoDoOvo(4, 1);
  assert.equal(a.e.form.itens[0].preco, "80,00");
  a.fila.digitar("itens.1.preco", "70");
  a.fila.contar(1);
  await a.fila.salvar();
  const { corpo } = a.envios()[0];
  assert.deepEqual([corpo.quantidade, corpo.ovo.recheio_id, corpo.ovo.recheio2_id, corpo.ovo.preco_centavos, corpo.ovo.docinhos], [2, 1, 2, 7000, { 4: 1 }]);
});

test("passar a vez, desistir e retirar mandam a versão e releem a fila; conflito avisa", async () => {
  const a = await aberta({ "GET fila": dados([pessoa(1, { versao: 4 })], [ovo(8)]), "PATCH fila/1": erro(409, "versao_desatualizada"), "DELETE ovos_prontos/8": {} });
  await a.fila.passar(1, 1);
  assert.match(a.e.aviso.mensagem, /já tinha mudado/);
  a.fila.editarPessoa(1);
  await a.fila.desistir();
  await a.fila.retirar(8);
  assert.deepEqual(limpo(a.envios()), [{ rota: "PATCH fila/1", corpo: { versao: 4, passou: 1 } }, { rota: "PATCH fila/1", corpo: { versao: 4, na_fila: 0 } }, { rota: "DELETE ovos_prontos/8" }]);
  assert.equal(a.perguntas.length, 2);
  assert.equal(a.e.enviando, false);
});

test("escolher os ovos monta o link; ao voltar ao app, ovo vendido sai da escolha", async () => {
  let atual = dados([pessoa(5)], [ovo(1), ovo(2)]);
  const a = await aberta({ "GET fila": () => atual });
  a.fila.vender(5);
  assert.match(a.html(), /Escolha os ovos/);
  a.fila.marcarOvo(1); a.fila.marcarOvo(2);
  assert.match(a.html(), /href="\/cadastro\?fila=5&amp;ovos=1,2">Abrir pedido com 2 ovos/);
  atual = dados([pessoa(5)], [ovo(2)]);
  await a.fila.voltouAoApp();
  assert.equal(a.fila.linkDoPedido(), "/cadastro?fila=5&ovos=2");
  atual = dados([], [ovo(2)]);
  await a.fila.voltouAoApp();
  assert.equal(a.e.tela, "lista");
  assert.match(a.html(), /já saiu da fila/);
});

// ── No Cadastro ──

const cadastro = a => vm.runInContext("criarCadastro({ guarda, confirmar })", a.ctx);
const ANA = { id: 3, nome: "Ana Cadastro", telefone: "37900000001", endereco: "Rua Fictícia 10", cidade: "Dores" };

test("o pedido abre com o cliente do telefone e os ovos travados, e salva ligado à fila", async () => {
  let enviado;
  const a = ambiente({
    "GET fila": dados([pessoa(5, { nome: "Ana", telefone: "37900000001" })], [ovo(1), ovo(2, { recheio_id: 2, casca_id: null, preco_centavos: 8000 })]),
    "GET clientes?busca=37900000001": { clientes: [ANA] },
    "POST pedidos": corpo => {
      enviado = corpo;
      const itens = corpo.itens.map((i, n) => ({ ...i, id: 50 + n, status: "feito" }));
      return { status: 201, corpo: { pedido: { ...corpo, id: 30, numero: 4, versao: 1, cliente: ANA, itens, pagamentos: [], pendencias: [], total_centavos: 15000, pago_centavos: 0, faltante_centavos: 15000 } } };
    },
  });
  const cad = cadastro(a), e = cad.estado;
  await cad.carregarInicio({ fila: 5, ovos: [2, 1] });
  assert.equal(e.tela, "form");
  assert.equal(e.form.cliente.id, 3);
  const html = a.ctx.htmlTela(e, cad.itemOriginal);
  assert.match(html, /Ovo 1<span class="resumo">Colher\s· Blend\s· Ninho/);
  cad.alternarItem(1);
  assert.match(a.ctx.htmlTela(e, cad.itemOriginal), /só o preço muda/);
  assert.doesNotMatch(a.ctx.htmlTela(e, cad.itemOriginal), /data-acao="(mudarRecheio|duplicarItem)"/);
  cad.digitar("itens.1.preco", "75");
  cad.escolher("dia_entrega", "2027-03-28"); cad.escolher("turno", "Tarde"); cad.escolher("modalidade", "retirada");
  cad.escolherPagamento("tipo", null);
  assert.equal(JSON.parse(a.guarda.cadastro_rascunho).form.fila_id, 5);
  await cad.salvar();
  assert.equal(e.tela, "salvo", JSON.stringify([e.aviso, e.campos]));
  assert.deepEqual([enviado.fila_id, enviado.itens.map(i => [i.ovo_pronto_id, i.preco_centavos])], [5, [[2, 7500], [1, 7500]]]);
  assert.match(a.ctx.htmlTela(e, cad.itemOriginal), /Voltar à Pronta entrega/);
});

test("sem cadastro, vira cliente novo; se a fila mudou, avisa e não abre", async () => {
  const rotas = { "GET fila": dados([pessoa(5, { nome: "Bia" })], [ovo(1)]) };
  const a = ambiente(rotas), cad = cadastro(a);
  await cad.carregarInicio({ fila: 5, ovos: [1] });
  assert.deepEqual(limpo(cad.estado.form.cliente_novo), { nome: "Bia", telefone: "", endereco: "", cidade: "" });
  const b = ambiente(rotas), outro = cadastro(b);
  await outro.carregarInicio({ fila: 5, ovos: [1, 9] });
  assert.equal(outro.estado.tela, "lista");
  assert.match(outro.estado.aviso.mensagem, /A fila mudou/);
});

test("cancelar pedido com ovo feito avisa que ele vai para a Pronta entrega", async () => {
  const p = { id: 7, numero: 2, temporada: 2027, versao: 1, cliente: ANA, modalidade: "retirada", itens: [{ ...ovo(1), status: "feito" }, { ...ovo(2), status: "a_fazer" }],
    pagamentos: [], pendencias: [], total_centavos: 15000, pago_centavos: 0, faltante_centavos: 15000, taxa_entrega_centavos: 0 };
  const a = ambiente({ "GET pedidos/7": { pedido: p } }, { confirmar: () => false }), cad = cadastro(a);
  await cad.carregarInicio(7);
  await cad.excluirPedido();
  assert.match(a.perguntas[0], /1 ovo já feito vai para a Pronta entrega/);
  assert.match(a.perguntas[0], /1 ovo está “a fazer” e não vai/);
});
