// Regras de clientes.
import { ErroApi, invalido, naoEncontrado } from "./http.js";
import {
  AGORA, FORMATO_TELEFONE, cidade, erroDeVersao, lerCampos, obrigatorio, soDigitos, telefone, texto, versao,
} from "./validacao.js";

const COLUNAS = "id, nome, telefone, endereco, cidade, observacao, versao";
const LIMITE_BUSCA = 20;

export const REGRAS_CLIENTE = {
  nome: obrigatorio(texto, "Informe o nome."),
  telefone, endereco: texto, cidade, observacao: texto,
};

const semAcento = valor =>
  valor.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Devolve a função que diz se um telefone gravado casa com a busca. */
function filtroTelefone(busca) {
  const digitos = soDigitos(busca);
  // "Ana 2" é busca por nome: o 2 sozinho casaria com quase todos os telefones.
  if (!FORMATO_TELEFONE.test(busca) || digitos.length < 2) return () => false;
  const semPais = /^55\d{2,}$/.test(digitos) ? digitos.slice(2) : null;
  return gravado => gravado !== null
    && (gravado.includes(digitos) || (semPais !== null && gravado.startsWith(semPais)));
}

export async function buscarClientes(db, busca) {
  const nome = semAcento(busca ?? "");
  if (nome.length < 2) throw invalido({ busca: "Digite ao menos 2 caracteres." });
  const casaTelefone = filtroTelefone(busca.trim());

  // O LIKE do SQLite não ignora acentos. São poucas centenas de clientes: filtra aqui.
  const { results } = await db.prepare(`SELECT ${COLUNAS} FROM clientes WHERE excluido_em IS NULL`).all();
  return results
    .filter(c => semAcento(c.nome).includes(nome) || casaTelefone(c.telefone))
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR") || a.id - b.id)
    .slice(0, LIMITE_BUSCA);
}

const consultaCliente = (db, id) =>
  db.prepare(`SELECT ${COLUNAS} FROM clientes WHERE id = ? AND excluido_em IS NULL`).bind(id);

export async function obterCliente(db, id) {
  const cliente = await consultaCliente(db, id).first();
  if (!cliente) throw naoEncontrado();
  return cliente;
}

/** Id do cliente que tem o telefone, ou null. */
export const donoDoTelefone = (db, numero) =>
  db.prepare("SELECT id FROM clientes WHERE telefone = ? AND excluido_em IS NULL").bind(numero).first("id");

export const telefoneEmUso = clienteId =>
  new ErroApi(409, "telefone_em_uso", "Outro cliente já tem este telefone.", { cliente_id: clienteId });

/**
 * Executa a gravação e traduz o telefone repetido para 409. Quem garante é o índice único,
 * e não uma consulta antes, para valer também com dois envios ao mesmo tempo.
 */
async function gravar(db, comando, numero) {
  try {
    return await comando.first();
  } catch (e) {
    if (!/UNIQUE constraint failed: clientes\.telefone/.test(e?.message)) throw e;
    throw telefoneEmUso(await donoDoTelefone(db, numero));
  }
}

/** INSERT de um cliente já validado por REGRAS_CLIENTE. O pedido o usa dentro do próprio batch. */
export const inserirCliente = (db, d, email) => db.prepare(
  `INSERT INTO clientes (nome, telefone, endereco, cidade, observacao, criado_por)
   VALUES (?, ?, ?, ?, ?, ?) RETURNING ${COLUNAS}`)
  .bind(d.nome, d.telefone, d.endereco, d.cidade, d.observacao, email);

export async function criarCliente(db, corpo, email) {
  const dados = lerCampos(corpo, REGRAS_CLIENTE);
  return gravar(db, inserirCliente(db, dados, email), dados.telefone);
}

export async function alterarCliente(db, id, corpo, email) {
  const { versao: lida, ...dados } = lerCampos(corpo, { versao, ...REGRAS_CLIENTE }, { parcial: true });
  if (lida === undefined) throw invalido({ versao: "Informe a versão do registro." });
  // Os nomes das colunas vêm de REGRAS_CLIENTE, nunca do corpo.
  const colunas = Object.keys(dados).map(c => `${c} = ?, `).join("");
  // As coordenadas são do endereço gravado: se ele mudar de fato, deixam de valer.
  const local = ["endereco", "cidade"].filter(c => c in dados);
  const igual = local.map(c => `${c} IS ?`).join(" AND ");
  const coordenadas = local.length
    ? ["lat", "lon"].map(c => `${c} = CASE WHEN ${igual} THEN ${c} END, `).join("") : "";
  const valoresLocal = local.map(c => dados[c]);
  const cliente = await gravar(db, db.prepare(
    `UPDATE clientes SET ${colunas}${coordenadas}versao = versao + 1, alterado_em = ${AGORA}, alterado_por = ?
     WHERE id = ? AND versao = ? AND excluido_em IS NULL RETURNING ${COLUNAS}`)
    .bind(...Object.values(dados), ...valoresLocal, ...valoresLocal, email, id, lida), dados.telefone);
  if (!cliente) throw await erroDeVersao(consultaCliente(db, id));
  return cliente;
}
