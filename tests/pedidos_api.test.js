import test from "node:test";
import assert from "node:assert/strict";
import { chamar, criarEnv } from "./apoio/api.js";
import * as clientes from "../functions/api/clientes/index.js";
import * as lista from "../functions/api/pedidos/index.js";
import * as um from "../functions/api/pedidos/[id].js";
import * as pagar from "../functions/api/pedidos/[id]/pagamentos.js";
import * as pagamento from "../functions/api/pagamentos/[id].js";
import * as item from "../functions/api/itens/[id].js";

const CHAVE = "11111111-2222-4333-8444-555555555555";
const COLHER = { tipo_ovo: "Colher", chocolate_id: 1, casca_id: 1, recheio_id: 1 };
const novo = (extra = {}) => ({ chave_envio: CHAVE, cliente_id: 1, modalidade: "retirada", itens: [COLHER], ...extra });

const listar = (env, q = "") => chamar(env, lista, "GET", `/api/pedidos${q}`);
const criar = (env, corpo) => chamar(env, lista, "POST", "/api/pedidos", { corpo });
const ler = (env, id) => chamar(env, um, "GET", `/api/pedidos/${id}`, { params: { id: `${id}` } });
const alterar = (env, id, corpo) => chamar(env, um, "PATCH", `/api/pedidos/${id}`, { params: { id: `${id}` }, corpo });
const excluir = (env, id, versao) =>
  chamar(env, um, "DELETE", `/api/pedidos/${id}${versao === undefined ? "" : `?versao=${versao}`}`, { params: { id: `${id}` } });
/** Cada pagamento leva uma chave nova, a menos que o teste mande a dele. */
const criarPagamento = (env, id, corpo) =>
  chamar(env, pagar, "POST", `/api/pedidos/${id}/pagamentos`, { params: { id: `${id}` }, corpo: { chave_envio: crypto.randomUUID(), ...corpo } });
const excluirPagamento = (env, id) => chamar(env, pagamento, "DELETE", `/api/pagamentos/${id}`, { params: { id: `${id}` } });
const mudarStatus = (env, id, corpo) => chamar(env, item, "PATCH", `/api/itens/${id}`, { params: { id: `${id}` }, corpo });

/** Tudo o que as rotas podem gravar, para provar que nada mudou. */
const foto = env => ["clientes", "pedidos", "itens", "pagamentos"].map(t =>
  env.DB.sqlite.prepare(`SELECT * FROM ${t} ORDER BY id`).all().map(l => ({ ...l })));

/** Executa `acao` entre a leitura da rota e a gravação dela, como faria outra pessoa. */
function antesDeGravar(env, acao) {
  const batch = env.DB.batch;
  env.DB.batch = async comandos => {
    if (comandos.some(c => !/^\s*SELECT/i.test(c.sql))) {
      env.DB.batch = batch;
      await acao();
    }
    return batch(comandos);
  };
}
const ids = r => r.corpo.pedidos.map(p => p.id);
const conferirErro = (r, campos, rotulo) => {
  assert.equal(r.status, 400, rotulo);
  assert.deepEqual(Object.keys(r.corpo.erro.campos).sort(), [].concat(campos).sort(), rotulo);
};

// ── Leitura ─────────────────────────────────────────────────────────────────

test("pedido vem no formato do contrato", async () => {
  const r = await ler(criarEnv(), 1);
  assert.equal(r.status, 200);
  assert.deepEqual(r.corpo.pedido, {
    id: 1, numero: 1, temporada: 2027, versao: 1,
    cliente: { id: 1, nome: "Ana Exemplo", telefone: "37900000001" },
    data_pedido: "2027-02-15", dia_entrega: "2027-03-26", turno: "Tarde",
    modalidade: "entrega", endereco_entrega: "Rua Fictícia 10", cidade: "Dores",
    taxa_entrega_centavos: 500, observacao: null,
    itens: [
      { id: 1, tipo_ovo: "Colher", chocolate_id: 1, casca_id: null, recheio_id: 3, recheio2_id: null, docinho_id: 2, docinhos: null,
        infantil: 0, preco_centavos: 7500, status: "a_fazer", observacao: null },
      { id: 2, tipo_ovo: "Trufado", chocolate_id: 2, casca_id: null, recheio_id: 1, recheio2_id: null, docinho_id: null, docinhos: null,
        infantil: 0, preco_centavos: 7500, status: "feito", observacao: null },
    ],
    pagamentos: [{ id: 1, valor_centavos: 5000, data: "2027-02-15", metodo: "Pix", observacao: null, chave_envio: null }],
    total_centavos: 15500, pago_centavos: 5000, faltante_centavos: 10500,
    pendencias: [],
  });
});

test("número: começa em 1 em cada temporada, não muda na edição e não é reaproveitado", async () => {
  const env = criarEnv();
  const outra = () => ({ chave_envio: crypto.randomUUID() });
  const numeros = async q => Object.fromEntries((await listar(env, q)).corpo.pedidos.map(p => [p.id, p.numero]));
  assert.deepEqual(await numeros(""), { 1: 1, 2: 2, 3: 3, 4: 4, 7: 5 });
  assert.deepEqual(await numeros("?temporada=2026"), { 5: 1 });
  const { pedido } = (await criar(env, novo({ cliente_id: undefined, cliente: { nome: "Nova Fictícia" } }))).corpo;
  assert.equal(pedido.numero, 6);
  assert.equal(pedido.cliente.nome, "Nova Fictícia");
  assert.equal((await alterar(env, pedido.id, { versao: 1, numero: 99, observacao: "x" })).corpo.pedido.numero, 6);
  assert.equal((await excluir(env, pedido.id, 2)).status, 204);
  assert.equal((await criar(env, novo(outra()))).corpo.pedido.numero, 7);
});

