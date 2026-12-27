// Tela de parâmetros ligada à API de verdade, com o banco fictício em memória.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { chamar, criarEnv } from "./apoio/api.js";
import * as rota from "../functions/api/parametros.js";

const FONTE = ["comum.js", "cadastro.js", "parametros.js"].map(n => readFileSync(new URL(`../site/${n}`, import.meta.url), "utf8")).join("\n");
const limpo = v => JSON.parse(JSON.stringify(v));

async function ambiente({ env = criarEnv(), guarda = {}, confirmar = () => true, rede = {} } = {}) {
  const escritas = [];
  const ctx = vm.createContext({
    console: { error() {} }, setTimeout, clearTimeout, crypto,
    fetch: async (url, { method, body }) => {
      if (rede.caiu) throw new TypeError("Failed to fetch");
      const corpo = body && JSON.parse(body);
      if (corpo) escritas.push(corpo);
      const r = await chamar(env, rota, method, url, { corpo });
      if (corpo && rede.perdeResposta) { rede.perdeResposta = false; throw new TypeError("Failed to fetch"); }
      return { status: r.status, ok: r.status < 400, json: async () => r.corpo };
    },
  });
  vm.runInContext(FONTE, ctx);
  ctx.opcoes = { confirmar, limiteMs: 1000, guarda: { getItem: k => guarda[k] ?? null, setItem: (k, v) => { guarda[k] = v; }, removeItem: k => { delete guarda[k]; } } };
  const par = vm.runInContext("criarParametros(opcoes)", ctx);
  await par.carregar();
  return { env, ctx, par, e: par.estado, guarda, escritas, rede, html: grupo => { if (grupo) par.abrirGrupo(grupo); return ctx.htmlTelaParametros(par.estado, par.contar()); } };
}

test("os quatro grupos mostram os valores do banco", async () => {
  const a = await ambiente();
  const receitas = a.html("receitas");
  assert.match(receitas, />Recheio de <span class="par-fim">Brigadeiro<svg.*?<\/h2>.*?<p class="cad-dica">Usada em Brigadeiro, Ferrero Rocher e Kids\./);
  assert.match(receitas, /data-campo="receitas\.1\.rende\.Trufado"[^>]*value="4"/s);
  assert.match(receitas, /data-campo="receitas\.5\.rendimento_unidades"[^>]*value="20"/s);
  assert.match(a.html("ovo"), /Nutella no Ferrero Rocher/);
  assert.doesNotMatch(a.html(), /Chocolate Preto/, "fora do cardápio não aparece");
  assert.match(a.html("valores"), /data-campo="precos\.Colher\.normal"[^>]*value="75,00"/s);
  assert.match(a.html("cardapio"), /aria-checked="false" data-acao="ligar" data-campo="recheios\.9\.ativo"/);
  assert.doesNotMatch(a.html(), /sem salvar|undefined|NaN/);
});

test("envia só o que mudou; valor igual escrito de outro jeito não conta", async () => {
  const a = await ambiente();
  a.par.digitar("precos.Colher.normal", "75");
  assert.equal(a.par.contar(), 0);
  a.par.digitar("precos.Colher.normal", "77,50");
  a.par.digitar("taxa_entrega_centavos", "8");
  a.par.digitar("receitas.1.rende.Trufado", "3,5");
  a.par.escolher("recheios.5.faixa", "premium");
  a.par.escolher("docinhos.7.ativo", 0);
  assert.match(a.html(), /5 alterações sem salvar/);
  await a.par.salvar();
  const { precos, taxa_entrega_centavos, receitas, recheios, docinhos, ...resto } = a.escritas[0];
  assert.deepEqual(resto, { versao: 1, temporada: 2027 });
  assert.deepEqual([precos, taxa_entrega_centavos, receitas, recheios, docinhos], [
    [{ tipo_ovo: "Colher", faixa: "normal", preco_centavos: 7750 }], 800, [{ id: 1, rende: { Trufado: 3.5 } }], [{ id: 5, faixa: "premium" }], [{ id: 7, ativo: 0 }]]);
  assert.equal(a.e.aviso.codigo, "ok");
  assert.equal(a.par.contar(), 0);
  assert.equal(a.e.campos["receitas.1.rende.Trufado"], "3,5");
  assert.equal(Object.keys(a.guarda).length, 0);
});

