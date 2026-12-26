import { json, lerId, lerJson } from "../../_lib/http.js";
import { alterarCliente, obterCliente } from "../../_lib/clientes.js";

export async function onRequestGet({ params, data: { db } }) {
  return json({ cliente: await obterCliente(db, lerId(params.id)) });
}

export async function onRequestPatch({ request, params, data }) {
  const id = lerId(params.id);
  return json({ cliente: await alterarCliente(data.db, id, await lerJson(request), data.email) });
}
