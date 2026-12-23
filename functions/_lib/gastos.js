// Regras de gastos.
import { invalido, lerTemporada } from "./http.js";
import {
  AGORA, centavos, data, erroDeVersao, lerCampos, lerVersaoDaUrl, metodo, numero, obrigatorio, opcao, texto, versao,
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

const consultaGasto = (db, id) => db.prepare("SELECT id FROM gastos WHERE id = ? AND excluido_em IS NULL").bind(id);

export async function listarGastos(db, ano) {
  const { ano: escolhido } = await lerTemporada(db, ano);
  const { results: gastos } = await db.prepare(
    `SELECT ${COLUNAS} FROM gastos WHERE temporada = ? AND excluido_em IS NULL
     ORDER BY data IS NULL, data DESC, id DESC`).bind(escolhido).all();
  return { gastos, total_centavos: gastos.reduce((soma, g) => soma + g.valor_total_centavos, 0) };
}

export async function criarGasto(db, corpo, email) {
  const dados = lerCampos(corpo, { temporada, ...REGRAS });
  dados.temporada = (await lerTemporada(db, dados.temporada)).ano;
  // Os nomes das colunas vêm de REGRAS, nunca do corpo.
  const colunas = Object.keys(dados);
  return db.prepare(
    `INSERT INTO gastos (${colunas.join(", ")}, criado_por)
     VALUES (${colunas.map(() => "?").join(", ")}, ?) RETURNING ${COLUNAS}`)
    .bind(...Object.values(dados), email).first();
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
