import { json } from "../_lib/http.js";
import { lerEntrada } from "../_lib/predicao.js";

export const onRequestGet = async ({ env }) => json({ entrada: await lerEntrada(env.DB) });
