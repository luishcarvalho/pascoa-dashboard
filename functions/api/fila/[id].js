import { lerId, lerJson, semConteudo } from "../../_lib/http.js";
import { alterarPessoa } from "../../_lib/fila.js";

export async function onRequestPatch({ request, env, params, data }) {
  await alterarPessoa(env.DB, lerId(params.id), await lerJson(request), data.email);
  return semConteudo();
}