test("histórico anônimo tem cliente null; id inexistente ou inválido dá 404", async () => {
  const env = criarEnv();
  assert.equal((await ler(env, 6)).corpo.pedido.cliente, null);
  for (const id of [999, "abc", 0]) assert.equal((await ler(env, id)).status, 404);
});

test("listagem: temporada mais recente, em ordem de dia, turno e id", async () => {
  const env = criarEnv();
  env.DB.sqlite.exec(`INSERT INTO pedidos (id, temporada, dia_entrega, turno) VALUES
    (20, 2027, '2027-03-26', NULL), (21, 2027, '2027-03-26', 'Noite'), (22, 2027, NULL, 'Manhã'), (23, 2027, '2027-03-26', 'Tarde')`);
  assert.deepEqual(ids(await listar(env)), [2, 1, 23, 21, 20, 3, 4, 22, 7]);
});

test("listagem: filtros", async () => {
  const env = criarEnv();
  assert.deepEqual(ids(await listar(env, "?temporada=2025")), [6]);
  assert.deepEqual(ids(await listar(env, "?dia=2027-03-26")), [2, 1]);
  assert.deepEqual(ids(await listar(env, "?cliente_id=3")), [3, 7]);
  assert.deepEqual(ids(await listar(env, "?cliente_id=3&pendente=1")), [7]);
  assert.deepEqual(ids(await listar(env, "?temporada=&dia=&cliente_id=&pendente=")), [2, 1, 3, 4, 7]);
  assert.deepEqual(ids(await listar(env, "?cliente_id=999")), []);
  for (const [q, campo] of [["dia=2027-02-30", "dia"], ["dia=%20", "dia"], ["cliente_id=x", "cliente_id"], ["pendente=sim", "pendente"], ["temporada=1999", "temporada"]]) {
    conferirErro(await listar(env, `?${q}`), campo, q);
  }
});

test("listagem: pendente=1 traz exatamente os que têm pendencias", async () => {
  const env = criarEnv();
  env.DB.sqlite.exec(`INSERT INTO pedidos (id, temporada, dia_entrega, turno, modalidade, endereco_entrega) VALUES
    (20, 2027, '2027-03-26', NULL, 'retirada', NULL), (21, 2027, NULL, 'Noite', 'retirada', NULL),
    (22, 2027, '2027-03-26', 'Noite', 'entrega', NULL), (23, 2027, '2027-03-26', 'Noite', 'retirada', NULL)`);
  const todos = (await listar(env)).corpo.pedidos.filter(p => p.pendencias.length).map(p => p.id);
  assert.deepEqual(ids(await listar(env, "?pendente=1")), todos);
  assert.deepEqual([...todos].sort(), [20, 21, 22, 7]);
});

test("listagem: número fixo de consultas e sem estourar parâmetros", async () => {
  const env = criarEnv();
  const inserir = env.DB.sqlite.prepare("INSERT INTO pedidos (id, temporada, dia_entrega) VALUES (?, 2027, '2027-03-25')");
  const inserirItem = env.DB.sqlite.prepare("INSERT INTO itens (pedido_id, tipo_ovo, preco_centavos) VALUES (?, 'Colher', ?)");
  for (let i = 100; i < 350; i++) { inserir.run(i); inserirItem.run(i, i); }
  const comandos = [];
  const batch = env.DB.batch;
  env.DB.batch = c => { comandos.push(...c); return batch(c); };
  const { corpo } = await listar(env);
  assert.equal(corpo.pedidos.length, 255);
  assert.equal(comandos.length, 3);
  assert.ok(comandos.every(c => c.args.length < 100));
  for (const p of corpo.pedidos.slice(0, 250)) assert.deepEqual(p.itens.map(i => i.preco_centavos), [p.id]);
});

// ── Criação ─────────────────────────────────────────────────────────────────

