import test from "node:test";
import assert from "node:assert/strict";
import { chamar, criarEnv } from "./apoio/api.js";
import * as lista from "../functions/api/clientes/index.js";
import * as um from "../functions/api/clientes/[id].js";

const URL_BASE = "/api/clientes";
const buscar = (env, busca) => chamar(env, lista, "GET", `${URL_BASE}?busca=${encodeURIComponent(busca)}`);
const ids = async (env, busca) => {
  const r = await buscar(env, busca);
  assert.equal(r.status, 200, busca);
  return r.corpo.clientes.map(c => c.id);
};
const obter = (env, id) => chamar(env, um, "GET", `${URL_BASE}/${id}`, { params: { id: String(id) } });
const criar = (env, corpo) => chamar(env, lista, "POST", URL_BASE, { corpo });
const alterar = (env, id, corpo) =>
  chamar(env, um, "PATCH", `${URL_BASE}/${id}`, { corpo, params: { id: String(id) } });
const linha = (env, id) => ({ ...env.DB.sqlite.prepare("SELECT * FROM clientes WHERE id = ?").get(id) });
const total = env => env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM clientes").get().n;
const excluir = (env, id) =>
  env.DB.sqlite.prepare("UPDATE clientes SET excluido_em = '2027-01-01T00:00:00.000Z' WHERE id = ?").run(id);

test("busca por nome ignora acento e maiúscula", async () => {
  const env = criarEnv();
  for (const b of ["jose", "JOSÉ", "  José  ", "jose\u0301"]) assert.deepEqual(await ids(env, b), [2], b);
  assert.deepEqual(await ids(env, "marcia amostra"), [3]);
  assert.deepEqual((await buscar(env, "jose")).corpo.clientes[0], {
    id: 2, nome: "José Teste", telefone: "37900000002", endereco: "Avenida Modelo 20",
    cidade: "Cidade Teste", observacao: null, versao: 1,
  });
});

test("busca por telefone aceita formatação, com ou sem 55, e trecho", async () => {
  const env = criarEnv();
  for (const b of ["37900000001", "(37) 90000-0001", "+55 37 90000-0001", "5537900000001", "0001", "55379000000 01"]) {
    assert.deepEqual(await ids(env, b), [1], b);
  }
  assert.deepEqual(await ids(env, "+55 37"), [1, 4, 2]);
  assert.deepEqual(await ids(env, "+55"), []);
});

test("busca que não é telefone não casa pelos dígitos; % e _ são texto comum", async () => {
  const env = criarEnv();
  for (const b of ["zz", "%%", "__", "a%o", "()", "--", "Ana 3", "37%", "9_0", "' OR 1=1"]) {
    assert.deepEqual(await ids(env, b), [], b);
  }
  const { cliente } = (await criar(env, { nome: "Loja 100% Doce_Teste" })).corpo;
  assert.deepEqual(await ids(env, "0%"), [cliente.id]);
  assert.deepEqual(await ids(env, "e_t"), [cliente.id]);
});

test("busca com menos de 2 caracteres dá 400", async () => {
  const env = criarEnv();
  for (const b of ["", "a", " a ", "\u0301\u0301"]) {
    const r = await buscar(env, b);
    assert.equal(r.status, 400);
    assert.ok(r.corpo.erro.campos.busca);
  }
  assert.equal((await chamar(env, lista, "GET", URL_BASE)).status, 400);
});

test("busca traz até 20, em ordem de nome, sem excluídos", async () => {
  const env = criarEnv();
  const inserir = env.DB.sqlite.prepare("INSERT INTO clientes (nome) VALUES (?)");
  for (let i = 25; i >= 1; i--) inserir.run(`Lote ${String(i).padStart(2, "0")}`);
  inserir.run("Élote");
  const nomes = (await buscar(env, "lote")).corpo.clientes.map(c => c.nome);
  assert.equal(nomes.length, 20);
  assert.deepEqual(nomes.slice(0, 3), ["Élote", "Lote 01", "Lote 02"]);

  excluir(env, 1);
  assert.deepEqual(await ids(env, "ana exemplo"), []);
  assert.deepEqual(await ids(env, "37900000001"), []);
});

test("GET por id: existente, excluído, inexistente e id inválido", async () => {
  const env = criarEnv();
  assert.equal((await obter(env, 1)).corpo.cliente.nome, "Ana Exemplo");
  excluir(env, 1);
  for (const id of [1, 999, "abc", "0", "-1", "1.5", "1 OR 1=1"]) {
    const r = await obter(env, id);
    assert.equal(r.status, 404, String(id));
    assert.equal(r.corpo.erro.codigo, "nao_encontrado");
  }
  assert.equal((await alterar(env, "abc", { versao: 1, nome: "X" })).status, 404);
});