test("pôr e tirar ingrediente manda a receita inteira; não deixa a receita vazia", async () => {
  const a = await ambiente();
  a.par.porIngrediente(1, 8);
  await a.par.salvar();
  assert.equal(a.escritas.length, 0, "falta a quantidade");
  assert.ok(a.e.erros["receitas.1.ingredientes.8"]);
  a.par.digitar("receitas.1.ingredientes.8", "30");
  a.par.tirarIngrediente(1, 3);
  await a.par.salvar();
  assert.deepEqual(limpo(a.escritas[0].receitas), [{ id: 1, ingredientes: [{ ingrediente_id: 1, quantidade: 1 }, { ingrediente_id: 2, quantidade: 2 }, { ingrediente_id: 8, quantidade: 30 }] }]);
  for (const id of [1, 2, 8]) a.par.tirarIngrediente(1, id);
  assert.match(a.html("receitas"), /ao menos um ingrediente/);
  assert.equal(a.e.campos["receitas.1.ingredientes.8"], "30");
});

test("erro em outro grupo leva até ele, e nada é enviado", async () => {
  const a = await ambiente();
  a.par.digitar("sinal_percentual", "150");
  a.par.digitar("precos.Trufado.normal", "");
  a.par.abrirGrupo("cardapio");
  await a.par.salvar();
  assert.equal(a.e.grupo, "valores");
  assert.match(a.html(), /data-erro="sinal_percentual">Digite de 1 a 100/);
  assert.match(a.html(), /data-erro="precos\.Trufado\.normal">Digite um valor/);
  assert.equal(a.escritas.length, 0);
});

test("chave Pix fica em Valores, escapada, e salva só ela", async () => {
  const a = await ambiente();
  a.par.digitar("pix_chave", "  ");
  assert.equal(a.par.contar(), 0, "só espaços é o mesmo que vazia");
  a.par.digitar("pix_chave", '"><b>x');
  assert.match(a.html("valores"), /data-campo="pix_chave"[^>]*value="&quot;&gt;&lt;b&gt;x"/s);
  a.par.digitar("pix_chave", "x".repeat(78));
  a.par.abrirGrupo("receitas");
  await a.par.salvar();
  assert.deepEqual([a.e.grupo, a.escritas.length], ["valores", 0]);
  assert.match(a.html(), /data-erro="pix_chave">Confira a chave/);
  a.par.digitar("pix_chave", " pix@exemplo.com ");
  await a.par.salvar();
  assert.deepEqual(limpo(a.escritas[0]), { versao: 1, temporada: 2027, pix_chave: "pix@exemplo.com" });
  assert.deepEqual([a.e.campos.pix_chave, a.par.contar()], ["pix@exemplo.com", 0]);
});

test("alerta nas abas e título em vermelho só enquanto houver valor provisório", async () => {
  const a = await ambiente(), titulo = nome => a.html().match(new RegExp(`<h2[^>]*>${nome}.*?</h2>`))[0];
  const aba = id => a.html().match(new RegExp(`id="b-grupo-${id}".*?</button>`, "s"))[0];
  assert.match(titulo("Recheio de .*?Brigadeiro"), /par-provisorio.*<svg/);
  assert.match(aba("receitas"), /há valores a conferir.*<svg/s);
  assert.match(aba("valores"), /há valores a conferir.*<svg/s);
  assert.doesNotMatch(aba("cardapio"), /svg|conferir/);
  a.par.conferir(["receitas.1"]);
  assert.equal(titulo("Recheio de Brigadeiro"), "<h2>Recheio de Brigadeiro</h2>", "conferido, mesmo antes de salvar");
  a.par.conferir(a.e.dados.receitas.map(r => `receitas.${r.id}`).concat(
    a.e.dados.consumo.map(c => `consumo.${c.id}`), a.e.dados.precos.map(p => `precos.${p.tipo_ovo}.${p.faixa}`)));
  await a.par.salvar();
  assert.doesNotMatch(aba("receitas") + aba("ovo") + aba("valores") + a.html("receitas") + a.html("ovo") + a.html("valores"), /há valores a conferir|par-provisorio/);
  assert.equal(a.ctx.pendenciasDosParametros(a.e.dados).length, 0);
});

test("toda receita e todo cartão de Por ovo começam a conferir", async () => {
  const a = await ambiente();
  for (const grupo of ["receitas", "ovo"]) {
    const html = a.html(grupo), cartoes = html.match(/<section>/g).length;
    assert.ok(cartoes > 5);
    assert.equal(html.match(/data-acao="conferir"/g).length, cartoes, grupo);
    assert.equal(html.match(/par-provisorio/g).length, cartoes, grupo);
  }
});

