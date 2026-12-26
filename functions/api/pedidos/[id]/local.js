import { desatualizado, invalido, json, lerId, lerJson, naoEncontrado } from "../../../_lib/http.js";
import { gravarLocal } from "../../../_lib/locais.js";
import { lerCampos, numero, texto } from "../../../_lib/validacao.js";

const grau = limite => {
  const regra = numero(v => typeof v === "number" && Math.abs(v) <= limite, "Posição inválida.");
  return v => { const lido = regra(v); return lido === null ? null : Math.round(lido * 1e6) / 1e6; }; // cerca de 10 cm
};
const REGRAS = { endereco_entrega: texto, cidade: texto, lat: grau(90), lon: grau(180) };

export async function onRequestPut({ request, params, env, data: { email } }) {
  const db = env.DB;
  const id = lerId(params.id);
  const { lat, lon, ...lido } = lerCampos(await lerJson(request), REGRAS);
  if ((lat === null) !== (lon === null)) throw invalido({ lat: "Envie a latitude e a longitude." });
  const pedido = await db.prepare(
    "SELECT id, cliente_id, endereco_entrega, cidade FROM pedidos WHERE id = ? AND excluido_em IS NULL").bind(id).first();
  if (!pedido) throw naoEncontrado();
  // A posição é do endereço que estava na tela: se ele mudou, ela seria de outra casa.
  if (pedido.endereco_entrega !== lido.endereco_entrega || pedido.cidade !== lido.cidade) throw desatualizado();
  return json({ lat, lon, pedidos: await gravarLocal(db, pedido, { lat, lon }, email) });
}