test("POST só com nome; opcionais viram null e a autoria vem do login", async () => {
  const env = criarEnv();
  const r = await criar(env, {
    nome: "  Bia Exemplo ", endereco: "", cidade: "   ", id: 77, versao: 9, criado_por: "falso@exemplo.com",
  });
  assert.equal(r.status, 201);
  const { id, ...resto } = r.corpo.cliente;
  assert.notEqual(id, 77);
  assert.deepEqual(resto, {
    nome: "Bia Exemplo", telefone: null, endereco: null, cidade: null, observacao: null, versao: 1,
  });
  assert.equal(linha(env, id).criado_por, "dev@exemplo.com");
});

test("aspas e HTML são gravados literalmente", async () => {
  const env = criarEnv();
  const dados = { nome: `D'Ávila "Teste" <script>alert(1)</script>`, observacao: "'); DROP TABLE clientes;-- &amp;" };
  const { cliente } = (await criar(env, dados)).corpo;
  assert.equal(cliente.nome, dados.nome);
  assert.equal(linha(env, cliente.id).observacao, dados.observacao);
  assert.deepEqual(await ids(env, `"teste" <script>`), [cliente.id]);
});

test("telefone é normalizado conforme o contrato", async () => {
  const casos = {
    "(37) 98888-0001": "37988880001", "+55 (37) 98888-0002": "37988880002", "553732220003": "3732220003",
    "55988880004": "55988880004", "\u202a+55 37 98888\u20110005\u202c": "37988880005", "  ": null,
  };
  const env = criarEnv();
  for (const [enviado, gravado] of Object.entries(casos)) {
    const r = await criar(env, { nome: "Teste", telefone: enviado });
    assert.equal(r.status, 201, enviado);
    assert.equal(r.corpo.cliente.telefone, gravado);
  }
  const antes = total(env);
  for (const ruim of ["98888-0001", "123456789012", "5537988880001234", "sem telefone", "379888800O11", 37988880001]) {
    const r = await criar(env, { nome: "Teste", telefone: ruim });
    assert.equal(r.status, 400, String(ruim));
    assert.ok(r.corpo.erro.campos.telefone);
  }
  assert.equal(total(env), antes);
});

test("POST recusa nome vazio, tipos errados e corpo que não é objeto", async () => {
  const env = criarEnv();
  const antes = total(env);
  for (const corpo of [{}, { nome: null }, { nome: "  " }, { nome: 5 }]) {
    const r = await criar(env, corpo);
    assert.equal(r.status, 400);
    assert.ok(r.corpo.erro.campos.nome);
  }
  const varios = await criar(env, { nome: "", cidade: 1, observacao: {} });
  assert.deepEqual(Object.keys(varios.corpo.erro.campos), ["nome", "cidade", "observacao"]);
  for (const corpo of [[], null, "texto", 1]) {
    assert.equal((await criar(env, corpo)).status, 400);
    assert.equal((await alterar(env, 1, corpo)).status, 400);
  }
  const semTipo = await chamar(env, lista, "POST", URL_BASE,
    { corpo: { nome: "X" }, headers: { "Content-Type": "text/plain" } });
  assert.equal(semTipo.status, 415);
  assert.equal(total(env), antes);
});

test("telefone repetido dá 409 com cliente_id, no POST e no PATCH", async () => {
  const env = criarEnv();
  const antes = linha(env, 2);
  for (const r of [
    await criar(env, { nome: "Outra", telefone: "+55 (37) 90000-0001" }),
    await alterar(env, 2, { versao: 1, nome: "Mudou", telefone: "37900000001" }),
  ]) {
    assert.equal(r.status, 409);
    assert.equal(r.corpo.erro.codigo, "telefone_em_uso");
    assert.equal(r.corpo.erro.cliente_id, 1);
  }
  assert.deepEqual(linha(env, 2), antes);
  // Reenviar o próprio telefone não é conflito.
  assert.equal((await alterar(env, 1, { versao: 1, telefone: "(37) 90000-0001" })).status, 200);
});

test("dois envios simultâneos com o mesmo telefone: um entra, o outro recebe 409", async () => {
  const env = criarEnv();
  const corpo = { nome: "Dupla", telefone: "37977770001" };
  const [a, b] = (await Promise.all([criar(env, corpo), criar(env, corpo)])).sort((x, y) => x.status - y.status);
  assert.deepEqual([a.status, b.status], [201, 409]);
  assert.equal(b.corpo.erro.cliente_id, a.corpo.cliente.id);
});

