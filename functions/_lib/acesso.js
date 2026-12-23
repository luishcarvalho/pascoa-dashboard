// Validação do token do Cloudflare Access (JWT RS256).
// O cabeçalho com o e-mail sozinho não basta: sem conferir a assinatura, poderia ser forjado.

const VALIDADE_CHAVES_MS = 60 * 60 * 1000;
let cache = { dominio: null, chaves: null, em: 0 };

function base64url(texto) {
  const bin = atob(texto.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}
const lerParte = parte => JSON.parse(new TextDecoder().decode(base64url(parte)));

async function buscarChaves(dominio) {
  const r = await fetch(`https://${dominio}/cdn-cgi/access/certs`);
  if (!r.ok) throw new Error(`Chaves do Access indisponíveis (${r.status})`);
  cache = { dominio, chaves: (await r.json()).keys, em: Date.now() };
  return cache.chaves;
}

async function acharChave(dominio, kid) {
  const valido = cache.dominio === dominio && Date.now() - cache.em < VALIDADE_CHAVES_MS;
  const chaves = valido ? cache.chaves : await buscarChaves(dominio);
  return chaves.find(k => k.kid === kid)
    // O Access troca as chaves de tempos em tempos: busca de novo, no máximo uma vez por minuto.
    ?? (valido && Date.now() - cache.em > 60_000
      ? (await buscarChaves(dominio)).find(k => k.kid === kid) : undefined);
}

/** Devolve o e-mail do token ou null se ele não for válido. */
export async function emailDoToken(token, dominio, aud) {
  const partes = (token ?? "").split(".");
  if (partes.length !== 3) return null;
  let cabecalho, dados, assinatura;
  try {
    cabecalho = lerParte(partes[0]);
    dados = lerParte(partes[1]);
    assinatura = base64url(partes[2]);
  } catch { return null; }
  if (cabecalho?.alg !== "RS256" || !dados) return null;

  const jwk = await acharChave(dominio, cabecalho.kid);
  if (!jwk) return null;
  const algoritmo = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  const chave = await crypto.subtle.importKey(
    "jwk", { kty: jwk.kty, n: jwk.n, e: jwk.e }, algoritmo, false, ["verify"]);
  const ok = await crypto.subtle.verify(
    algoritmo, chave, assinatura, new TextEncoder().encode(`${partes[0]}.${partes[1]}`));
  if (!ok) return null;

  const agora = Date.now() / 1000;
  if (dados.iss !== `https://${dominio}`) return null;
  if (![].concat(dados.aud ?? []).includes(aud)) return null;
  if (!(dados.exp > agora) || (dados.nbf ?? 0) > agora + 60) return null;
  return typeof dados.email === "string" && dados.email ? dados.email.toLowerCase() : null;
}
