// Respostas e erros comuns da API. Formato em docs/api.md.

export class ErroApi extends Error {
  constructor(status, codigo, mensagem, extra = {}) {
    super(mensagem);
    this.status = status;
    this.codigo = codigo;
    this.extra = extra;
  }
}

export const invalido = campos =>
  new ErroApi(400, "dados_invalidos", "Confira os campos.", { campos });
export const naoEncontrado = () =>
  new ErroApi(404, "nao_encontrado", "Registro não encontrado.");
export const desatualizado = () =>
  new ErroApi(409, "versao_desatualizada", "Outra pessoa alterou este registro. Recarregue e tente de novo.");

// O _headers do site não vale para as Functions.
const CABECALHOS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

export function json(dados, status = 200) {
  return new Response(JSON.stringify(dados), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...CABECALHOS },
  });
}

export const semConteudo = () =>
  new Response(null, { status: 204, headers: CABECALHOS });

export function respostaDeErro(e) {
  if (e instanceof ErroApi) {
    return json({ erro: { codigo: e.codigo, mensagem: e.message, ...e.extra } }, e.status);
  }
  console.error(e);
  return json({ erro: { codigo: "erro_interno", mensagem: "Algo deu errado. Tente de novo." } }, 500);
}

/** Lê o corpo de uma escrita. Só aceita um objeto JSON. */
export async function lerJson(request) {
  const tipo = (request.headers.get("Content-Type") ?? "").split(";")[0].trim().toLowerCase();
  if (tipo !== "application/json") {
    throw new ErroApi(415, "tipo_invalido", "Envie os dados em JSON.");
  }
  let corpo;
  try { corpo = await request.json(); } catch { corpo = null; }
  if (corpo === null || typeof corpo !== "object" || Array.isArray(corpo)) {
    throw new ErroApi(400, "dados_invalidos", "JSON inválido.");
  }
  return corpo;
}

/** Converte um id da URL; o que não for inteiro positivo dá 404. */
export function lerId(valor) {
  if (!/^[1-9]\d{0,14}$/.test(String(valor))) throw naoEncontrado();
  return Number(valor);
}

/** Temporada pedida (número ou texto) ou a mais recente. Devolve a linha da tabela. */
export async function lerTemporada(db, valor) {
  if (valor === null || valor === undefined || valor === "") {
    return db.prepare("SELECT ano, data_pascoa FROM temporadas ORDER BY ano DESC LIMIT 1").first();
  }
  const linha = /^\d{4}$/.test(String(valor))
    ? await db.prepare("SELECT ano, data_pascoa FROM temporadas WHERE ano = ?").bind(Number(valor)).first()
    : null;
  if (!linha) throw invalido({ temporada: "Temporada desconhecida." });
  return linha;
}
