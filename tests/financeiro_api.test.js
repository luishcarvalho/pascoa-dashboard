import test from "node:test";
import assert from "node:assert/strict";
import { chamar, criarEnv } from "./apoio/api.js";
import * as rota from "../functions/api/financeiro.js";

const ler = async (env, consulta = "") => {
  const r = await chamar(env, rota, "GET", `/api/financeiro${consulta}`);
  assert.equal(r.status, 200);
  return r.corpo;
};
const soma = (lista, campo = "total_centavos") => lista.reduce((s, l) => s + l[campo], 0);
const executar = (env, sql) => { env.DB.sqlite.exec(sql); return env; };
const vazio = (sql = "") => executar(criarEnv(),
  `DELETE FROM pagamentos; DELETE FROM itens; DELETE FROM pedidos; DELETE FROM gastos; ${sql}`);

/** As partes precisam fechar com os totais. */
function fechar(f, taxas) {
  assert.equal(soma(f.por_dia), f.receita_centavos, "por_dia");
  assert.equal(soma(f.por_dia, "recebido_centavos"), f.recebido_centavos, "por_dia recebido");
  assert.equal(soma(f.por_dia, "faltante_centavos"), f.a_receber_centavos, "por_dia faltante");
  assert.equal(soma(f.por_cidade), f.receita_centavos, "por_cidade");
  assert.equal(soma(f.por_cidade, "pedidos"), soma(f.por_dia, "pedidos"), "pedidos");
  assert.equal(soma(f.por_recheio) + taxas, f.receita_centavos, "por_recheio + taxas");
  assert.equal(soma(f.por_recheio, "ovos"), soma(f.por_dia, "ovos"), "ovos");
  assert.equal(soma(f.por_metodo), f.recebido_centavos, "por_metodo");
  assert.equal(soma(f.gastos_por_categoria), f.gastos_centavos, "gastos");
  assert.equal(soma(f.devedores, "faltante_centavos"), f.a_receber_centavos, "devedores");
}

test("dados de exemplo: todos os números conferidos à mão", async () => {
  const f = await ler(criarEnv());
  assert.deepEqual(f, {
    temporada: 2027,
    // 15500 (com taxa de 500) + 7000 + 7000 + 7500 + 7500
    receita_centavos: 44500, recebido_centavos: 12000, a_receber_centavos: 32500,
    gastos_centavos: 30400, caixa_centavos: -18400, lucro_previsto_centavos: 14100,
    por_dia: [
      { dia: "2027-03-26", pedidos: 2, ovos: 3, total_centavos: 22500, recebido_centavos: 12000, faltante_centavos: 10500 },
      { dia: "2027-03-27", pedidos: 1, ovos: 1, total_centavos: 7000, recebido_centavos: 0, faltante_centavos: 7000 },
      { dia: "2027-03-28", pedidos: 1, ovos: 1, total_centavos: 7500, recebido_centavos: 0, faltante_centavos: 7500 },
      { dia: null, pedidos: 1, ovos: 1, total_centavos: 7500, recebido_centavos: 0, faltante_centavos: 7500 },
    ],
    por_cidade: [
      { cidade: "Cidade Teste", pedidos: 3, total_centavos: 30000 }, { cidade: "Outra Cidade", pedidos: 2, total_centavos: 14500 },
    ],
    por_recheio: [
      { nome: "Brigadeiro", ovos: 1.5, total_centavos: 11000 }, { nome: "Maracujá", ovos: 1.5, total_centavos: 11000 },
      { nome: "Ferrero Rocher", ovos: 1, total_centavos: 7500 }, { nome: "Ninho com Nutella", ovos: 1, total_centavos: 7500 },
      { nome: "Kids", ovos: 1, total_centavos: 7000 },
    ],
    por_metodo: [{ metodo: "Dinheiro", total_centavos: 7000 }, { metodo: "Pix", total_centavos: 5000 }],
    gastos_por_categoria: [
      { categoria: "Embalagem", total_centavos: 15000 }, { categoria: "Matéria Prima", total_centavos: 14400 },
      { categoria: "Outros", total_centavos: 1000 },
    ],
    devedores: [
      { pedido_id: 1, numero: 1, cliente: "Ana Exemplo", dia_entrega: "2027-03-26", faltante_centavos: 10500 },
      { pedido_id: 4, numero: 4, cliente: "Cliente <b>HTML</b> & Cia", dia_entrega: "2027-03-28", faltante_centavos: 7500 },
      { pedido_id: 7, numero: 5, cliente: "Márcia Amostra", dia_entrega: null, faltante_centavos: 7500 },
      { pedido_id: 3, numero: 3, cliente: "Márcia Amostra", dia_entrega: "2027-03-27", faltante_centavos: 7000 },
    ],
  });
  fechar(f, 500);
});

