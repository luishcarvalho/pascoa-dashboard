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

export async function onRequest(context) {
  try {
    const email = await autenticar(context);
    if (!email) throw new ErroApi(401, "nao_autenticado", "Entre novamente.");
    context.data.email = email;
    return await context.next();
  } catch (e) {
    return respostaDeErro(e);
  }
}
