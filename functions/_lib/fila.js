// Pronta entrega: a fila de espera e os ovos prontos sem dono. Contrato em docs/api.md.
import { ErroApi, invalido, lerTemporada, naoEncontrado } from "./http.js";
import { comDocinhos, lerItens, lerOpcoes } from "./pedidos.js";
import {
  AGORA, aplicarRegras, chaveEnvio, erroDeVersao, lerCampos, lerChave, numero, obrigatorio, recusarSeHouver, telefone,
  texto, versao,
} from "./validacao.js";

const CAMPOS_OVO = `tipo_ovo, chocolate_id, casca_id, recheio_id, recheio2_id, docinho_id, docinhos, infantil, preco_centavos, observacao`;
/** Ainda à venda. `o` = ovos_prontos. */
const DISPONIVEL = "o.excluido_em IS NULL AND NOT EXISTS (SELECT 1 FROM itens i WHERE i.ovo_pronto_id = o.id)";

const quantidade = maximo => obrigatorio(
  numero(v => Number.isSafeInteger(v) && v >= 1 && v <= maximo, `Informe uma quantidade de 1 a ${maximo}.`), "Informe a quantidade.");
const temporada = numero(Number.isSafeInteger, "Temporada desconhecida.");
const simOuNao = obrigatorio(numero(v => v === 0 || v === 1, "Use 0 ou 1."), "Use 0 ou 1.");

const REGRAS_PESSOA = {
  nome: obrigatorio(texto, "Informe o nome."), telefone, quantidade: quantidade(50), observacao: texto,
};

// ── Leitura ─────────────────────────────────────────────────────────────────

export async function lerFila(db, valor) {
  const { ano } = await lerTemporada(db, valor);
  const [pessoas, ovos] = (await db.batch([
    // Passar a vez vale até o próximo movimento: um ovo que entra ou uma venda.
    db.prepare(`
      WITH movimento AS (
        SELECT MAX(em) AS em FROM (
          SELECT criado_em AS em FROM ovos_prontos WHERE temporada = ?1
          UNION ALL
          SELECT i.criado_em FROM itens i JOIN ovos_prontos o ON o.id = i.ovo_pronto_id WHERE o.temporada = ?1))
      SELECT f.id, f.nome, f.telefone, f.quantidade, f.observacao, f.versao, f.criado_em, f.saiu_em, f.pedido_id,
             p.numero AS pedido_numero, p.excluido_em AS pedido_excluido_em,
             f.passou_em IS NOT NULL AND f.passou_em >= COALESCE(m.em, '') AS passou
        FROM fila f CROSS JOIN movimento m LEFT JOIN pedidos p ON p.id = f.pedido_id
       WHERE f.temporada = ?1 ORDER BY f.id`).bind(ano),
    db.prepare(`
      SELECT o.id, ${CAMPOS_OVO.split(", ").map(c => `o.${c}`).join(", ")}, p.numero AS pedido_origem_numero
        FROM ovos_prontos o LEFT JOIN pedidos p ON p.id = o.pedido_origem_id
       WHERE o.temporada = ? AND ${DISPONIVEL} ORDER BY o.id`).bind(ano),
  ])).map(r => r.results);

  const naFila = p => p.saiu_em === null && p.pedido_id === null;
  const comum = ({ id, nome, telefone, quantidade, observacao, versao, criado_em }) =>
    ({ id, nome, telefone, quantidade, observacao, versao, criado_em });
  return {
    temporada: ano,
    pessoas: pessoas.filter(naFila).map(p => ({ ...comum(p), passou: p.passou })),
    sairam: pessoas.filter(p => !naFila(p)).map(p => ({
      ...comum(p),
      motivo: p.pedido_id === null ? "desistiu" : p.pedido_excluido_em ? "pedido_cancelado" : "comprou",
      pedido: p.pedido_id === null || p.pedido_excluido_em ? null : { id: p.pedido_id, numero: p.pedido_numero },
    })),
    ovos: ovos.map(comDocinhos),
  };
}

