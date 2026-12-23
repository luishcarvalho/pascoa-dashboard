// Tela de gastos: funções puras e fluxos com fetch simulado conforme docs/api.md. Dados fictícios.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const FONTE = ["comum.js", "cadastro.js", "gastos.js"]
  .map(nome => fs.readFileSync(path.join(__dirname, "..", "site", nome), "utf8")).join("\n");
const limpo = v => JSON.parse(JSON.stringify(v)); // objetos do vm têm outro protótipo

const VAZIO = {
  data: null, categoria: null, produto: null, volume: null, loja: null, quantidade: null, valor_unitario_centavos: null,
  valor_total_centavos: 0, metodo: null, parcelas: null, banco: null, desconto: null, observacao: null,
};
const LEITE = {
  ...VAZIO, id: 1, temporada: 2027, versao: 2, data: "2027-02-10", categoria: "Matéria Prima", produto: "Leite condensado",
  loja: "Mercado Exemplo", quantidade: 1.5, valor_unitario_centavos: 600, valor_total_centavos: 900, metodo: "Cartão",
};
const CAIXAS = { ...VAZIO, id: 2, temporada: 2027, versao: 1, categoria: "Embalagem", produto: "Caixas", loja: "Loja Exemplo", valor_total_centavos: 15000 };

const CAIU = Symbol("sem conexão");
const erro = (status, codigo, extra = {}) => ({ status, corpo: { erro: { codigo, mensagem: `Mensagem ${codigo}`, ...extra } } });
const ok = (corpo, status = 200) => ({ status, corpo });

/** Simula a API com uma lista de gastos em memória. `rotas` troca a resposta de uma rota. */
function ambiente(rotas = {}, { guarda = {}, confirmar = () => true, banco = [LEITE, CAIXAS] } = {}) {
  const chamadas = [];
  const api = { gastos: limpo(banco), proximo: 100 };
  const gravar = corpo => { const g = { ...VAZIO, ...corpo, id: api.proximo++, versao: 1 }; api.gastos.unshift(g); return g; };
  const ctx = vm.createContext({
    console: { error() {} }, setTimeout, clearTimeout, crypto,
    fetch: async (url, { method, body }) => {
      const chamada = { rota: `${method} ${url.replace("/api/", "")}`, corpo: body && JSON.parse(body) };
      chamadas.push(chamada);
      let r = rotas[chamada.rota];
      if (Array.isArray(r)) r = r.length > 1 ? r.shift() : r[0];
      if (typeof r === "function") r = r(chamada.corpo, api);
      if (r === CAIU) throw new TypeError("Failed to fetch");
      if (r === "login") return { type: "opaqueredirect", status: 0, ok: false };
      if (!r && chamada.rota === "GET catalogo") r = ok({ temporada: 2027 });
      if (!r && /^GET gastos/.test(chamada.rota)) r = ok({ gastos: api.gastos, total_centavos: 0 });
      if (!r && chamada.rota === "POST gastos") r = ok({ gasto: gravar(chamada.corpo) }, 201);
      assert.ok(r, `rota não simulada: ${chamada.rota}`);
      return { status: r.status, ok: r.status < 400, json: async () => limpo(r.corpo) };
    },
  });
  vm.runInContext(FONTE, ctx);
  ctx.opcoes = {
    confirmar, hoje: () => "2027-02-20", limiteMs: 1000,
    guarda: { getItem: k => guarda[k] ?? null, setItem: (k, v) => { guarda[k] = String(v); }, removeItem: k => { delete guarda[k]; } },
  };
  const gas = vm.runInContext("criarGastos(opcoes)", ctx);
  return { ctx, gas, e: gas.estado, api, gravar, guarda, chamadas, html: () => ctx.htmlTelaGastos(gas.estado), escritas: () => chamadas.filter(c => !c.rota.startsWith("GET")) };
}

async function preenchido(rotas, opcoes) {
  const a = ambiente(rotas, opcoes);
  await a.gas.carregarInicio();
  a.gas.novo();
  a.gas.escolher("categoria", "Embalagem");
  a.gas.digitar("produto", " Fitas ");
  a.gas.digitar("valor", "35,50");
  return a;
}

async function corrigindo(rotas, opcoes) {
  const a = ambiente(rotas, opcoes);
  await a.gas.carregarInicio();
  a.gas.abrir(1);
  return a;
}