test("cria o pedido completo com cliente novo, itens e pagamentos", async () => {
  const env = criarEnv();
  const r = await criar(env, {
    chave_envio: CHAVE, temporada: 2027, criado_por: "forjado@exemplo.com",
    cliente: { nome: "  Bia Exemplo ", telefone: "+55 (37) 90000-0009", endereco: "", cidade: "Dores" },
    data_pedido: "2027-02-01", dia_entrega: "2027-03-27", turno: "Manhã", modalidade: "entrega",
    endereco_entrega: "Rua Modelo 5", cidade: "Dores", taxa_entrega_centavos: 800, observacao: "   ",
    itens: [{ ...COLHER, docinho_id: 2, status: "entregue" }, { ...COLHER, tipo_ovo: "Trufado", casca_id: 2, preco_centavos: 6000 }],
    pagamentos: [{ valor_centavos: 3000, data: "2027-02-01", metodo: "Pix" }, { valor_centavos: 1 }],
  });
  assert.equal(r.status, 201);
  const p = r.corpo.pedido;
  const { id: clienteId, ...cliente } = p.cliente;
  assert.deepEqual(cliente, { nome: "Bia Exemplo", telefone: "37900000009" });
  assert.equal(p.observacao, null);
  assert.equal(p.versao, 1);
  assert.deepEqual(p.itens.map(i => [i.tipo_ovo, i.casca_id, i.preco_centavos, i.status]),
    [["Colher", 1, 7500, "a_fazer"], ["Trufado", 2, 6000, "a_fazer"]]);
  assert.deepEqual(p.pagamentos.map(g => [g.valor_centavos, g.data, g.metodo]), [[3000, "2027-02-01", "Pix"], [1, null, null]]);
  assert.deepEqual([p.total_centavos, p.pago_centavos, p.faltante_centavos], [14300, 3001, 11299]);
  assert.deepEqual((await ler(env, p.id)).corpo.pedido, p);
  const autor = t => env.DB.sqlite.prepare(`SELECT criado_por AS a FROM ${t} ORDER BY id DESC`).get().a;
  for (const t of ["clientes", "pedidos", "itens", "pagamentos"]) assert.equal(autor(t), "dev@exemplo.com", t);
  assert.equal(env.DB.sqlite.prepare("SELECT endereco FROM clientes WHERE id = ?").get(clienteId).endereco, null);
});

test("pedido incompleto é salvo com pendências na ordem do contrato", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2027-02-11T01:30:00Z") }); // ainda dia 10 em São Paulo
  const env = criarEnv();
  const { status, corpo: { pedido } } = await criar(env, novo({ modalidade: "entrega", cidade: "Dores" }));
  assert.equal(status, 201);
  assert.deepEqual(pedido.pendencias, ["dia_entrega", "turno", "endereco_entrega"]);
  assert.deepEqual([pedido.data_pedido, pedido.taxa_entrega_centavos, pedido.temporada], ["2027-02-10", 0, 2027]);
  const r = await alterar(env, pedido.id, { versao: 1, modalidade: "retirada", turno: "Noite" });
  assert.deepEqual(r.corpo.pedido.pendencias, ["dia_entrega"]);
});

test("entrega exige cidade; retirada e entrega antiga sem cidade, não", async () => {
  const env = criarEnv();
  conferirErro(await criar(env, novo({ modalidade: "entrega" })), "cidade");
  const { id } = (await criar(env, novo())).corpo.pedido;
  conferirErro(await alterar(env, id, { versao: 1, modalidade: "entrega" }), "cidade");
  assert.equal((await alterar(env, id, { versao: 1, modalidade: "entrega", cidade: "Divinópolis" })).status, 200);
  conferirErro(await alterar(env, id, { versao: 2, cidade: null }), "cidade");
  env.DB.sqlite.exec(`UPDATE pedidos SET cidade = NULL WHERE id = ${id}`);
  assert.equal((await alterar(env, id, { versao: 2, turno: "Noite" })).status, 200);
});

test("preço automático: faixa do recheio, premium no meio a meio e desconto", async () => {
  const env = criarEnv();
  const { corpo } = await criar(env, novo({ itens: [
    COLHER,
    { ...COLHER, recheio_id: 3 },
    { ...COLHER, recheio2_id: 2 },
    { ...COLHER, recheio_id: 2, recheio2_id: 1 },
    { ...COLHER, recheio2_id: 5 },
    { ...COLHER, recheio_id: 3, preco_centavos: 0 },
    { ...COLHER, recheio_id: 7 },
  ] }));
  assert.deepEqual(corpo.pedido.itens.map(i => i.preco_centavos), [7500, 8000, 8000, 8000, 7500, 0, 7500]);
  assert.deepEqual(corpo.pedido.itens.map(i => i.infantil), [0, 0, 0, 0, 0, 0, 1]);
});

test("campo opcional vazio é gravado como null, como em clientes e gastos", async () => {
  const env = criarEnv();
  const { status, corpo: { pedido } } = await criar(env, novo({ dia_entrega: "", turno: " ", endereco_entrega: "",
    pagamentos: [{ valor_centavos: 1, data: "", metodo: "" }] }));
  assert.equal(status, 201);
  assert.deepEqual([pedido.dia_entrega, pedido.turno, pedido.endereco_entrega], [null, null, null]);
  assert.deepEqual([pedido.pagamentos[0].data, pedido.pagamentos[0].metodo], [null, null]);
  conferirErro(await alterar(env, pedido.id, { versao: 1, modalidade: "" }), "modalidade");
});

test("temporada sem preço: 400 se o preço não vier, 201 se vier", async () => {
  const env = criarEnv();
  conferirErro(await criar(env, novo({ temporada: 2025, itens: [{ ...COLHER, preco_centavos: 1 }, COLHER] })), "itens.1.preco_centavos");
  const r = await criar(env, novo({ temporada: 2025, itens: [{ ...COLHER, preco_centavos: 6500 }] }));
  assert.equal(r.status, 201);
  assert.equal(r.corpo.pedido.temporada, 2025);
});

