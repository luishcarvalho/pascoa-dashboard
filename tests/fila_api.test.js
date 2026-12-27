// Pronta entrega: fila, ovos prontos, venda e cancelamento. Contrato em docs/api.md. Dados fictícios.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chamar, criarEnv } from "./apoio/api.js";
import * as fila from "../functions/api/fila/index.js";
import * as pessoa from "../functions/api/fila/[id].js";
import * as ovos from "../functions/api/ovos_prontos/index.js";
import * as ovo from "../functions/api/ovos_prontos/[id].js";
import * as pedidos from "../functions/api/pedidos/index.js";
import * as pedido from "../functions/api/pedidos/[id].js";

const ler = async (env, q = "") => (await chamar(env, fila, "GET", `/api/fila${q}`)).corpo;
const entrar = (env, corpo) => chamar(env, fila, "POST", "/api/fila", { corpo: { chave_envio: randomUUID(), quantidade: 1, ...corpo } });
const mudar = (env, id, corpo) => chamar(env, pessoa, "PATCH", `/api/fila/${id}`, { corpo, params: { id: String(id) } });
const OVO = { tipo_ovo: "Colher", chocolate_id: 1, casca_id: 1, recheio_id: 1, docinho_id: null, infantil: 0 };
const extra = (env, corpo = {}) => chamar(env, ovos, "POST", "/api/ovos_prontos", { corpo: { chave_envio: randomUUID(), quantidade: 1, ovo: OVO, ...corpo } });
const retirar = (env, id) => chamar(env, ovo, "DELETE", `/api/ovos_prontos/${id}`, { params: { id: String(id) } });
const vender = (env, corpo) => chamar(env, pedidos, "POST", "/api/pedidos", { corpo: { chave_envio: randomUUID(), cliente: { nome: "Bia Exemplo" }, modalidade: "retirada", ...corpo } });
const cancelar = async (env, id) => {
  const { versao } = (await chamar(env, pedido, "GET", `/api/pedidos/${id}`, { params: { id: String(id) } })).corpo.pedido;
  return chamar(env, pedido, "DELETE", `/api/pedidos/${id}?versao=${versao}`, { params: { id: String(id) } });
};
const nomes = f => f.pessoas.map(p => p.nome);
const pausa = () => new Promise(r => setTimeout(r, 5)); // os momentos do banco têm milissegundos

test("fila por ordem de chegada; a mesma chave não duplica; dados conferidos", async () => {
  const env = criarEnv(), chave = randomUUID();
  assert.equal((await entrar(env, { nome: " Ana ", telefone: "(37) 90000-0001", quantidade: 2, observacao: "prefere Ninho", chave_envio: chave })).status, 201);
  await entrar(env, { nome: "Bia" });
  assert.equal((await entrar(env, { nome: "Outra", chave_envio: chave })).status, 200);
  const f = await ler(env);
  assert.deepEqual(nomes(f), ["Ana", "Bia"]);
  const { criado_em, ...ana } = f.pessoas[0];
  assert.deepEqual(ana, { id: 1, nome: "Ana", telefone: "37900000001", quantidade: 2, observacao: "prefere Ninho", versao: 1, passou: 0 });
  assert.deepEqual([f.temporada, f.ovos, f.sairam], [2027, [], []]);
  assert.deepEqual(nomes(await ler(env, "?temporada=2026")), []);

  const ruim = await entrar(env, { nome: " ", telefone: "123", quantidade: 0, chave_envio: "x" });
  assert.equal(ruim.status, 400);
  assert.deepEqual(Object.keys(ruim.corpo.erro.campos).sort(), ["chave_envio", "nome", "quantidade", "telefone"]);
});