// ── Pessoas ─────────────────────────────────────────────────────────────────

const pessoaDaChave = (db, chave) => db.prepare("SELECT id FROM fila WHERE chave_envio = ?").bind(chave).first();

/** Devolve { id, criado }. Com uma chave já usada, nada é gravado. */
export async function entrarNaFila(db, corpo, email) {
  const chave = lerChave(corpo.chave_envio);
  const existente = chave && await pessoaDaChave(db, chave);
  if (existente) return { id: existente.id, criado: false };
  const d = lerCampos(corpo, { chave_envio: chaveEnvio, temporada, ...REGRAS_PESSOA });
  const { ano } = await lerTemporada(db, d.temporada);
  try {
    const { id } = await db.prepare(`
      INSERT INTO fila (temporada, nome, telefone, quantidade, observacao, chave_envio, criado_por)
      VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`)
      .bind(ano, d.nome, d.telefone, d.quantidade, d.observacao, chave, email).first();
    return { id, criado: true };
  } catch (e) {
    // Dois envios ao mesmo tempo: o outro gravou primeiro.
    const outro = await pessoaDaChave(db, chave);
    if (outro) return { id: outro.id, criado: false };
    throw e;
  }
}

/** Corrige os dados, passa a vez (`passou`) e tira ou devolve à fila (`na_fila`), no mesmo lugar. */
export async function alterarPessoa(db, id, corpo, email) {
  const { versao: lida, passou, na_fila: naFila, ...dados } =
    lerCampos(corpo, { versao, passou: simOuNao, na_fila: simOuNao, ...REGRAS_PESSOA }, { parcial: true });
  if (lida === undefined) throw invalido({ versao: "Informe a versão do registro." });
  // Os nomes das colunas vêm de REGRAS_PESSOA, nunca do corpo.
  const mudancas = Object.keys(dados).map(c => `${c} = ?`);
  if (passou !== undefined) mudancas.push(`passou_em = ${passou ? AGORA : "NULL"}`);
  if (naFila === 0) mudancas.push(`saiu_em = ${AGORA}`);
  if (naFila === 1) mudancas.push("saiu_em = NULL", "pedido_id = NULL", "passou_em = NULL");
  const r = await db.prepare(`
    UPDATE fila SET ${mudancas.map(m => `${m}, `).join("")}versao = versao + 1, alterado_em = ${AGORA}, alterado_por = ?
     WHERE id = ? AND versao = ? RETURNING id`)
    .bind(...Object.values(dados), email, id, lida).first();
  if (!r) throw await erroDeVersao(db.prepare("SELECT 1 FROM fila WHERE id = ?").bind(id));
}

// ── Ovos ────────────────────────────────────────────────────────────────────

const contarDaChave = async (db, chave) =>
  (await db.prepare("SELECT COUNT(*) AS n FROM ovos_prontos WHERE chave_envio = ?").bind(chave).first()).n;

/** Cadastra `quantidade` ovos iguais. Devolve { ovos, criado }. */
export async function criarOvosExtras(db, corpo, email) {
  const chave = lerChave(corpo.chave_envio);
  const jaGravados = chave ? await contarDaChave(db, chave) : 0;
  if (jaGravados) return { ovos: jaGravados, criado: false };

  const erros = {};
  const d = aplicarRegras(corpo, { chave_envio: chaveEnvio, temporada, quantidade: quantidade(50) }, erros);
  recusarSeHouver(erros);
  const { ano } = await lerTemporada(db, d.temporada);
  const [ovo] = lerItens([corpo.ovo], erros, await lerOpcoes(db, ano));
  recusarSeHouver(erros);
  try {
    await db.prepare(`
      INSERT INTO ovos_prontos (temporada, chave_envio, ordem, criado_por, ${CAMPOS_OVO})
      WITH RECURSIVE n(ordem) AS (SELECT 1 UNION ALL SELECT ordem + 1 FROM n WHERE ordem < ?1)
      SELECT ?2, ?3, n.ordem, ?4, ${CAMPOS_OVO.split(", ").map(c => `?5 ->> '${c}'`).join(", ")} FROM n`)
      .bind(d.quantidade, ano, chave, email, JSON.stringify(ovo)).run();
  } catch (e) {
    const outros = await contarDaChave(db, chave);
    if (outros) return { ovos: outros, criado: false };
    throw e;
  }
  return { ovos: d.quantidade, criado: true };
}

