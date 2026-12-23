// Regras de clientes, e a leitura de campos e de versão que gastos.js também usa.
import { ErroApi, desatualizado, invalido, naoEncontrado } from "./http.js";

export const AGORA = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

// ── Leitura de campos ──────────────────────────────────────────────────────
// Uma regra recebe o valor do corpo e devolve o que gravar, ou lança CampoInvalido.

export class CampoInvalido extends Error {}

/** Texto sem espaços nas pontas; vazio vira null. */
export function texto(valor) {
  if (valor === null) return null;
  if (typeof valor !== "string") throw new CampoInvalido("Envie um texto.");
  return valor.trim() || null;
}

export const obrigatorio = (regra, mensagem) => valor => {
  const lido = regra(valor);
  if (lido === null) throw new CampoInvalido(mensagem);
  return lido;
};

/**
 * Aplica as regras ao corpo e junta os erros em `campos`. Campo sem regra é ignorado.
 * Com `parcial` (PATCH), o que foi omitido fica de fora; sem ele, vale null.
 */
export function lerCampos(corpo, regras, { parcial = false } = {}) {
  const dados = {}, campos = {};
  for (const [campo, regra] of Object.entries(regras)) {
    const veio = Object.hasOwn(corpo, campo);
    if (parcial && !veio) continue;
    try {
      dados[campo] = regra(veio ? corpo[campo] : null);
    } catch (e) {
      if (!(e instanceof CampoInvalido)) throw e;
      campos[campo] = e.message;
    }
  }
  if (Object.keys(campos).length) throw invalido(campos);
  return dados;
}

/** Regra da `versao` lida pela tela, obrigatória para alterar e excluir. */
export function versao(valor) {
  if (!Number.isSafeInteger(valor) || valor < 1) throw new CampoInvalido("Informe a versão do registro.");
  return valor;
}

/** Para quando o UPDATE condicionado não achou a linha. `consulta` busca o registro não excluído. */
export async function erroDeVersao(consulta) {
  return await consulta.first() ? desatualizado() : naoEncontrado();
}

// ── Clientes ───────────────────────────────────────────────────────────────

const COLUNAS = "id, nome, telefone, endereco, cidade, observacao, versao";
const LIMITE_BUSCA = 20;
// Algarismos e pontuação de telefone, com os hífens, espaços e marcas invisíveis de texto colado.
const FORMATO_TELEFONE = /^[0-9()+./\s\p{Pd}\p{Cf}]+$/u;

const soDigitos = valor => valor.replace(/[^0-9]/g, "");

/** Só os dígitos, sem o 55 do país. Letra é recusada: pode ser um dígito trocado. */
export function telefone(valor) {
  const lido = texto(valor);
  if (lido === null) return null;
  let digitos = soDigitos(lido);
  if (/^55\d{10,11}$/.test(digitos)) digitos = digitos.slice(2);
  if (!FORMATO_TELEFONE.test(lido) || !/^\d{10,11}$/.test(digitos)) {
    throw new CampoInvalido("Informe o telefone com DDD.");
  }
  return digitos;
}

export const REGRAS_CLIENTE = {
  nome: obrigatorio(texto, "Informe o nome."),
  telefone, endereco: texto, cidade: texto, observacao: texto,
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

/**
 * Executa a gravação e traduz o telefone repetido para 409. Quem garante é o índice único,
 * e não uma consulta antes, para valer também com dois envios ao mesmo tempo.
 */
async function gravar(db, comando, numero) {
  try {
    return await comando.first();
  } catch (e) {
    if (!/UNIQUE constraint failed: clientes\.telefone/.test(e?.message)) throw e;
    const outro = await db.prepare("SELECT id FROM clientes WHERE telefone = ? AND excluido_em IS NULL")
      .bind(numero).first();
    throw new ErroApi(409, "telefone_em_uso", "Outro cliente já tem este telefone.",
      { cliente_id: outro?.id ?? null });
  }
}

export async function criarCliente(db, corpo, email) {
  const d = lerCampos(corpo, REGRAS_CLIENTE);
  return gravar(db, db.prepare(
    `INSERT INTO clientes (nome, telefone, endereco, cidade, observacao, criado_por)
     VALUES (?, ?, ?, ?, ?, ?) RETURNING ${COLUNAS}`)
    .bind(d.nome, d.telefone, d.endereco, d.cidade, d.observacao, email), d.telefone);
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