test("validação na criação aponta o campo e não grava nada", async () => {
  const env = criarEnv();
  const antes = foto(env);
  const casos = [
    [{ chave_envio: undefined }, "chave_envio"], [{ chave_envio: "123" }, "chave_envio"],
    [{ temporada: 1999 }, "temporada"], [{ temporada: "2027" }, "temporada"],
    [{ cliente_id: undefined }, "cliente_id"], [{ cliente_id: 999 }, "cliente_id"], [{ cliente_id: "1" }, "cliente_id"],
    [{ cliente: { nome: "Dois" } }, "cliente_id"],
    [{ cliente_id: null, cliente: "Bia" }, "cliente"],
    [{ cliente_id: null, cliente: { nome: " ", telefone: "123" } }, ["cliente.nome", "cliente.telefone"]],
    [{ modalidade: undefined }, "modalidade"], [{ modalidade: "motoboy" }, "modalidade"],
    [{ dia_entrega: "2027-02-30" }, "dia_entrega"], [{ dia_entrega: "27/03/2027" }, "dia_entrega"], [{ data_pedido: 20270201 }, "data_pedido"],
    [{ turno: "Madrugada" }, "turno"], [{ observacao: 5 }, "observacao"],
    [{ taxa_entrega_centavos: -1 }, "taxa_entrega_centavos"], [{ taxa_entrega_centavos: 1.5 }, "taxa_entrega_centavos"],
    [{ itens: undefined }, "itens"], [{ itens: [] }, "itens"], [{ itens: {} }, "itens"], [{ itens: [null] }, "itens.0"],
    [{ itens: [COLHER, {}] }, ["itens.1.tipo_ovo", "itens.1.chocolate_id", "itens.1.casca_id", "itens.1.recheio_id"]],
    [{ itens: [{ ...COLHER, recheio_id: 9 }] }, "itens.0.recheio_id"],
    [{ itens: [{ ...COLHER, recheio2_id: 99 }] }, "itens.0.recheio2_id"],
    [{ itens: [{ ...COLHER, recheio_id: null, recheio2_id: 1 }] }, "itens.0.recheio_id"],
    [{ itens: [{ ...COLHER, chocolate_id: "1", casca_id: 77, docinho_id: 9 }] }, ["itens.0.chocolate_id", "itens.0.casca_id", "itens.0.docinho_id"]],
    [{ itens: [{ ...COLHER, preco_centavos: 70.5 }] }, "itens.0.preco_centavos"], [{ itens: [{ ...COLHER, preco_centavos: "7000" }] }, "itens.0.preco_centavos"],
    [{ itens: [{ ...COLHER, infantil: 2, observacao: [] }] }, ["itens.0.infantil", "itens.0.observacao"]],
    [{ pagamentos: "Pix" }, "pagamentos"], [{ pagamentos: [1] }, "pagamentos.0"],
    [{ pagamentos: [{ valor_centavos: 0, metodo: "Cheque", data: "2027-13-01" }] },
      ["pagamentos.0.valor_centavos", "pagamentos.0.metodo", "pagamentos.0.data"]],
  ];
  for (const [extra, campos] of casos) conferirErro(await criar(env, novo(extra)), campos, JSON.stringify(extra));
  assert.deepEqual(foto(env), antes);
  const texto = await chamar(env, lista, "POST", "/api/pedidos", { corpo: novo(), headers: { "Content-Type": "text/plain" } });
  assert.equal(texto.status, 415);
});

test("telefone repetido dá 409 com o cliente e não grava nada", async () => {
  const env = criarEnv();
  const antes = foto(env);
  const r = await criar(env, novo({ cliente_id: null, cliente: { nome: "Outra Ana", telefone: "(37) 90000-0001" } }));
  assert.equal(r.status, 409);
  assert.equal(r.corpo.erro.codigo, "telefone_em_uso");
  assert.equal(r.corpo.erro.cliente_id, 1);
  assert.deepEqual(foto(env), antes);
});

test("cliente novo segue as mesmas regras de POST /api/clientes", async () => {
  const casos = [
    { nome: "Bia", telefone: "(37) 98888-0001" }, { nome: "Bia", telefone: "+55 37 98888-0001" },
    { nome: "Bia", telefone: "553732220003" }, { nome: "Bia", telefone: "55988880004" }, { nome: "Bia", telefone: "  " }, { nome: "Bia" },
    { nome: "Bia", telefone: "37 9999O-0001" }, { nome: "Bia", telefone: "37 99990-0001 ramal" }, { nome: "Bia", telefone: "123" },
    { nome: "Bia", telefone: 37988880001 }, { nome: " ", endereco: 1, cidade: {}, observacao: false }, {},
    { nome: " Bia ", endereco: " Rua Modelo 5 ", cidade: "", observacao: " x " }, { nome: "Bia", telefone: "37900000001" },
  ];
  const semVariaveis = ({ id, criado_em, ...resto }) => resto;
  for (const cliente of casos) {
    const [a, b] = [criarEnv(), criarEnv()];
    const direto = await chamar(a, clientes, "POST", "/api/clientes", { corpo: cliente });
    const junto = await criar(b, novo({ cliente_id: null, cliente }));
    const rotulo = JSON.stringify(cliente);
    assert.equal(junto.status, direto.status, rotulo);
    if (direto.status === 400) {
      const comPrefixo = Object.fromEntries(Object.entries(direto.corpo.erro.campos).map(([c, m]) => [`cliente.${c}`, m]));
      assert.deepEqual(junto.corpo.erro.campos, comPrefixo, rotulo);
    } else if (direto.status === 409) {
      assert.deepEqual(junto.corpo, direto.corpo, rotulo);
    }
    assert.deepEqual(foto(b)[0].map(semVariaveis), foto(a)[0].map(semVariaveis), rotulo);
  }
});

