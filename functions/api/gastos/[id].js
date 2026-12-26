import { json, lerId, lerJson, semConteudo } from "../../_lib/http.js";
import { alterarGasto, excluirGasto } from "../../_lib/gastos.js";

export async function onRequestPatch({ request, params, data }) {
  const id = lerId(params.id);
  return json({ gasto: await alterarGasto(data.db, id, await lerJson(request), data.email) });
}

export async function onRequestDelete({ request, params, data }) {
  const versao = new URL(request.url).searchParams.get("versao");
  await excluirGasto(data.db, lerId(params.id), versao, data.email);
  return semConteudo();
}