/** Tira da lista sem vender: quebrou, foi dado ou não existia. */
export async function retirarOvo(db, id, email) {
  const r = await db.prepare(`
    UPDATE ovos_prontos AS o SET excluido_em = ${AGORA}, alterado_em = ${AGORA}, alterado_por = ?
     WHERE o.id = ? AND ${DISPONIVEL} RETURNING id`).bind(email, id).first();
  if (!r) throw naoEncontrado();
}

/** Ao cancelar um pedido, os ovos já feitos ficam prontos e sem dono. `guarda` usa p = pedidos. */
export const guardarOvosFeitos = (db, email, guarda, args) => db.prepare(`
  INSERT INTO ovos_prontos (temporada, pedido_origem_id, criado_por, ${CAMPOS_OVO})
  SELECT p.temporada, p.id, ?, ${CAMPOS_OVO.split(", ").map(c => `i.${c}`).join(", ")}
    FROM pedidos p JOIN itens i ON i.pedido_id = p.id
   WHERE i.status = 'feito' AND ${guarda} ORDER BY i.id`).bind(email, ...args);

// ── Venda (POST /api/pedidos) ───────────────────────────────────────────────

const ovoVendido = () => new ErroApi(409, "ovo_indisponivel",
  "Um ovo deste pedido já foi vendido ou retirado da Pronta entrega. Remova-o daqui ou escolha outro por lá.");

/** Os ovos prontos usados pelos itens, por id. 409 se algum não estiver mais à venda. */
export async function lerOvosDaVenda(db, itens, ano) {
  const ids = [...new Set((Array.isArray(itens) ? itens : []).map(i => i?.ovo_pronto_id ?? null).filter(id => id !== null))];
  if (!ids.length) return new Map();
  if (!ids.every(Number.isSafeInteger)) throw ovoVendido();
  const { results } = await db.prepare(`
    SELECT o.id, ${CAMPOS_OVO} FROM ovos_prontos o
     WHERE o.temporada = ? AND o.id IN (SELECT value FROM json_each(?)) AND ${DISPONIVEL}`)
    .bind(ano, JSON.stringify(ids)).all();
  if (results.length < ids.length) throw ovoVendido();
  return new Map(results.map(o => [o.id, comDocinhos(o)]));
}

/** Confere quem está comprando; null se o pedido não veio da fila. */
export async function lerCompradorDaFila(db, id) {
  if ((id ?? null) === null) return null;
  const pessoa = Number.isSafeInteger(id)
    && await db.prepare("SELECT id, pedido_id FROM fila WHERE id = ?").bind(id).first();
  if (!pessoa) throw invalido({ fila_id: "Esta pessoa não está na fila." });
  if (pessoa.pedido_id !== null) {
    throw new ErroApi(409, "fila_atendida", "Esta pessoa da fila já foi atendida em outro pedido. Confira na Pronta entrega.");
  }
  return id;
}

export const marcarAtendida = (db, id, chave, email) => db.prepare(`
  UPDATE fila SET pedido_id = (SELECT p.id FROM pedidos p WHERE p.chave_envio = ?), saiu_em = NULL,
         versao = versao + 1, alterado_em = ${AGORA}, alterado_por = ?
   WHERE id = ? AND pedido_id IS NULL`).bind(chave, email, id);