test("corrigir, desistir e voltar no mesmo lugar, com conferência de versão", async () => {
  const env = criarEnv();
  for (const nome of ["Ana", "Bia", "Caio"]) await entrar(env, { nome });
  assert.equal((await mudar(env, 1, { versao: 1, quantidade: 3 })).status, 204);
  assert.equal((await mudar(env, 1, { versao: 1, na_fila: 0 })).corpo.erro.codigo, "versao_desatualizada");
  assert.equal((await mudar(env, 1, { na_fila: 0 })).status, 400);
  assert.equal((await mudar(env, 9, { versao: 1 })).status, 404);
  await mudar(env, 1, { versao: 2, na_fila: 0 });
  let f = await ler(env);
  assert.deepEqual(nomes(f), ["Bia", "Caio"]);
  assert.deepEqual([f.sairam[0].nome, f.sairam[0].motivo, f.sairam[0].quantidade], ["Ana", "desistiu", 3]);
  await mudar(env, 1, { versao: 3, na_fila: 1 });
  f = await ler(env);
  assert.deepEqual(nomes(f), ["Ana", "Bia", "Caio"]);
});

test("ovos extras iguais de uma vez, sem duplicar, e retirada", async () => {
  const env = criarEnv(), chave_envio = randomUUID();
  assert.deepEqual((await extra(env, { quantidade: 3, chave_envio })).corpo, { ovos: 3 });
  assert.equal((await extra(env, { quantidade: 3, chave_envio })).status, 200);
  let f = await ler(env);
  assert.equal(f.ovos.length, 3);
  assert.deepEqual(f.ovos[0], { id: 1, ...OVO, docinhos: null, recheio2_id: null, preco_centavos: 7500, observacao: null, pedido_origem_numero: null });
  assert.equal((await retirar(env, 2)).status, 204);
  assert.equal((await retirar(env, 2)).status, 404);
  f = await ler(env);
  assert.deepEqual(f.ovos.map(o => o.id), [1, 3]);
  const ruim = await extra(env, { ovo: { ...OVO, recheio_id: 999, casca_id: null } });
  assert.deepEqual(Object.keys(ruim.corpo.erro.campos), ["itens.0.casca_id", "itens.0.recheio_id"]);
  assert.equal((await extra(env, { ovo: null })).status, 400);
  assert.equal((await extra(env, { quantidade: 51 })).status, 400);
});

test("cancelar o pedido leva só os ovos feitos para a pronta entrega", async () => {
  const env = criarEnv(); // o pedido 1 tem um ovo a fazer e um feito, sem casca (dado antigo)
  assert.equal((await cancelar(env, 1)).status, 204);
  assert.equal((await cancelar(env, 4)).status, 204); // ovo já entregue
  const f = await ler(env);
  assert.equal(f.ovos.length, 1);
  const { id, ...feito } = f.ovos[0];
  assert.deepEqual(feito, {
    tipo_ovo: "Trufado", chocolate_id: 2, casca_id: null, recheio_id: 1, recheio2_id: null, docinho_id: null, docinhos: null, infantil: 0,
    preco_centavos: 7500, observacao: null, pedido_origem_numero: 1,
  });
  // O ovo antigo, incompleto, ainda pode ser vendido.
  assert.equal((await vender(env, { itens: [{ ovo_pronto_id: id }] })).status, 201);
});

test("com a versão errada, nem cancela nem cria ovo", async () => {
  const env = criarEnv();
  assert.equal((await chamar(env, pedido, "DELETE", "/api/pedidos/1?versao=9", { params: { id: "1" } })).status, 409);
  assert.deepEqual((await ler(env)).ovos, []);
});

