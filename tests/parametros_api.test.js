// API dos parâmetros: leitura, gravação, versão e efeito nas contas.
import test from "node:test";
import assert from "node:assert/strict";
import { chamar, criarEnv } from "./apoio/api.js";
import * as rota from "../functions/api/parametros.js";
import * as catalogo from "../functions/api/catalogo.js";
import * as metricas from "../functions/api/metricas.js";

const ler = async (env, t = "") => (await chamar(env, rota, "GET", `/api/parametros?temporada=${t}`)).corpo;
const mudar = (env, corpo) => chamar(env, rota, "PATCH", "/api/parametros", { corpo });
const receita = (p, id) => p.receitas.find(r => r.id === id);
const foto = env => JSON.stringify(["consumo", "receitas", "receita_ingredientes", "precos", "recheios", "temporadas", "parametros"]
  .map(t => env.DB.sqlite.prepare(`SELECT * FROM ${t}`).all()));

test("lê receitas em ovos por receita e docinhos em unidades por ovo", async () => {
  const p = await ler(criarEnv());
  assert.deepEqual([p.temporada, p.versao, p.taxa_entrega_centavos, p.sinal_percentual], [2027, 1, null, 50]);
  const brigadeiro = receita(p, 1);
  assert.deepEqual(brigadeiro.rende, { Colher: 3, Trufado: 4 });
  assert.deepEqual(brigadeiro.recheios, [1, 2, 7]);
  assert.deepEqual(brigadeiro.ingredientes[1], { ingrediente_id: 2, quantidade: 2 });
  assert.equal(brigadeiro.confirmado, 0);
  assert.equal(receita(p, 5).rendimento_unidades, 20);
  assert.deepEqual(receita(p, 5).rende, {});
  assert.equal(p.consumo.find(c => c.alvo === "docinho" && c.alvo_id === 2).quantidade, 7);
  assert.ok(!p.consumo.some(c => c.alvo === "recheio" && c.receita_id), "a massa fica na receita");
  assert.equal(p.recheios.find(r => r.id === 9).ativo, 0);
  assert.equal((await chamar(criarEnv(), rota, "GET", "/api/parametros?temporada=1999")).status, 400);
});

test("rendimento e ingredientes mudam as contas das métricas", async () => {
  const env = criarEnv();
  const ingredientes = async () => Object.fromEntries((await chamar(env, metricas, "GET", "/api/metricas")).corpo.ingredientes.map(i => [i.nome, i.quantidade]));
  const antes = await ingredientes();
  const p = await ler(env);
  // Metade do rendimento em todas as massas dobra o creme de leite, que só vai nelas.
  const receitas = p.receitas.filter(r => r.categoria === "recheio").map(r => ({ id: r.id, rende: { Colher: r.rende.Colher / 2, Trufado: r.rende.Trufado / 2 } }));
  const r = await mudar(env, { versao: 1, receitas });
  assert.equal(r.status, 200);
  assert.deepEqual([r.corpo.versao, receita(r.corpo, 1).rende.Colher, receita(r.corpo, 1).confirmado], [2, 1.5, 1]);
  const depois = await ingredientes();
  assert.ok(antes["Creme de Leite"] > 0 && Math.abs(depois["Creme de Leite"] - 2 * antes["Creme de Leite"]) < 1e-9);

  const troca = await mudar(env, { versao: 2, receitas: [{ id: 1, ingredientes: [{ ingrediente_id: 1, quantidade: 1.5 }, { ingrediente_id: 8, quantidade: 30 }] }] });
  assert.deepEqual(receita(troca.corpo, 1).ingredientes, [{ ingrediente_id: 1, quantidade: 1.5 }, { ingrediente_id: 8, quantidade: 30 }]);
  assert.equal(receita(troca.corpo, 1).rende.Colher, 1.5, "o rendimento fica");
});

