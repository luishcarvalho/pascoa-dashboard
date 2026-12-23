import { json, lerJson } from "../../_lib/http.js";
import { buscarClientes, criarCliente } from "../../_lib/clientes.js";

export async function onRequestGet({ request, env }) {
  const busca = new URL(request.url).searchParams.get("busca");
  return json({ clientes: await buscarClientes(env.DB, busca) });
}

export async function onRequestPost({ request, env, data }) {
  return json({ cliente: await criarCliente(env.DB, await lerJson(request), data.email) }, 201);
}
