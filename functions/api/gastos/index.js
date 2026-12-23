import { json, lerJson } from "../../_lib/http.js";
import { criarGasto, listarGastos } from "../../_lib/gastos.js";

export async function onRequestGet({ request, env }) {
  return json(await listarGastos(env.DB, new URL(request.url).searchParams.get("temporada")));
}

export async function onRequestPost({ request, env, data }) {
  const { gasto, criado } = await criarGasto(env.DB, await lerJson(request), data.email);
  return json({ gasto }, criado ? 201 : 200);
}
