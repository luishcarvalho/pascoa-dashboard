import { json, lerJson } from "../../_lib/http.js";
import { criarGasto, listarGastos } from "../../_lib/gastos.js";

export async function onRequestGet({ request, data: { db } }) {
  return json(await listarGastos(db, new URL(request.url).searchParams.get("temporada")));
}

export async function onRequestPost({ request, data }) {
  const { gasto, criado } = await criarGasto(data.db, await lerJson(request), data.email);
  return json({ gasto }, criado ? 201 : 200);
}