test("quantidade e parcelas: formatos aceitos e ida e volta", () => {
  const { ctx } = ambiente();
  const casos = { "24": 24, "1,5": 1.5, "0.5": 0.5, "0.500": 0.5, "1.500": 1500, "1.500,25": 1500.25, "": null, "dois": NaN, "-1": NaN, "1,2,3": NaN };
  for (const [t, v] of Object.entries(casos)) assert.equal(ctx.lerQuantidade(t), v, t);
  for (const n of [0, 24, 1.5, 0.125, 1234.567]) assert.equal(ctx.lerQuantidade(ctx.textoQuantidade(n)), n);
  assert.equal(ctx.lerParcelas("3"), 3);
  for (const t of ["0", "1,5", "x"]) assert.equal(ctx.lerParcelas(t), NaN);
});

test("total sugerido não troca o digitado", async () => {
  const a = await preenchido();
  assert.equal(a.ctx.sugerirTotal({ quantidade: "1,005", unitario: "1", valor: "" }), 101, "sem erro de ponto flutuante");
  a.gas.alternarDetalhes();
  a.gas.digitar("quantidade", "24");
  a.gas.digitar("unitario", "6");
  assert.equal(a.e.form.valor, "35,50");
  assert.match(a.html(), /Usar como valor total: R\$\s144,00/);
  a.gas.usarTotal();
  assert.equal(a.e.form.valor, "144,00");
  assert.ok(!a.html().includes("Usar como valor total"));
});

test("lista: total, busca sem acento e filtro por categoria", async () => {
  const a = ambiente();
  await a.gas.carregarInicio();
  assert.match(a.html(), /Total da temporada \(2\)<\/span><strong>R\$\s159,00/);
  a.e.busca = "mercado";
  assert.match(a.html(), /Neste filtro \(1\)<\/span><strong>R\$\s9,00/);
  a.e.busca = "";
  a.e.categoria = "Embalagem";
  assert.ok(a.html().includes("Caixas") && !a.html().includes("Leite condensado"));
  assert.match(a.html(), /href="\/gastos" aria-current="page"/);
});

test("lançar: corpo do POST com a data de hoje e volta à lista", async () => {
  const a = await preenchido();
  await a.gas.salvar();
  assert.deepEqual(a.escritas()[0].corpo, { ...VAZIO, temporada: 2027, data: "2027-02-20", categoria: "Embalagem", produto: "Fitas", valor_total_centavos: 3550 });
  assert.equal(a.e.tela, "lista");
  assert.equal(a.e.gastos.length, 3);
  assert.equal(a.guarda.gastos_rascunho, undefined);
});

test("validação local e da API: abre os detalhes quando o erro está neles", async () => {
  const a = await preenchido({ "POST gastos": erro(400, "dados_invalidos", { campos: { banco: "Banco inválido." } }) });
  a.gas.digitar("valor", "");
  a.gas.digitar("parcelas", "0");
  await a.gas.salvar();
  assert.deepEqual(Object.keys(a.e.campos).sort(), ["parcelas", "valor_total_centavos"]);
  assert.equal(a.e.form.detalhes, true);
  assert.equal(a.escritas().length, 0);
  a.gas.digitar("valor", "10");
  a.gas.digitar("parcelas", "");
  await a.gas.salvar();
  assert.match(a.html(), /data-erro="banco">Banco inválido\./);
  assert.equal(a.e.form.envio, null, "recusado pela API não deixa dúvida");
});

test("resposta perdida que gravou: reenviar não lança duas vezes", async () => {
  const a = await preenchido({ "POST gastos": (c, api) => { a.gravar(c); return CAIU; } });
  await a.gas.salvar();
  assert.equal(a.e.aviso.codigo, "sem_conexao");
  assert.match(a.html(), /está guardado/);
  // A aba recarrega no meio: o rascunho lembra do envio.
  const b = ambiente({}, { guarda: a.guarda, banco: a.api.gastos });
  await b.gas.carregarInicio();
  await b.gas.salvar();
  assert.equal(b.escritas().length, 0);
  assert.match(b.e.aviso.mensagem, /já tinha sido lançado/);
  assert.equal(b.e.gastos.length, 3);
});

test("resposta perdida que não gravou: um gasto antigo igual não engana, e envia de novo", async () => {
  const igual = { ...CAIXAS, id: 3, produto: "Fitas", valor_total_centavos: 3550, data: "2027-02-20", loja: null };
  const a = await preenchido({ "POST gastos": [CAIU, undefined] }, { banco: [igual] });
  await a.gas.salvar();
  await a.gas.salvar();
  assert.equal(a.escritas().length, 2);
  assert.equal(a.api.gastos.length, 2);
  assert.equal(a.e.tela, "lista");
});

