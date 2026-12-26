import { emailDoToken } from "../_lib/acesso.js";
import { ErroApi, respostaDeErro } from "../_lib/http.js";

const LOCAL = new Set(["localhost", "127.0.0.1"]);

async function autenticar({ request, env }) {
  if (env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD) {
    return emailDoToken(
      request.headers.get("Cf-Access-Jwt-Assertion"), env.ACCESS_TEAM_DOMAIN, env.ACCESS_AUD);
  }
  // DEV_EMAIL só vale na própria máquina, mesmo que alguém o configure em produção.
  return LOCAL.has(new URL(request.url).hostname) ? env.DEV_EMAIL ?? null : null;
}

/**
 * O banco do pedido. Com "X-Dados: ficticios", só o de dados inventados: sem ele, erro, nunca o de verdade.
 * As rotas usam `data.db`; `env` não muda, porque pode ser o mesmo objeto para vários pedidos ao mesmo tempo.
 */
function escolherBanco({ request, env }) {
  const ficticio = request.headers.get("X-Dados") === "ficticios";
  if (ficticio && !env.DB_FICTICIO) throw new ErroApi(503, "sem_dados_ficticios", "Os dados de teste ainda não foram criados.");
  return { ficticio, db: ficticio ? env.DB_FICTICIO : env.DB };
}

export async function onRequest(context) {
  try {
    const email = await autenticar(context);
    if (!email) throw new ErroApi(401, "nao_autenticado", "Entre novamente.");
    Object.assign(context.data, { email }, escolherBanco(context));
    return await context.next();
  } catch (e) {
    return respostaDeErro(e);
  }
}
