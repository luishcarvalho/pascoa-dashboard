import { json, lerJson } from "../../_lib/http.js";
import { buscarClientes, criarCliente } from "../../_lib/clientes.js";

export async function onRequestGet({ request, data: { db } }) {
  const busca = new URL(request.url).searchParams.get("busca");
  return json({ clientes: await buscarClientes(db, busca) });
}

export async function onRequestPost({ request, data }) {
  return json({ cliente: await criarCliente(data.db, await lerJson(request), data.email) }, 201);
}
