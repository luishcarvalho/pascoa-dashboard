import { json, lerId, lerJson, semConteudo } from "../../_lib/http.js";
import { alterarGasto, excluirGasto } from "../../_lib/gastos.js";

export async function onRequestPatch({ request, env, params, data }) {
  const id = lerId(params.id);
  return json({ gasto: await alterarGasto(env.DB, id, await lerJson(request), data.email) });
}

export async function onRequestDelete({ request, env, params, data }) {
  const versao = new URL(request.url).searchParams.get("versao");
  await excluirGasto(env.DB, lerId(params.id), versao, data.email);
  return semConteudo();
}
