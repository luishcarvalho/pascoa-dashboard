import { json, lerId, lerJson } from "../../_lib/http.js";
import { alterarCliente, obterCliente } from "../../_lib/clientes.js";

export async function onRequestGet({ env, params }) {
  return json({ cliente: await obterCliente(env.DB, lerId(params.id)) });
}

export async function onRequestPatch({ request, env, params, data }) {
  const id = lerId(params.id);
  return json({ cliente: await alterarCliente(env.DB, id, await lerJson(request), data.email) });
}
