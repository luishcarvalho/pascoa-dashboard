// Link curto do Google Maps → endereço completo, onde está a posição. O navegador não consegue: o Google não permite.
import { invalido, json, lerJson } from "../../_lib/http.js";

const CURTOS = new Set(["maps.app.goo.gl", "goo.gl"]);
const GOOGLE = /^(www\.|maps\.)?google\.com(\.br)?$/;
const MAXIMO = 5, PRAZO_MS = 8000;

const recusar = mensagem => invalido({ link: mensagem });

/** Só https e só o Google: a API não pode servir para abrir outros endereços. */
function lerEndereco(texto, base) {
  let url;
  try { url = new URL(texto, base); } catch { return null; }
  const permitido = CURTOS.has(url.hostname) || GOOGLE.test(url.hostname);
  return url.protocol === "https:" && !url.port && !url.username && permitido ? url : null;
}

export async function onRequestPost({ request }) {
  const { link } = await lerJson(request);
  let url = typeof link === "string" && link.length <= 2000 ? lerEndereco(link) : null;
  if (!url) throw recusar("Cole um link do Google Maps.");
  const prazo = AbortSignal.timeout(PRAZO_MS);
  for (let n = 0; CURTOS.has(url.hostname); n++) {
    if (n === MAXIMO) throw recusar("Não deu para abrir este link.");
    let destino;
    try { destino = (await fetch(url.href, { redirect: "manual", signal: prazo })).headers.get("Location"); }
    catch { throw recusar("O Google não respondeu. Tente de novo."); }
    url = destino && lerEndereco(destino, url);
    if (!url) throw recusar("Não deu para abrir este link.");
  }
  return json({ url: url.href });
}