test("rendimento do docinho muda a fração, não as unidades por ovo; as duas mudanças podem vir juntas", async () => {
  const env = criarEnv();
  const antes = await ler(env);
  const linha = antes.consumo.find(c => c.alvo === "docinho" && c.alvo_id === 2);
  const so = (await mudar(env, { versao: 1, receitas: [{ id: 5, rendimento_unidades: 28 }] })).corpo;
  assert.deepEqual(so.consumo.map(c => c.quantidade), antes.consumo.map(c => c.quantidade));
  const fracao = () => env.DB.sqlite.prepare("SELECT quantidade FROM consumo WHERE id = ?").get(linha.id).quantidade;
  assert.ok(Math.abs(fracao() - 7 / 28) < 1e-12);
  const junto = (await mudar(env, { versao: 2, consumo: [{ id: linha.id, quantidade: 5 }], receitas: [{ id: 5, rendimento_unidades: 25 }] })).corpo;
  assert.equal(junto.consumo.find(c => c.id === linha.id).quantidade, 5);
  assert.ok(Math.abs(fracao() - 0.2) < 1e-12);
});

test("receita de docinho e quantidade por ovo são conferidas em separado", async () => {
  const env = criarEnv(), antes = await ler(env), linha = antes.consumo.find(c => c.receita_id === 5);
  assert.ok(antes.receitas.every(r => r.confirmado === 0) && antes.consumo.every(c => c.confirmado === 0), "tudo começa a conferir");
  const so = (await mudar(env, { versao: 1, receitas: [{ id: 5 }] })).corpo;
  assert.deepEqual(so.receitas.filter(r => r.confirmado).map(r => r.id), [5]);
  assert.equal(so.consumo.find(c => c.id === linha.id).confirmado, 0);
  const depois = (await mudar(env, { versao: 2, consumo: [{ id: linha.id, quantidade: linha.quantidade }] })).corpo;
  assert.equal(depois.consumo.find(c => c.id === linha.id).confirmado, 1);
});

test("valores e cardápio chegam ao catálogo do cadastro", async () => {
  const env = criarEnv();
  const r = await mudar(env, {
    versao: 1, taxa_entrega_centavos: 800, sinal_percentual: 40, precos: [{ tipo_ovo: "Trufado", faixa: "premium", preco_centavos: 8500 }],
    recheios: [{ id: 5, faixa: "premium" }, { id: 7, ativo: 0 }], cascas: [{ id: 4, ativo: 0 }],
  });
  assert.equal(r.status, 200);
  const c = (await chamar(env, catalogo, "GET", "/api/catalogo")).corpo;
  assert.deepEqual([c.taxa_entrega_centavos, c.sinal_percentual], [800, 40]);
  assert.equal(c.precos.find(p => p.tipo_ovo === "Trufado" && p.faixa === "premium").preco_centavos, 8500);
  assert.equal(c.recheios.find(x => x.id === 5).faixa, "premium");
  assert.ok(!c.recheios.some(x => x.id === 7) && c.inativos.recheios.some(x => x.id === 7));
  assert.equal(c.cascas.length, 3);
  const antigo = (await chamar(env, catalogo, "GET", "/api/catalogo?temporada=2026")).corpo;
  assert.equal(antigo.taxa_entrega_centavos, null);
  assert.equal(antigo.precos.find(p => p.tipo_ovo === "Trufado" && p.faixa === "premium").preco_centavos, 7500);
  assert.equal((await mudar(env, { versao: 2, taxa_entrega_centavos: null })).corpo.taxa_entrega_centavos, null);
});

test("preço: começa a conferir; enviado, mesmo igual, passa a conferido; temporada passada já está", async () => {
  const env = criarEnv(), conferidos = p => p.precos.filter(x => x.confirmado).map(x => `${x.tipo_ovo}.${x.faixa}`);
  assert.deepEqual(conferidos(await ler(env)), []);
  const antigos = await ler(env, "2026");
  assert.equal(conferidos(antigos).length, antigos.precos.length);
  const r = await mudar(env, { versao: 1, precos: [{ tipo_ovo: "Colher", faixa: "normal", preco_centavos: 7500 }] });
  assert.deepEqual([r.status, conferidos(r.corpo)], [200, ["Colher.normal"]]);
});