test("telefone de cliente excluído pode ser reutilizado", async () => {
  const env = criarEnv();
  excluir(env, 1);
  assert.equal((await criar(env, { nome: "Nova", telefone: "37900000001" })).status, 201);
});

test("PATCH muda só o enviado, limpa com null e registra a autoria", async () => {
  const env = criarEnv();
  const r = await alterar(env, 1, {
    versao: 1, endereco: null, cidade: " Nova Cidade ", alterado_por: "falso@exemplo.com", excluido_em: "x", origem: "x",
  });
  assert.equal(r.status, 200);
  assert.deepEqual(r.corpo.cliente, {
    id: 1, nome: "Ana Exemplo", telefone: "37900000001", endereco: null,
    cidade: "Nova Cidade", observacao: null, versao: 2,
  });
  const l = linha(env, 1);
  assert.equal(l.alterado_por, "dev@exemplo.com");
  assert.match(l.alterado_em, /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/);
  assert.equal(l.excluido_em, null);
  assert.equal(l.origem, "cadastro");
  assert.equal((await alterar(env, 1, { versao: 2, telefone: null })).corpo.cliente.telefone, null);
});

test("PATCH: versão antiga dá 409 e nada muda; inexistente e excluído dão 404", async () => {
  const env = criarEnv();
  assert.equal((await alterar(env, 1, { versao: 1, nome: "Primeira" })).status, 200);
  const antes = linha(env, 1);
  // Mesmo com telefone repetido, a versão antiga é o erro que importa.
  for (const corpo of [{ versao: 1, nome: "Segunda" }, { versao: 1, telefone: "37900000002" }, { versao: 3, nome: "X" }]) {
    const r = await alterar(env, 1, corpo);
    assert.equal(r.status, 409);
    assert.equal(r.corpo.erro.codigo, "versao_desatualizada");
  }
  assert.deepEqual(linha(env, 1), antes);

  excluir(env, 2);
  for (const id of [2, 999]) assert.equal((await alterar(env, id, { versao: 1, nome: "X" })).status, 404);
});

test("PATCH recusa nome vazio e versão ausente ou inválida", async () => {
  const env = criarEnv();
  const antes = linha(env, 1);
  for (const nome of ["", "  ", null]) {
    assert.ok((await alterar(env, 1, { versao: 1, nome })).corpo.erro.campos.nome);
  }
  for (const versao of [undefined, null, "1", 0, 1.5]) {
    const r = await alterar(env, 1, { versao, nome: "X" });
    assert.equal(r.status, 400);
    assert.ok(r.corpo.erro.campos.versao);
  }
  assert.deepEqual(linha(env, 1), antes);
});

test("PATCH apaga as coordenadas só quando endereço ou cidade muda de fato", async () => {
  const igual = { endereco: "Rua Fictícia 10", cidade: "Cidade Teste" };
  const casos = [
    ["endereço diferente", { endereco: "Rua Nova 1" }, false],
    ["cidade diferente", { cidade: "Outra Cidade" }, false],
    ["endereço igual e cidade diferente", { ...igual, cidade: "Outra Cidade" }, false],
    ["endereço diferente e cidade igual", { ...igual, endereco: "Rua Nova 1" }, false],
    ["endereço limpo", { endereco: null }, false],
    ["valores iguais", igual, true],
    ["igual após tirar os espaços", { endereco: " Rua Fictícia 10 " }, true],
    ["campos omitidos", { nome: "Ana Nova", telefone: null }, true],
  ];
  for (const [nome, campos, mantem] of casos) {
    const env = criarEnv();
    env.DB.sqlite.exec("UPDATE clientes SET lat = -20.5, lon = -44.5");
    const r = await alterar(env, 1, { versao: 1, ...campos });
    assert.equal(r.status, 200, nome);
    const { lat, lon, versao } = linha(env, 1);
    assert.deepEqual([lat, lon, versao], mantem ? [-20.5, -44.5, 2] : [null, null, 2], nome);
    assert.equal(linha(env, 2).lat, -20.5, nome);
  }

  // Endereço que já era null e continua null não mudou.
  const env = criarEnv();
  env.DB.sqlite.exec("UPDATE clientes SET lat = -20.5, lon = -44.5");
  assert.equal((await alterar(env, 3, { versao: 1, endereco: null })).status, 200);
  assert.equal(linha(env, 3).lat, -20.5);

  // Nos dois tipos de 409, nada muda.
  const antes = linha(env, 1);
  for (const corpo of [{ versao: 9, endereco: "Rua Nova 1" }, { versao: 1, endereco: "Rua Nova 1", telefone: "37900000002" }]) {
    assert.equal((await alterar(env, 1, corpo)).status, 409);
    assert.deepEqual(linha(env, 1), antes);
  }
});
