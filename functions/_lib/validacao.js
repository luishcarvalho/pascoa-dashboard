// Leitura e validação dos campos do corpo, e a conferência de versão. Comum a clientes, gastos e pedidos.
import { desatualizado, invalido, naoEncontrado } from "./http.js";

/** Momento atual, em SQL. */
export const AGORA = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

// ── Regras ──────────────────────────────────────────────────────────────────
// Uma regra recebe o valor do corpo e devolve o que gravar, ou lança CampoInvalido.
// Campo vazio ou omitido chega e sai como null; para exigir o valor, use obrigatorio().

export class CampoInvalido extends Error {}

export const obrigatorio = (regra, mensagem) => valor => {
  const lido = regra(valor);
  if (lido === null) throw new CampoInvalido(mensagem);
  return lido;
};

// Folga grande sobre o uso normal: só barra o que travaria as telas, como uma conversa inteira colada.
const MAXIMO_TEXTO = 1000;
/** Itens ou pagamentos em um envio. */
export const MAXIMO_LISTA = 50;

/** Texto sem espaços nas pontas; vazio vira null. */
export function texto(valor) {
  if (valor === null) return null;
  if (typeof valor !== "string") throw new CampoInvalido("Envie um texto.");
  const lido = valor.trim();
  if (lido.length > MAXIMO_TEXTO) throw new CampoInvalido(`Texto longo demais: o limite é de ${MAXIMO_TEXTO} caracteres.`);
  return lido || null;
}

export const opcao = (valores, mensagem) => valor => {
  const lido = texto(valor);
  if (lido !== null && !valores.includes(lido)) throw new CampoInvalido(mensagem);
  return lido;
};

/** Só onde há entrega. As mesmas em site/cadastro.js. Registro antigo com outra cidade continua como está. */
export const cidade = opcao(["Dores", "Divinópolis"], "Escolha Dores ou Divinópolis.");

export const numero = (aceita, mensagem) => valor => {
  if (valor !== null && !aceita(valor)) throw new CampoInvalido(mensagem);
  return valor;
};

export const centavos = numero(v => Number.isSafeInteger(v) && v >= 0, "Informe o valor em centavos, sem negativo.");

export function data(valor) {
  const lido = texto(valor);
  if (lido === null) return null;
  const d = /^\d{4}-\d{2}-\d{2}$/.test(lido) ? new Date(`${lido}T00:00:00Z`) : new Date(NaN);
  // Dia que não existe (30 de fevereiro) é recusado ou empurrado para o mês seguinte pelo Date.
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== lido) {
    throw new CampoInvalido("Data inválida.");
  }
  return lido;
}

/** Igual aos CHECKs de pagamentos e gastos. */
export const metodo = opcao(["Pix", "Dinheiro", "Cartão"], "Escolha o método de pagamento.");

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** `chave_envio` do corpo, ou null se não for um UUID. */
export const lerChave = valor => (typeof valor === "string" && UUID.test(valor) ? valor.toLowerCase() : null);
export const chaveEnvio = obrigatorio(lerChave, "Envie um UUID.");

// Algarismos e pontuação de telefone, com os hífens, espaços e marcas invisíveis de texto colado.
export const FORMATO_TELEFONE = /^[0-9()+./\s\p{Pd}\p{Cf}]+$/u;
export const soDigitos = valor => valor.replace(/[^0-9]/g, "");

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

// ── Leitura do corpo ────────────────────────────────────────────────────────

export const ehObjeto = v => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Aplica as regras ao corpo e anota os problemas em `erros`, com o `prefixo` no caminho.
 * Campo sem regra é ignorado. Com `parcial` (PATCH), o que foi omitido fica de fora; sem ele, vale null.
 */
export function aplicarRegras(corpo, regras, erros, { prefixo = "", parcial = false } = {}) {
  const dados = {};
  for (const [campo, regra] of Object.entries(regras)) {
    const veio = Object.hasOwn(corpo, campo);
    if (parcial && !veio) continue;
    try {
      dados[campo] = regra(veio ? corpo[campo] : null);
    } catch (e) {
      if (!(e instanceof CampoInvalido)) throw e;
      erros[prefixo + campo] = e.message;
    }
  }
  return dados;
}

export function recusarSeHouver(erros) {
  if (Object.keys(erros).length) throw invalido(erros);
}

/** Aplica as regras e já responde 400 se houver algum erro. */
export function lerCampos(corpo, regras, opcoes) {
  const erros = {};
  const dados = aplicarRegras(corpo, regras, erros, opcoes);
  recusarSeHouver(erros);
  return dados;
}

// ── Versão ──────────────────────────────────────────────────────────────────

/** Regra da `versao` lida pela tela, obrigatória para alterar e excluir. */
export const versao = obrigatorio(
  numero(v => Number.isSafeInteger(v) && v >= 1, "Informe a versão do registro."), "Informe a versão do registro.");

/** `versao` da URL, em texto, nos DELETE. */
export const lerVersaoDaUrl = valor =>
  lerCampos({ versao: /^\d+$/.test(valor ?? "") ? Number(valor) : null }, { versao }).versao;

/** Para quando o UPDATE condicionado não achou a linha. `consulta` busca o registro não excluído. */
export async function erroDeVersao(consulta) {
  return await consulta.first() ? desatualizado() : naoEncontrado();
}