test("chave Pix: grava sem espaços nas pontas, vale para qualquer temporada e vazia vira null", async () => {
  const env = criarEnv();
  assert.equal((await ler(env)).pix_chave, null);
  assert.equal((await mudar(env, { versao: 1, pix_chave: "  pix@exemplo.com " })).corpo.pix_chave, "pix@exemplo.com");
  assert.equal((await ler(env, "2026")).pix_chave, "pix@exemplo.com");
  assert.equal((await mudar(env, { versao: 2, sinal_percentual: 40 })).corpo.pix_chave, "pix@exemplo.com", "omitida, não muda");
  assert.equal((await mudar(env, { versao: 3, pix_chave: " " })).corpo.pix_chave, null);
});

test("versão antiga dá 409 e não grava nada", async () => {
  const env = criarEnv();
  await mudar(env, { versao: 1, sinal_percentual: 30 });
  const antes = foto(env);
  const r = await mudar(env, {
    versao: 1, sinal_percentual: 60, taxa_entrega_centavos: 1, pix_chave: "outra@exemplo.com", precos: [{ tipo_ovo: "Colher", faixa: "normal", preco_centavos: 1 }],
    recheios: [{ id: 1, ativo: 0, faixa: "premium" }], consumo: [{ id: 21, quantidade: 1 }],
    receitas: [{ id: 1, rende: { Colher: 9 }, ingredientes: [{ ingrediente_id: 1, quantidade: 9 }] }, { id: 5, rendimento_unidades: 9 }],
  });
  assert.deepEqual([r.status, r.corpo.erro.codigo], [409, "versao_desatualizada"]);
  assert.equal(foto(env), antes);
});

test("valores ruins dão 400 no campo e não gravam nada", async () => {
  const env = criarEnv(), antes = foto(env);
  const ruins = [
    [{ versao: undefined }, "versao"], [{ taxa_entrega_centavos: -1 }, "taxa_entrega_centavos"],
    [{ sinal_percentual: 0 }, "sinal_percentual"], [{ sinal_percentual: null }, "sinal_percentual"],
    [{ pix_chave: 123 }, "pix_chave"], [{ pix_chave: "x".repeat(78) }, "pix_chave"], [{ pix_chave: "a\nb" }, "pix_chave"],
    [{ precos: [{ tipo_ovo: "Colher", faixa: "normal" }] }, "precos.Colher.normal"],
    [{ precos: [{ tipo_ovo: "Colher", faixa: "x'; DROP TABLE precos;--", preco_centavos: 1 }] }, "precos.Colher.x'; DROP TABLE precos;--"],
    [{ precos: "x" }, "precos"], [{ receitas: [null] }, "receitas"], [{ receitas: [{ id: 99 }] }, "receitas.99"],
    [{ receitas: [{ id: 1, rende: { Colher: 0 } }] }, "receitas.1.rende.Colher"],
    [{ receitas: [{ id: 5, rendimento_unidades: 2.5 }] }, "receitas.5.rendimento_unidades"],
    [{ receitas: [{ id: 1, ingredientes: [] }] }, "receitas.1.ingredientes"],
    [{ receitas: [{ id: 1, ingredientes: [{ ingrediente_id: 1, quantidade: "2" }] }] }, "receitas.1.ingredientes.1"],
    [{ receitas: [{ id: 1, ingredientes: [{ ingrediente_id: 1, quantidade: 1 }, { ingrediente_id: 1, quantidade: 2 }] }] }, "ingredientes"],
    [{ consumo: [{ id: 1, quantidade: 2 }] }, "consumo.1"], // massa do recheio só muda pela receita
    [{ consumo: [{ id: 21, quantidade: 0 }] }, "consumo.21"],
    [{ recheios: [{ id: 1, faixa: "ouro" }] }, "recheios.1.faixa"],
    [{ chocolates: [{ id: 1, ativo: 0 }, { id: 2, ativo: 0 }] }, "chocolates"],
  ];
  for (const [corpo, campo] of ruins) {
    const r = await mudar(env, { versao: 1, sinal_percentual: 77, ...corpo });
    assert.equal(r.status, 400, campo);
    assert.ok(r.corpo.erro.campos[campo], `${campo}: ${JSON.stringify(r.corpo.erro.campos)}`);
  }
  assert.equal(foto(env), antes);
});
