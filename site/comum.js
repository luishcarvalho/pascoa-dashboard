// Funções comuns das telas. Carregar antes do script da página.

/** Escapa texto para innerHTML e atributos entre aspas. */
function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** 7550 → "R$ 75,50" */
function reais(centavos) {
  return ((centavos ?? 0) / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

/** "2027-03-26" → "sex 26/03" */
function dataBr(iso) {
  if (!iso) return "—";
  const [a, m, d] = iso.split("-").map(Number);
  const semana = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"][new Date(Date.UTC(a, m - 1, d)).getUTCDay()];
  return `${semana} ${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}`;
}

/** Menu das telas. menu("pedidos") devolve o HTML com a tela atual marcada. */
function menu(atual) {
  const telas = [
    ["cadastro", "Cadastro"], ["pedidos", "Produção"], ["rotas", "Entregas"], ["metricas", "Métricas"],
    ["financeiro", "Financeiro"], ["gastos", "Gastos"], ["predicao", "Predição"],
  ];
  return `<nav class="menu" aria-label="Telas">${telas.map(([url, nome]) =>
    `<a href="/${url}"${url === atual ? ' aria-current="page"' : ""}>${nome}</a>`).join("")}</nav>`;
}

/** Erro da API. codigo "sem_conexao" quando não houve resposta; "nao_autenticado" quando o login expirou. */
class ErroDaApi extends Error {
  constructor(status, erro) {
    super(erro.mensagem);
    this.status = status;
    this.codigo = erro.codigo;
    this.campos = erro.campos ?? {};
    this.dados = erro;
  }
}

/**
 * api("GET", "catalogo") ou api("POST", "pedidos", {...}). Contrato em docs/api.md.
 * `sinal` (AbortSignal, opcional) cancela o envio; cancelado, conta como sem conexão.
 */
async function api(metodo, caminho, corpo, sinal) {
  const semConexao = () => new ErroDaApi(0, { codigo: "sem_conexao", mensagem: "Sem conexão. Tente de novo." });
  let r;
  try {
    r = await fetch(`/api/${caminho}`, {
      method: metodo,
      redirect: "manual",
      headers: corpo === undefined ? {} : { "Content-Type": "application/json" },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
      signal: sinal,
    });
  } catch {
    throw semConexao();
  }
  // Com o login expirado, o Access redireciona para a página dele em vez de chamar a API.
  if (r.type === "opaqueredirect") {
    throw new ErroDaApi(401, { codigo: "nao_autenticado", mensagem: "Seu login expirou. Entre novamente." });
  }
  if (r.status === 204) return null;
  const dados = await r.json().catch(() => null);
  if (dados === null && sinal?.aborted) throw semConexao();
  if (!r.ok || dados === null) {
    throw new ErroDaApi(r.status, dados?.erro ?? { codigo: "erro_interno", mensagem: "Algo deu errado. Tente de novo." });
  }
  return dados;
}

/** api() que cancela o envio depois de `limiteMs`: rede de celular pode ficar muda por minutos. */
async function apiComPrazo(limiteMs, metodo, caminho, corpo) {
  const controle = new AbortController();
  const relogio = setTimeout(() => controle.abort(), limiteMs);
  try { return await api(metodo, caminho, corpo, controle.signal); }
  finally { clearTimeout(relogio); }
}

/** Recarrega ao voltar ao app e ao voltar pelo navegador, que pode mostrar a página guardada na memória. */
function aoVoltar(recarregar) {
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") recarregar(); });
  window.addEventListener("pageshow", ev => { if (ev.persisted) recarregar(); });
}

/** Hora do aparelho: "14:05" */
function horaCurta(momento = new Date()) {
  return momento.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}