test("reenvio da mesma chave devolve 200 com o mesmo pedido", async () => {
  const env = criarEnv();
  const corpo = novo({ cliente_id: null, cliente: { nome: "Bia Exemplo", telefone: "37900000009" } });
  const a = await criar(env, corpo);
  assert.equal(a.status, 201);
  const antes = foto(env);
  const b = await criar(env, { ...corpo, chave_envio: CHAVE.toUpperCase() });
  assert.equal(b.status, 200);
  assert.deepEqual(b.corpo, a.corpo);
  assert.deepEqual(foto(env), antes);
  await excluir(env, a.corpo.pedido.id, 1);
  assert.equal((await criar(env, corpo)).status, 404);
});

test("dois envios ao mesmo tempo criam um pedido só", async () => {
  for (const cliente of [{ nome: "Bia Exemplo", telefone: "37900000009" }, { nome: "Bia Exemplo" }]) {
    const env = criarEnv();
    const corpo = novo({ cliente_id: null, cliente });
    const [clientes, pedidos] = foto(env).map(t => t.length);
    let outro;
    antesDeGravar(env, async () => { outro = await criar(env, corpo); });
    const r = await criar(env, corpo);
    assert.deepEqual([outro.status, r.status], [201, 200]);
    assert.deepEqual(r.corpo, outro.corpo);
    assert.equal(foto(env)[1].length, pedidos + 1);
    assert.equal(foto(env)[0].length, clientes + 1);
  }
});

test("erro no meio da criação desfaz tudo", async t => {
  t.mock.method(console, "error", () => {});
  for (const tabela of ["itens", "pagamentos"]) {
    const env = criarEnv();
    env.DB.sqlite.exec(`CREATE TRIGGER falha BEFORE INSERT ON ${tabela} BEGIN SELECT RAISE(ABORT, 'falha simulada'); END`);
    const antes = foto(env);
    const r = await criar(env, novo({ cliente_id: null, cliente: { nome: "Bia Exemplo", telefone: "37900000009" }, pagamentos: [{ valor_centavos: 100 }] }));
    assert.equal(r.status, 500);
    assert.deepEqual(foto(env), antes);
  }
});

// ── Alteração ───────────────────────────────────────────────────────────────

test("altera só o que veio e aceita voltar para a combinar", async () => {
  const env = criarEnv();
  env.DB.sqlite.exec("UPDATE pedidos SET lat = 1, lon = 2 WHERE id = 1");
  const antes = (await ler(env, 1)).corpo.pedido;
  const r = await alterar(env, 1, { versao: 1, dia_entrega: null, turno: null, observacao: " nova ", temporada: 2025, cliente_id: 2 });
  assert.equal(r.status, 200);
  assert.deepEqual(r.corpo.pedido, { ...antes, versao: 2, dia_entrega: null, turno: null, observacao: "nova", pendencias: ["dia_entrega", "turno"] });
  const linha = () => env.DB.sqlite.prepare("SELECT lat, lon, alterado_por, alterado_em FROM pedidos WHERE id = 1").get();
  assert.deepEqual([linha().lat, linha().lon, linha().alterado_por], [1, 2, "dev@exemplo.com"]);
  assert.ok(linha().alterado_em);
  await alterar(env, 1, { versao: 2, endereco_entrega: null });
  assert.deepEqual([linha().lat, linha().lon], [null, null]); // coordenadas eram do endereço antigo
});