test("venda: ovo entra feito no pedido, some da lista e a pessoa sai da fila", async () => {
  const env = criarEnv();
  await entrar(env, { nome: "Bia" });
  await extra(env, { quantidade: 2 });
  const corpo = { chave_envio: randomUUID(), fila_id: 1, itens: [{ ovo_pronto_id: 1, recheio_id: 3, preco_centavos: 6000 }, OVO] };
  const r = await vender(env, corpo);
  assert.equal(r.status, 201);
  // O ovo já existe: do corpo só valem o preço e a observação.
  assert.deepEqual(r.corpo.pedido.itens.map(i => [i.status, i.recheio_id, i.preco_centavos]), [["feito", 1, 6000], ["a_fazer", 1, 7500]]);
  assert.equal((await vender(env, corpo)).status, 200); // reenvio
  let f = await ler(env);
  assert.deepEqual([nomes(f), f.ovos.map(o => o.id)], [[], [2]]);
  assert.deepEqual([f.sairam[0].motivo, f.sairam[0].pedido], ["comprou", { id: r.corpo.pedido.id, numero: r.corpo.pedido.numero }]);
  assert.equal((await retirar(env, 1)).status, 404);

  // Cancelou: o ovo volta a ficar pronto, e a venda não segura a pessoa.
  await cancelar(env, r.corpo.pedido.id);
  f = await ler(env);
  assert.deepEqual([f.ovos.length, f.sairam[0].motivo, f.sairam[0].pedido], [2, "pedido_cancelado", null]);
  assert.equal(f.ovos[1].pedido_origem_numero, r.corpo.pedido.numero);
});

test("o mesmo ovo não é vendido duas vezes, nem a mesma pessoa atendida duas vezes", async () => {
  const env = criarEnv();
  await entrar(env, { nome: "Bia" });
  await extra(env, { quantidade: 3 });
  const total = () => env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM pedidos").get().n;
  const antes = total();
  const juntos = await Promise.all([vender(env, { itens: [{ ovo_pronto_id: 1 }] }), vender(env, { itens: [{ ovo_pronto_id: 1 }] })]);
  assert.deepEqual(juntos.map(r => r.status).sort(), [201, 409]);
  assert.equal(juntos.find(r => r.status === 409).corpo.erro.codigo, "ovo_indisponivel");
  assert.equal(total(), antes + 1);
  // Mesmo que a conferência não veja a tempo, o banco recusa.
  assert.throws(() => env.DB.sqlite.exec("INSERT INTO itens (pedido_id, tipo_ovo, ovo_pronto_id) VALUES (1, 'Colher', 1)"), /UNIQUE/);

  for (const ruim of [99, "2", 1.5]) assert.equal((await vender(env, { itens: [{ ovo_pronto_id: ruim }] })).status, 409);
  assert.equal((await vender(env, { itens: [{ ovo_pronto_id: 2 }, { ovo_pronto_id: 2 }] })).status, 400);
  assert.equal((await vender(env, { fila_id: 1, itens: [{ ovo_pronto_id: 2 }] })).status, 201);
  assert.equal((await vender(env, { fila_id: 1, itens: [{ ovo_pronto_id: 3 }] })).corpo.erro.codigo, "fila_atendida");
  assert.equal((await vender(env, { fila_id: 77, itens: [{ ovo_pronto_id: 3 }] })).status, 400);
  assert.deepEqual((await ler(env)).ovos.map(o => o.id), [3]);
});

test("passar a vez vale até entrar um ovo ou sair uma venda, e dá para desfazer", async () => {
  const env = criarEnv();
  for (const nome of ["Ana", "Bia"]) await entrar(env, { nome });
  await extra(env, { quantidade: 2 });
  const passou = async () => (await ler(env)).pessoas.map(p => p.passou);
  await pausa();
  await mudar(env, 1, { versao: 1, passou: 1 });
  assert.deepEqual(await passou(), [1, 0]);
  await mudar(env, 1, { versao: 2, passou: 0 });
  assert.deepEqual(await passou(), [0, 0]);
  await mudar(env, 1, { versao: 3, passou: 1 });
  await pausa();
  await vender(env, { fila_id: 2, itens: [{ ovo_pronto_id: 1 }] });
  assert.deepEqual(await passou(), [0]); // Ana é a primeira de novo
  await pausa();
  await mudar(env, 1, { versao: 4, passou: 1 });
  assert.deepEqual(await passou(), [1]);
  await pausa();
  await extra(env);
  assert.deepEqual(await passou(), [0]);
});