test("valor provisório: confirmar sem mudar tira o aviso", async () => {
  const a = await ambiente();
  assert.match(a.html("receitas"), /data-acao="conferir" data-valor="receitas\.1"/);
  a.par.conferir(["receitas.1"]);
  assert.match(a.html(), /Recheio de Brigadeiro<\/h2><span class="par-conferido">Conferido</);
  assert.match(a.html(), /1 alteração sem salvar/);
  await a.par.salvar();
  assert.deepEqual(limpo(a.escritas[0]), { versao: 1, temporada: 2027, receitas: [{ id: 1 }] });
  assert.equal(a.e.dados.receitas[0].confirmado, 1);
  const kids = a.e.dados.consumo.find(c => c.alvo === "docinho" && c.alvo_id === 7 && c.receita_id);
  a.par.conferir([`consumo.${kids.id}`]);
  await a.par.salvar();
  assert.deepEqual(limpo(a.escritas[1].consumo), [{ id: kids.id, quantidade: 3 }]);
});

test("preços: conferir o cartão vale para os dois ovos; conferido e depois mudado vai uma vez só", async () => {
  const a = await ambiente(), normais = ["precos.Colher.normal", "precos.Trufado.normal"];
  const cartao = nome => a.html("valores").match(new RegExp(`<section><div class="par-cabeca"><h2[^>]*>Sabores .*?${nome}.*?</section>`, "s"))[0];
  assert.match(cartao("normais"), /par-provisorio.*data-valor="precos\.Colher\.normal precos\.Trufado\.normal"/s);
  assert.match(cartao("premium"), /par-provisorio/);

  a.par.conferir(normais);
  a.par.digitar("precos.Colher.normal", "77");
  assert.match(cartao("normais"), /par-conferido/);
  await a.par.salvar();
  assert.deepEqual(limpo(a.escritas[0].precos), [
    { tipo_ovo: "Colher", faixa: "normal", preco_centavos: 7700 }, { tipo_ovo: "Trufado", faixa: "normal", preco_centavos: 8000 }]);
  assert.equal(a.e.aviso.codigo, "ok");
  assert.doesNotMatch(cartao("normais"), /par-provisorio|par-conferido|data-acao="conferir"/);
  assert.match(cartao("premium"), /par-provisorio/, "a outra faixa continua a conferir");

  a.par.digitar("precos.Colher.premium", "85");
  assert.match(cartao("premium"), /data-acao="conferir"/, "mudar um só não confere o outro");
});

test("outra pessoa salvou antes: mantém o que ela digitou e aceita salvar de novo", async () => {
  const env = criarEnv(), a = await ambiente({ env }), b = await ambiente({ env });
  a.par.digitar("sinal_percentual", "40");
  await a.par.salvar();
  b.par.digitar("taxa_entrega_centavos", "9,00");
  await b.par.salvar();
  assert.equal(b.e.aviso.codigo, "conferir");
  assert.deepEqual([b.e.campos.sinal_percentual, b.e.campos.taxa_entrega_centavos], ["40", "9,00"]);
  await b.par.salvar();
  assert.equal(b.e.aviso.codigo, "ok");
  assert.deepEqual([b.e.dados.sinal_percentual, b.e.dados.taxa_entrega_centavos], [40, 900]);
});

test("resposta perdida: salvar de novo percebe que já gravou", async () => {
  const a = await ambiente();
  a.rede.perdeResposta = true;
  a.par.digitar("sinal_percentual", "30");
  await a.par.salvar();
  assert.equal(a.e.aviso.codigo, "sem_conexao");
  assert.equal(a.par.contar(), 1);
  await a.par.salvar();
  assert.equal(a.e.aviso.codigo, "ok");
  assert.equal(a.e.dados.versao, 2);
});

test("alteração não salva volta ao recarregar; descartar pergunta antes", async () => {
  const env = criarEnv(), guarda = {};
  const a = await ambiente({ env, guarda });
  a.par.digitar("precos.Colher.normal", "90");
  a.par.tirarIngrediente(1, 3);
  let resposta = false;
  const b = await ambiente({ env, guarda, confirmar: () => resposta });
  assert.equal(b.e.campos["precos.Colher.normal"], "90");
  assert.equal(b.par.contar(), 2);
  await b.par.descartar();
  assert.equal(b.par.contar(), 2);
  resposta = true;
  await b.par.descartar();
  assert.equal(b.par.contar(), 0);
  assert.equal(Object.keys(guarda).length, 0);
});

test("sem conexão ao abrir mostra tentar de novo; nomes são escapados", async () => {
  const rede = { caiu: true }, env = criarEnv();
  env.DB.sqlite.exec("UPDATE recheios SET nome = 'Coco <img src=x>' WHERE id = 1");
  const a = await ambiente({ env, rede });
  assert.match(a.html(), /Tentar de novo/);
  rede.caiu = false;
  await a.par.carregar();
  for (const g of ["receitas", "ovo", "valores", "cardapio"]) assert.doesNotMatch(a.html(g), /<img/);
});
