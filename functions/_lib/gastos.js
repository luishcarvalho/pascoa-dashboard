// Regras de gastos.
import { invalido, lerTemporada, naoEncontrado } from "./http.js";
import {
  AGORA, centavos, data, erroDeVersao, lerCampos, lerVersaoDaUrl, metodo, numero, obrigatorio, opcao,
  texto, versao,
} from "./validacao.js";

// Iguais ao CHECK de db/migrations/0001_esquema.sql.
const CATEGORIAS = ["Matéria Prima", "Embalagem", "Utensílios", "Custo Operacional", "Marketing", "Outros"];

const COLUNAS = `id, temporada, data, categoria, produto, volume, loja, quantidade, valor_unitario_centavos,
  valor_total_centavos, metodo, parcelas, banco, desconto, observacao, versao`;

const REGRAS = {
  data,
  categoria: obrigatorio(opcao(CATEGORIAS, "Escolha a categoria."), "Escolha a categoria."),
  produto: texto, volume: texto, loja: texto,
  quantidade: numero(v => Number.isFinite(v) && v >= 0, "Informe um número, sem negativo."),
  valor_unitario_centavos: centavos,
  valor_total_centavos: obrigatorio(centavos, "Informe o valor total."),
  metodo,
  parcelas: numero(v => Number.isSafeInteger(v) && v >= 1, "Informe um número inteiro a partir de 1."),
  banco: texto, desconto: texto, observacao: texto,
};
const temporada = numero(Number.isSafeInteger, "Temporada desconhecida.");

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const lerChave = valor => (typeof valor === "string" && UUID.test(valor) ? valor.toLowerCase() : null);
/** Só vale na criação: fica fora de REGRAS para o PATCH não poder mudá-la. */
const chaveEnvio = obrigatorio(lerChave, "Envie um UUID.");

const consultaGasto = (db, id) => db.prepare("SELECT id FROM gastos WHERE id = ? AND excluido_em IS NULL").bind(id);

export async function listarGastos(db, ano) {
  const { ano: escolhido } = await lerTemporada(db, ano);
  const { results: gastos } = await db.prepare(
    `SELECT ${COLUNAS} FROM gastos WHERE temporada = ? AND excluido_em IS NULL
     ORDER BY data IS NULL, data DESC, id DESC`).bind(escolhido).all();
  return { gastos, total_centavos: gastos.reduce((soma, g) => soma + g.valor_total_centavos, 0) };
}

/** Gasto já criado com esta chave, ou null. Se foi excluído depois, 404. */
async function gastoDaChave(db, chave) {
  const linha = await db.prepare(`SELECT ${COLUNAS}, excluido_em FROM gastos WHERE chave_envio = ?`).bind(chave).first();
  if (!linha) return null;
  const { excluido_em: excluido, ...gasto } = linha;
  if (excluido) throw naoEncontrado();
  return gasto;
}

/** Devolve { gasto, criado }. Com uma chave já usada, `criado` é false e nada é gravado. */
export async function criarGasto(db, corpo, email) {
  // Antes de validar o resto, como nos pedidos: o reenvio devolve o que já foi gravado.
  const chave = lerChave(corpo.chave_envio);
  const existente = chave && await gastoDaChave(db, chave);
  if (existente) return { gasto: existente, criado: false };

  const dados = lerCampos(corpo, { chave_envio: chaveEnvio, temporada, ...REGRAS });
  dados.temporada = (await lerTemporada(db, dados.temporada)).ano;
  // Os nomes das colunas vêm de REGRAS, nunca do corpo.
  const colunas = Object.keys(dados);
  try {
    const gasto = await db.prepare(
      `INSERT INTO gastos (${colunas.join(", ")}, criado_por)
       VALUES (${colunas.map(() => "?").join(", ")}, ?) RETURNING ${COLUNAS}`)
      .bind(...Object.values(dados), email).first();
    return { gasto, criado: true };
  } catch (e) {
    // Dois envios ao mesmo tempo: o outro gravou primeiro.
    const gasto = await gastoDaChave(db, chave);
    if (gasto) return { gasto, criado: false };
    throw e;
  }
}

export async function alterarGasto(db, id, corpo, email) {
  const regras = { versao, temporada: obrigatorio(temporada, "Informe a temporada."), ...REGRAS };
  const { versao: lida, ...dados } = lerCampos(corpo, regras, { parcial: true });
  if (lida === undefined) throw invalido({ versao: "Informe a versão do registro." });
  if (dados.temporada !== undefined) await lerTemporada(db, dados.temporada);
  const colunas = Object.keys(dados).map(c => `${c} = ?, `).join("");
  const gasto = await db.prepare(
    `UPDATE gastos SET ${colunas}versao = versao + 1, alterado_em = ${AGORA}, alterado_por = ?
     WHERE id = ? AND versao = ? AND excluido_em IS NULL RETURNING ${COLUNAS}`)
    .bind(...Object.values(dados), email, id, lida).first();
  if (!gasto) throw await erroDeVersao(consultaGasto(db, id));
  return gasto;
}

/** `versaoLida` vem da URL, em texto. */
export async function excluirGasto(db, id, versaoLida, email) {
  const lida = lerVersaoDaUrl(versaoLida);
  const excluido = await db.prepare(
    `UPDATE gastos SET excluido_em = ${AGORA}, versao = versao + 1, alterado_em = ${AGORA}, alterado_por = ?
     WHERE id = ? AND versao = ? AND excluido_em IS NULL RETURNING id`)
    .bind(email, id, lida).first();
  if (!excluido) throw await erroDeVersao(consultaGasto(db, id));
}