test("itens no PATCH: altera, cria e remove; preço e status ficam", async () => {
  const env = criarEnv();
  const r = await alterar(env, 1, { versao: 1, itens: [{ id: 2, recheio_id: 3, status: "a_fazer" }, { ...COLHER, recheio2_id: 2 }] });
  assert.equal(r.status, 200);
  const [mantido, criado, ...resto] = r.corpo.pedido.itens;
  assert.equal(resto.length, 0);
  assert.deepEqual([mantido.id, mantido.tipo_ovo, mantido.recheio_id, mantido.preco_centavos, mantido.status], [2, "Trufado", 3, 7500, "feito"]);
  assert.deepEqual([criado.recheio2_id, criado.preco_centavos, criado.status], [2, 8000, "a_fazer"]);
  assert.equal(env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM itens WHERE id = 1").get().n, 0);
  assert.equal(r.corpo.pedido.total_centavos, 16000);
  // Os itens dos outros pedidos não são tocados.
  assert.equal(env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM itens WHERE pedido_id <> 1").get().n, 6);
});

test("item novo não reaproveita o id do item removido no mesmo PATCH", async () => {
  const env = criarEnv();
  const r = await alterar(env, 7, { versao: 1, itens: [COLHER] }); // o item 8 é o de maior id
  assert.equal(r.corpo.pedido.itens.length, 1);
  assert.notEqual(r.corpo.pedido.itens[0].id, 8);
});

test("validação no PATCH, inclusive item de outro pedido, não grava nada", async () => {
  const env = criarEnv();
  const antes = foto(env);
  for (const [corpo, campos] of [
    [{ itens: [{ id: 3 }] }, "itens.0.id"], [{ itens: [{ id: 1 }, { id: 1 }] }, "itens.1.id"], [{ itens: [{ id: "1" }] }, "itens.0.id"],
    [{ itens: [] }, "itens"], [{ itens: null }, "itens"],
    [{ itens: [{ id: 1, recheio_id: null }] }, "itens.0.recheio_id"], [{ itens: [{ id: 1, recheio_id: 9 }] }, "itens.0.recheio_id"],
    [{ modalidade: null }, "modalidade"], [{ data_pedido: null }, "data_pedido"], [{ dia_entrega: "2027-02-30" }, "dia_entrega"],
    [{ versao: undefined }, "versao"], [{ versao: "1" }, "versao"],
  ]) conferirErro(await alterar(env, 1, { versao: 1, observacao: "x", ...corpo }), campos, JSON.stringify(corpo));
  assert.deepEqual(foto(env), antes);
});

test("casca é obrigatória, mas ovo antigo sem casca continua podendo ser alterado", async () => {
  const env = criarEnv();
  conferirErro(await criar(env, novo({ itens: [{ ...COLHER, casca_id: null }] })), "itens.0.casca_id");
  const { itens } = (await ler(env, 1)).corpo.pedido;
  const r = await alterar(env, 1, { versao: 1, itens: [{ ...itens[0], observacao: "ok" }, { id: itens[1].id, casca_id: 2 }] });
  assert.deepEqual(r.corpo.pedido.itens.map(i => i.casca_id), [null, 2]);
  conferirErro(await alterar(env, 1, { versao: 2, itens: [{ id: itens[0].id }, { id: itens[1].id, casca_id: null }] }), "itens.1.casca_id");
});

test("item antigo mantém opção inativa; item novo não pode usá-la", async () => {
  const env = criarEnv();
  const { itens: [antigo] } = (await ler(env, 6)).corpo.pedido;
  const r = await alterar(env, 6, { versao: 1, itens: [{ ...antigo, observacao: "ok" }] });
  assert.equal(r.status, 200);
  assert.equal(r.corpo.pedido.itens[0].recheio_id, 9);
  const meio = await alterar(env, 6, { versao: 2, itens: [{ id: antigo.id, recheio_id: 1, recheio2_id: 9 }] });
  assert.equal(meio.status, 200);
  conferirErro(await alterar(env, 6, { versao: 3, itens: [{ id: antigo.id }, { ...COLHER, recheio_id: 9, preco_centavos: 1 }] }), "itens.1.recheio_id");
});

test("versão errada dá 409 e nada muda, no PATCH e no DELETE", async () => {
  const env = criarEnv();
  const antes = foto(env);
  for (const r of [await alterar(env, 1, { versao: 2, observacao: "x", itens: [COLHER] }), await excluir(env, 1, 7)]) {
    assert.equal(r.status, 409);
    assert.equal(r.corpo.erro.codigo, "versao_desatualizada");
  }
  conferirErro(await excluir(env, 1), "versao");
  assert.deepEqual(foto(env), antes);
});

test("alteração de outra pessoa entre a leitura e a gravação: 409 sem efeito colateral", async () => {
  const env = criarEnv();
  let depois;
  antesDeGravar(env, async () => {
    assert.equal((await alterar(env, 1, { versao: 1, observacao: "da outra pessoa" })).status, 200);
    depois = foto(env);
  });
  // Remove o item 1, altera o 2 e cria outro: nenhum dos três comandos pode valer.
  const r = await alterar(env, 1, { versao: 1, observacao: "minha", itens: [{ id: 2, preco_centavos: 1 }, COLHER] });
  assert.equal(r.status, 409);
  assert.deepEqual(foto(env), depois);
});

test("pedido excluído por outra pessoa durante a gravação: 404 sem efeito colateral", async () => {
  for (const acao of [
    env => alterar(env, 1, { versao: 1, itens: [{ id: 2, preco_centavos: 1 }, COLHER] }),
    env => criarPagamento(env, 1, { valor_centavos: 100 }),
    env => mudarStatus(env, 1, { status: "feito" }),
    env => excluirPagamento(env, 1),
  ]) {
    const env = criarEnv();
    let depois;
    antesDeGravar(env, async () => {
      assert.equal((await excluir(env, 1, 1)).status, 204);
      depois = foto(env);
    });
    assert.equal((await acao(env)).status, 404);
    assert.deepEqual(foto(env), depois);
  }
});

test("erro no meio da alteração desfaz tudo", async t => {
  t.mock.method(console, "error", () => {});
  const env = criarEnv();
  env.DB.sqlite.exec("CREATE TRIGGER falha BEFORE INSERT ON itens BEGIN SELECT RAISE(ABORT, 'falha simulada'); END");
  const antes = foto(env);
  assert.equal((await alterar(env, 1, { versao: 1, itens: [{ id: 2, preco_centavos: 1 }, COLHER] })).status, 500);
  assert.deepEqual(foto(env), antes);
});

// ── Exclusão, pagamentos e status ───────────────────────────────────────────

test("pedido excluído some da lista e dá 404 em todas as rotas", async () => {
  const env = criarEnv();
  const r = await excluir(env, 1, 1);
  assert.equal(r.status, 204);
  assert.equal(r.corpo, null);
  assert.ok(!ids(await listar(env)).includes(1));
  const antes = foto(env);
  for (const resposta of [
    await ler(env, 1), await alterar(env, 1, { versao: 2 }), await excluir(env, 1, 2),
    await criarPagamento(env, 1, { valor_centavos: 100 }), await criarPagamento(env, 1, {}),
    await excluirPagamento(env, 1), await mudarStatus(env, 1, { status: "feito" }), await mudarStatus(env, 1, {}),
  ]) assert.equal(resposta.status, 404);
  assert.deepEqual(foto(env), antes); // exclusão lógica: tudo continua no banco
  assert.equal(antes[2].filter(i => i.pedido_id === 1).length, 2);
});

test("pagamento: cria e exclui sem alterar a versão", async () => {
  const env = criarEnv();
  const r = await criarPagamento(env, 1, { valor_centavos: 2500, data: "2027-03-01", metodo: "Cartão", observacao: " sinal " });
  assert.equal(r.status, 201);
  const p = r.corpo.pedido;
  const { id, chave_envio: _, ...criado } = p.pagamentos[1];
  assert.deepEqual(criado, { valor_centavos: 2500, data: "2027-03-01", metodo: "Cartão", observacao: "sinal" });
  assert.deepEqual([p.versao, p.pago_centavos, p.faltante_centavos], [1, 7500, 8000]);

  const d = await excluirPagamento(env, id);
  assert.equal(d.status, 200);
  assert.deepEqual([d.corpo.pedido.id, d.corpo.pedido.versao, d.corpo.pedido.pago_centavos, d.corpo.pedido.pagamentos.length], [1, 1, 5000, 1]);
  assert.equal((await excluirPagamento(env, id)).status, 404);
  assert.equal((await excluirPagamento(env, 999)).status, 404);
  for (const valor of [0, -1, 1.5, "100", null]) conferirErro(await criarPagamento(env, 1, { valor_centavos: valor }), "valor_centavos", String(valor));
  assert.equal((await criarPagamento(env, 999, { valor_centavos: 1 })).status, 404);
});

const pagamentosDoBanco = env => env.DB.sqlite.prepare("SELECT * FROM pagamentos ORDER BY id").all().map(l => ({ ...l }));

test("pagamento: chave_envio ausente ou inválida dá 400 e não grava", async () => {
  const env = criarEnv();
  const antes = pagamentosDoBanco(env);
  for (const chave of [undefined, null, "", "abc", 1]) {
    conferirErro(await criarPagamento(env, 1, { valor_centavos: 100, chave_envio: chave }), "chave_envio", String(chave));
  }
  assert.deepEqual(pagamentosDoBanco(env), antes);
});

test("pagamento: a mesma chave devolve 200 com o pedido atual, sem duplicar nem alterar", async () => {
  const env = criarEnv();
  const a = await criarPagamento(env, 1, { valor_centavos: 3500, chave_envio: CHAVE });
  assert.equal(a.status, 201);
  assert.equal(a.corpo.pedido.pagamentos.at(-1).chave_envio, CHAVE);
  await criarPagamento(env, 1, { valor_centavos: 100 });
  const antes = pagamentosDoBanco(env);
  // Nem com outro valor, nem com um corpo que já não vale.
  for (const valor of [3500, 9900, 0]) {
    const b = await criarPagamento(env, 1, { valor_centavos: valor, chave_envio: CHAVE.toUpperCase() });
    assert.equal(b.status, 200);
    assert.deepEqual(b.corpo, (await ler(env, 1)).corpo);
    assert.equal(b.corpo.pedido.pago_centavos, 8600);
  }
  assert.deepEqual(pagamentosDoBanco(env), antes);
});

test("pagamento: dois envios ao mesmo tempo gravam um só", async () => {
  const env = criarEnv();
  const corpo = { valor_centavos: 3500, chave_envio: CHAVE };
  let outro;
  antesDeGravar(env, async () => { outro = await criarPagamento(env, 1, corpo); });
  const r = await criarPagamento(env, 1, corpo);
  assert.deepEqual([outro.status, r.status], [201, 200]);
  assert.deepEqual(r.corpo, outro.corpo);
  assert.equal(r.corpo.pedido.pagamentos.length, 2);
});

test("pagamento: chave de pagamento removido dá 404; a de outro pedido dá 400, sem os dados dele", async () => {
  const env = criarEnv();
  const { corpo: { pedido } } = await criarPagamento(env, 1, { valor_centavos: 3500, chave_envio: CHAVE });
  const outro = await criarPagamento(env, 2, { valor_centavos: 3500, chave_envio: CHAVE });
  conferirErro(outro, "chave_envio");
  assert.equal(outro.corpo.pedido, undefined);
  await excluirPagamento(env, pedido.pagamentos.at(-1).id);
  const antes = pagamentosDoBanco(env);
  assert.equal((await criarPagamento(env, 1, { valor_centavos: 3500, chave_envio: CHAVE })).status, 404);
  assert.deepEqual(pagamentosDoBanco(env), antes);
});

test("pagamento removido registra quem removeu", async () => {
  const env = criarEnv();
  await excluirPagamento(env, 1);
  const p = pagamentosDoBanco(env)[0];
  assert.ok(p.excluido_em);
  assert.equal(p.excluido_por, "dev@exemplo.com");
});

test("dia de entrega de outro ano: 400 no campo, ao criar e ao mudar", async () => {
  const env = criarEnv();
  const antes = foto(env);
  conferirErro(await criar(env, novo({ dia_entrega: "2026-03-27" })), "dia_entrega");
  conferirErro(await criar(env, novo({ temporada: 2026, dia_entrega: "2027-03-26" })), "dia_entrega");
  conferirErro(await alterar(env, 1, { versao: 1, dia_entrega: "1027-03-26" }), "dia_entrega");
  conferirErro(await alterar(env, 5, { versao: 1, dia_entrega: "2027-04-03" }), "dia_entrega");
  assert.deepEqual(foto(env), antes);
  assert.equal((await alterar(env, 5, { versao: 1, dia_entrega: "2026-04-04" })).status, 200);
});

test("dia de outro ano já gravado não trava as outras mudanças; os dados fictícios seguem a regra", async () => {
  const env = criarEnv();
  const fora = "SELECT COUNT(*) AS n FROM pedidos WHERE dia_entrega IS NOT NULL AND substr(dia_entrega, 1, 4) <> CAST(temporada AS TEXT)";
  assert.equal(env.DB.sqlite.prepare(fora).get().n, 0);
  env.DB.sqlite.exec("UPDATE pedidos SET dia_entrega = '2026-03-27' WHERE id = 1");
  const r = await alterar(env, 1, { versao: 1, dia_entrega: "2026-03-27", turno: "Noite" });
  assert.equal(r.status, 200);
  assert.equal(r.corpo.pedido.turno, "Noite");
  assert.equal((await alterar(env, 1, { versao: 2, dia_entrega: null })).status, 200);
});

test("pedido novo para cliente já excluído: 400 no cliente e nada é gravado", async () => {
  const env = criarEnv();
  env.DB.sqlite.exec("UPDATE clientes SET excluido_em = '2027-01-01T00:00:00.000Z' WHERE id = 1");
  const antes = foto(env);
  conferirErro(await criar(env, novo()), "cliente_id");
  assert.deepEqual(foto(env), antes);
});

test("status do item: muda só o status, sem alterar a versão", async () => {
  const env = criarEnv();
  const antes = (await ler(env, 1)).corpo.pedido;
  const r = await mudarStatus(env, 1, { status: "entregue", preco_centavos: 1 });
  assert.equal(r.status, 200);
  antes.itens[0].status = "entregue";
  assert.deepEqual(r.corpo.pedido, antes);
  for (const status of ["pronto", null, 1]) conferirErro(await mudarStatus(env, 1, { status }), "status");
  assert.equal((await mudarStatus(env, 999, { status: "feito" })).status, 404);
});

test("cidade fora da lista é recusada no pedido e no cliente; o pedido antigo aceita outras mudanças", async () => {
  const env = criarEnv();
  const r = await criar(env, novo({ cidade: "Abaeté" }));
  assert.equal(r.status, 400);
  assert.deepEqual(r.corpo.erro.campos, { cidade: "Escolha Dores ou Divinópolis." });
  const c = await criar(env, novo({ cliente_id: null, cliente: { nome: "Bia", cidade: "Abaeté" } }));
  assert.deepEqual(Object.keys(c.corpo.erro.campos), ["cliente.cidade"]);

  env.DB.sqlite.exec("UPDATE pedidos SET cidade = 'Abaeté' WHERE id = 1");
  const { pedido } = (await ler(env, 1)).corpo;
  const p = await alterar(env, 1, { versao: pedido.versao, observacao: "x" });
  assert.equal(p.status, 200);
  assert.equal(p.corpo.pedido.cidade, "Abaeté");
});

// ── Limites ─────────────────────────────────────────────────────────────────

test("limites: texto até 1.000 caracteres, 50 itens e 50 pagamentos; acima disso, nada é gravado", async () => {
  const env = criarEnv(), antes = foto(env);
  const longo = "a".repeat(1001), pago = { valor_centavos: 100 };
  const cliente = { nome: longo, endereco: longo, observacao: longo };
  conferirErro(await criar(env, novo({ cliente_id: undefined, cliente })), ["cliente.nome", "cliente.endereco", "cliente.observacao"]);
  conferirErro(await criar(env, novo({ observacao: longo, itens: [{ ...COLHER, observacao: longo }] })), ["observacao", "itens.0.observacao"]);
  conferirErro(await criar(env, novo({ itens: Array(51).fill(COLHER) })), "itens");
  conferirErro(await criar(env, novo({ pagamentos: Array(51).fill(pago) })), "pagamentos");
  assert.deepEqual(foto(env), antes);

  const r = await criar(env, novo({
    observacao: ` ${"a".repeat(1000)} `, itens: Array(50).fill(COLHER), pagamentos: Array(50).fill(pago),
  }));
  assert.equal(r.status, 201);
  const { observacao, itens, pagamentos } = r.corpo.pedido;
  assert.deepEqual([observacao.length, itens.length, pagamentos.length], [1000, 50, 50]);

  const { id, versao } = r.corpo.pedido;
  const demais = [...itens.map(i => ({ id: i.id })), COLHER];
  conferirErro(await alterar(env, id, { versao, itens: demais }), "itens");
});
