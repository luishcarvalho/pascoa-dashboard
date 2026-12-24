import { json } from "../_lib/http.js";

export const onRequestGet = async ({ data, env }) =>
  json({ email: data.email, pix_chave: await env.DB.prepare("SELECT pix_chave FROM parametros WHERE id = 1").first("pix_chave") });