test("pago a mais não reduz a dívida dos outros; excluídos não contam", async () => {
  const f = await ler(vazio(`
    INSERT INTO pedidos (id, temporada, dia_entrega, cidade, taxa_entrega_centavos, excluido_em) VALUES
      (1, 2027, '2027-03-26', 'Cidade Teste', 300, NULL), (2, 2027, '2027-03-26', NULL, 0, NULL),
      (3, 2027, '2027-03-27', 'Cidade Teste', 900, '2027-03-01T00:00:00Z');
    INSERT INTO itens (pedido_id, tipo_ovo, recheio_id, preco_centavos) VALUES
      (1, 'Colher', 1, 5000), (2, 'Colher', 1, 4000), (3, 'Colher', 1, 9999);
    INSERT INTO pagamentos (pedido_id, valor_centavos, metodo, excluido_em) VALUES
      (1, 6000, 'Pix', NULL), (2, 1000, NULL, NULL), (2, 3000, 'Pix', '2027-03-01T00:00:00Z'), (3, 9999, 'Cartão', NULL);
    INSERT INTO gastos (temporada, categoria, valor_total_centavos, excluido_em) VALUES
      (2027, 'Outros', 2000, NULL), (2027, NULL, 500, NULL), (2027, 'Outros', 7777, '2027-03-01T00:00:00Z'), (2026, 'Outros', 1, NULL);`));
  // Pedido 1: 5300, pagou 6000 (700 a mais). Pedido 2: 4000, pagou 1000, deve 3000.
  assert.deepEqual(
    [f.receita_centavos, f.recebido_centavos, f.a_receber_centavos, f.gastos_centavos, f.caixa_centavos, f.lucro_previsto_centavos],
    [9300, 7000, 3000, 2500, 4500, 6800]);
  assert.deepEqual(f.por_dia, [
    { dia: "2027-03-26", pedidos: 2, ovos: 2, total_centavos: 9300, recebido_centavos: 7000, faltante_centavos: 3000 }]);
  assert.deepEqual(f.devedores, [{ pedido_id: 2, numero: 2, cliente: null, dia_entrega: "2027-03-26", faltante_centavos: 3000 }]);
  assert.deepEqual(f.por_metodo, [{ metodo: "Pix", total_centavos: 6000 }, { metodo: null, total_centavos: 1000 }]);
  assert.deepEqual(f.por_cidade.map(c => c.cidade), ["Cidade Teste", null]);
  assert.deepEqual(f.gastos_por_categoria.map(c => c.categoria), ["Outros", null]);
  fechar(f, 300);
});

test("meio a meio com preço ímpar: o centavo fica na primeira metade", async () => {
  const f = await ler(vazio(`
    INSERT INTO pedidos (id, temporada) VALUES (1, 2027);
    INSERT INTO itens (pedido_id, tipo_ovo, recheio_id, recheio2_id, preco_centavos) VALUES
      (1, 'Colher', 5, 1, 7001), (1, 'Colher', 5, NULL, 100), (1, 'Colher', NULL, NULL, 50);`));
  assert.deepEqual(f.por_recheio, [
    { nome: "Maracujá", ovos: 1.5, total_centavos: 3601 }, { nome: "Brigadeiro", ovos: 0.5, total_centavos: 3500 },
    { nome: null, ovos: 1, total_centavos: 50 },
  ]);
  fechar(f, 0);
});

test("por cidade junta grafias da mesma cidade e mostra a mais usada", async () => {
  const f = await ler(vazio(`
    INSERT INTO pedidos (id, temporada, cidade) VALUES (1, 2027, 'divinopolis'), (2, 2027, 'Divinópolis'), (3, 2027, 'Divinópolis'),
      (4, 2027, 'DIVINÓPOLIS '), (5, 2027, 'Dores'), (6, 2027, NULL);
    INSERT INTO itens (pedido_id, tipo_ovo, recheio_id, preco_centavos) VALUES
      (1, 'Colher', 1, 9000), (2, 'Colher', 1, 100), (3, 'Colher', 1, 200), (4, 'Colher', 1, 300), (5, 'Colher', 1, 9500), (6, 'Colher', 1, 50);`));
  assert.deepEqual(f.por_cidade, [
    { cidade: "Divinópolis", pedidos: 4, total_centavos: 9600 }, { cidade: "Dores", pedidos: 1, total_centavos: 9500 },
    { cidade: null, pedidos: 1, total_centavos: 50 }]);
  fechar(f, 0);
});

test("temporada vazia traz zeros; temporada anterior só tem os dados dela; desconhecida dá 400", async () => {
  const f = await ler(vazio());
  for (const [campo, valor] of Object.entries(f)) {
    if (campo !== "temporada") assert.deepEqual(valor, Array.isArray(valor) ? [] : 0, campo);
  }
  const antiga = await ler(criarEnv(), "?temporada=2026");
  assert.deepEqual([antiga.temporada, antiga.receita_centavos, antiga.recebido_centavos, antiga.gastos_centavos], [2026, 7500, 7500, 0]);
  assert.deepEqual(antiga.devedores, []);
  fechar(antiga, 0);
  assert.equal((await chamar(criarEnv(), rota, "GET", "/api/financeiro?temporada=1999")).status, 400);
});

test("o número de consultas não cresce com os pedidos", async () => {
  const contar = async env => {
    let n = 0;
    const { prepare } = env.DB;
    env.DB.prepare = sql => { n++; return prepare(sql); };
    await ler(env);
    return n;
  };
  assert.equal(await contar(criarEnv()), await contar(vazio()));
});
