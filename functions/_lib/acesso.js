// Validação do token do Cloudflare Access (JWT RS256).
// O cabeçalho com o e-mail sozinho não basta: sem conferir a assinatura, poderia ser forjado.

const VALIDADE_CHAVES_MS = 60 * 60 * 1000;
// Se a busca falhar, valem as chaves já conhecidas por até 24 h. O Access troca a chave a cada 6 semanas e mantém
// a anterior válida por 7 dias, então um dia não aceita nada que ele já recusaria na troca normal, e cobre uma
// queda longa do serviço. Não é mais que isso porque uma chave revogada às pressas continuaria aceita até o fim do prazo.
const PRAZO_SEM_BUSCA_MS = 24 * 60 * 60 * 1000;
const INTERVALO_BUSCA_MS = 60 * 1000;
const LIMITE_BUSCA_MS = 5000;
let cache = { dominio: null, chaves: null, em: 0, tentadoEm: 0 };

function base64url(texto) {
  const bin = atob(texto.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}
const lerParte = parte => JSON.parse(new TextDecoder().decode(base64url(parte)));

async function buscarChaves(dominio) {
  const r = await fetch(`https://${dominio}/cdn-cgi/access/certs`, { signal: AbortSignal.timeout(LIMITE_BUSCA_MS) });
  if (!r.ok) throw new Error(`Chaves do Access indisponíveis (${r.status})`);
  const lista = (await r.json())?.keys;
  const chaves = Array.isArray(lista) ? lista.filter(k => k?.kty === "RSA" && k.kid && k.n && k.e) : [];
  if (!chaves.length) throw new Error("O Access respondeu sem chaves");
  return chaves;
}

async function acharChave(dominio, kid) {
  const agora = Date.now(), idade = agora - cache.em;
  const conhecidas = cache.dominio === dominio && idade < PRAZO_SEM_BUSCA_MS ? cache.chaves : null;
  const chave = conhecidas?.find(k => k.kid === kid);
  if (chave && idade < VALIDADE_CHAVES_MS) return chave;
  // Chave desconhecida pode ser uma troca: busca de novo, no máximo uma vez por minuto.
  if (conhecidas && agora - cache.tentadoEm < INTERVALO_BUSCA_MS) return chave;
  try {
    const chaves = await buscarChaves(dominio);
    cache = { dominio, chaves, em: agora, tentadoEm: agora };
    return chaves.find(k => k.kid === kid);
  } catch (e) {
    if (!conhecidas) throw e;
    console.error(e);
    cache.tentadoEm = agora;
    return chave;
  }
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