test("resposta perdida e valor mudado depois: corrige o que foi gravado em vez de lançar outro", async () => {
  const a = await preenchido({
    "POST gastos": c => { a.gravar(c); return CAIU; },
    "PATCH gastos/100": (c, api) => ok({ gasto: { ...api.gastos[0], ...c, versao: 2 } }),
  });
  await a.gas.salvar();
  a.gas.digitar("valor", "40");
  await a.gas.salvar();
  assert.deepEqual(limpo(a.escritas().at(-1)), { rota: "PATCH gastos/100", corpo: { versao: 1, valor_total_centavos: 4000 } });
  assert.equal(a.e.tela, "lista");
});

test("reenvio sem conseguir consultar a lista não envia", async () => {
  const a = await preenchido({ "POST gastos": CAIU, "GET gastos?temporada=2027": CAIU });
  await a.gas.salvar();
  await a.gas.salvar();
  assert.equal(a.escritas().length, 1);
  assert.ok(a.e.form.envio);
});

test("dois gastos iguais de propósito são dois lançamentos", async () => {
  const a = await preenchido();
  await a.gas.salvar();
  a.gas.novo();
  a.gas.escolher("categoria", "Embalagem");
  a.gas.digitar("produto", "Fitas");
  a.gas.digitar("valor", "35,50");
  await a.gas.salvar();
  assert.equal(a.api.gastos.length, 4);
});

test("corrigir: PATCH só com o que mudou; sem mudança não chama a API", async () => {
  const a = await corrigindo({ "PATCH gastos/1": c => ok({ gasto: { ...LEITE, ...c, versao: 3 } }) });
  assert.equal(a.e.form.detalhes, true);
  await a.gas.salvar();
  assert.equal(a.escritas().length, 0);
  a.gas.abrir(1);
  a.gas.escolher("metodo", "Cartão");
  a.gas.digitar("data", "");
  await a.gas.salvar();
  assert.deepEqual(a.escritas()[0].corpo, { versao: 2, data: null, metodo: null });
});

test("corrigir: 409 oferece recarregar; se o gravado já é o da tela, conta como salvo", async () => {
  const a = await corrigindo({ "PATCH gastos/1": erro(409, "versao_desatualizada") });
  a.gas.digitar("loja", "Outra loja");
  await a.gas.salvar();
  assert.ok(a.html().includes("Recarregar o gasto"));
  assert.equal(a.e.form.loja, "Outra loja");
  a.api.gastos[0] = { ...LEITE, loja: "Outra loja", versao: 3 };
  await a.gas.salvar();
  assert.equal(a.e.tela, "lista");
});

test("excluir: confirma com nome e valor; resposta perdida e 404 acabam na lista", async () => {
  const perguntas = [];
  const a = await corrigindo({ "DELETE gastos/1?versao=2": [CAIU, erro(404, "nao_encontrado")] }, { confirmar: m => { perguntas.push(m); return true; } });
  await a.gas.excluir();
  assert.match(perguntas[0], /Leite condensado, de R\$\s9,00/);
  assert.equal(a.e.aviso.codigo, "exclusao_incerta");
  await a.gas.excluir();
  assert.equal(a.e.tela, "lista");
  assert.match(a.e.aviso.mensagem, /já estava excluído/);
});

test("login expirado mantém o rascunho; trocar de gasto com mudança pede confirmação", async () => {
  const a = await preenchido({ "POST gastos": "login" }, { confirmar: () => false });
  await a.gas.salvar();
  assert.ok(a.html().includes("Entrar de novo"));
  assert.equal(JSON.parse(a.guarda.gastos_rascunho).form.valor, "35,50");
  a.gas.voltar();
  a.gas.abrir(1);
  assert.equal(a.e.form.produto, " Fitas ");
  assert.ok(a.html().includes("Não salvo: Fitas"));
});

test("dados hostis são escapados na lista e no formulário", async () => {
  const mau = '"><img src=x onerror=1>';
  const g = { ...LEITE, produto: mau, loja: mau, categoria: "Outros", volume: mau, banco: mau, desconto: mau, observacao: `</textarea>${mau}` };
  const a = ambiente({}, { banco: [g] });
  await a.gas.carregarInicio();
  a.e.busca = mau;
  const telas = [a.html()];
  a.gas.abrir(1);
  telas.push(a.html());
  for (const h of telas) assert.ok(h.includes("&lt;img") && !h.includes("<img"));
});
