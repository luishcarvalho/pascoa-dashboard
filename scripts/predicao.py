"""
predicao.py — quanto comprar de cada ingrediente para uma meta de ovos.

Uso (npm run predicao faz tudo no banco fictício):
    python scripts/predicao.py --entrada X.json --saida Y.sql

Entrada: resultado de db/predicao_entrada.sql (JSON do wrangler). Saída: um INSERT em predicoes.
O formato gravado está em docs/api.md. Sem rede e sem acesso ao banco.

Modelo
  - Ovo já vendido entra com o consumo exato, calculado pelo banco. Só se sorteia o que falta para a meta.
  - Cada ovo novo tem um tipo e, dado o tipo, recheio, chocolate, casca e docinho independentes entre si.
    Meio a meio é uma opção de recheio como as outras: a mistura já vista, metade do consumo de cada.
  - Proporções: Dirichlet com as contagens de cada ano. O ano da temporada pesa 1 e cada ano para trás
    multiplica o peso por `peso_ano`, escolhido no backtest.
  - Contagens: multinomial, dadas as proporções.
  - Opção inativa conta no histórico, mas não é prevista: a parte dela vai para as opções ativas do mesmo
    grupo, na proporção de cada uma. "Sem docinho" não recebe essa parte: quem pedia um docinho que saiu
    escolheria outro.
  - O total de vendas não é previsto. A meta é de quem usa.
"""

import argparse
import json
from collections import defaultdict

import numpy as np

VERSAO = "2.0"
SEMENTE = 42
SIMULACOES = 10_000
METAS = list(range(0, 301, 10))
PERCENTIS = [50, 75, 90, 95]
PESOS_ANO = [1.0, 0.5, 0.25, 0.1]
PESO_PADRAO = 0.5        # sem anos suficientes para o backtest
MINIMO_OVOS = 30         # um ano com menos ovos que isso não serve para medir acerto
LIMITE_SQL = 100_000     # tamanho máximo de um comando no D1, em bytes


def preparar(dados):
    """Tabelas do modelo: itens (receitas e ingredientes), contagens por ano e consumo de cada opção."""
    itens = ([("ingrediente", i["id"]) for i in dados["ingredientes"]]
             + [("receita", r["id"]) for r in dados["receitas"]])
    coluna = {item: i for i, item in enumerate(itens)}
    tipos = sorted({c["tipo_ovo"] for c in dados["consumo"]})

    ovos = defaultdict(lambda: np.zeros(len(tipos)))
    for o in dados["ovos"]:
        ovos[o["temporada"]][tipos.index(o["tipo_ovo"])] += o["quantidade"]

    usado = defaultdict(lambda: np.zeros(len(itens)))
    for u in dados["usado"]:
        usado[u["temporada"]][coluna[u["item"], u["id"]]] += u["quantidade"]

    por_opcao = defaultdict(lambda: np.zeros(len(itens)))
    for c in dados["consumo"]:
        por_opcao[c["tipo_ovo"], c["alvo"], c["alvo_id"]][coluna[c["item"], c["id"]]] += c["quantidade"]

    ativo = {(o["alvo"], o["id"]): bool(o["ativo"]) for o in dados["opcoes"]}
    grupos = {}
    for tipo in tipos:
        for alvo in sorted({a for a, _ in ativo}):
            linhas = [e for e in dados["escolhas"] if e["tipo_ovo"] == tipo and e["alvo"] == alvo]
            opcoes = [(i, None) for a, i in ativo if a == alvo]
            opcoes += sorted({(e["id1"], e["id2"]) for e in linhas if e["id2"] is not None})
            if alvo == "docinho":
                opcoes.append((None, None))
            contagens = defaultdict(lambda n=len(opcoes): np.zeros(n))
            for e in linhas:
                contagens[e["temporada"]][opcoes.index((e["id1"], e["id2"]))] += e["quantidade"]
            grupos[tipo, alvo] = {
                "opcoes": opcoes,
                "contagens": contagens,
                # Sem docinho não gasta nada; no meio a meio, média das duas metades.
                "consumo": np.array([
                    np.mean([por_opcao[tipo, alvo, i] for i in opcao if i is not None] or [np.zeros(len(itens))], axis=0)
                    for opcao in opcoes]),
                "ativa": np.array([all(ativo[alvo, i] for i in opcao if i is not None) for opcao in opcoes]),
                "nenhuma": np.array([opcao == (None, None) for opcao in opcoes]),
            }

    # As regras por opção têm de dar o mesmo que as views do banco; se uma mudar, para aqui.
    for ano in ovos:
        conta = sum(g["contagens"][ano] @ g["consumo"] for g in grupos.values())
        if not np.allclose(conta, usado[ano], atol=1e-6):
            raise ValueError(f"{ano}: o consumo por opção não bate com as views do banco.")
    return {"itens": itens, "tipos": tipos, "ovos": ovos, "usado": usado, "grupos": grupos}


def alfa(contagens, referencia, peso_ano, tamanho):
    """Dirichlet a posteriori: um ovo repartido por igual entre as opções + contagens com peso por ano."""
    return 1 / tamanho + sum(peso_ano ** (referencia - ano) * c for ano, c in contagens.items())


def sortear_proporcoes(rng, modelo, anos, referencia, peso_ano, so_ativas, simulacoes):
    """Uma linha por simulação: proporção dos tipos de ovo e, em cada tipo, das opções de cada grupo."""
    def dirichlet(contagens, tamanho):
        usadas = {ano: contagens[ano] for ano in anos if ano in contagens}
        return rng.dirichlet(alfa(usadas, referencia, peso_ano, tamanho), size=simulacoes)

    p_tipos = dirichlet(modelo["ovos"], len(modelo["tipos"]))
    p_opcoes = {}
    for chave, g in modelo["grupos"].items():
        p = dirichlet(g["contagens"], len(g["opcoes"]))
        if so_ativas:
            ficam = g["ativa"] & ~g["nenhuma"]
            if not ficam.any():
                continue                  # grupo todo fora do catálogo: não há o que prever
            escolheu = p[:, ~g["nenhuma"]].sum(axis=1, keepdims=True)
            p[:, ficam] *= escolheu / p[:, ficam].sum(axis=1, keepdims=True)
            p[:, ~g["ativa"]] = 0
            p /= p.sum(axis=1, keepdims=True)   # tira o erro de arredondamento, que passaria de 1
        p_opcoes[chave] = p
    return p_tipos, p_opcoes


def sortear_contagens(rng, modelo, proporcoes, n):
    """Quantos dos n ovos novos caem em cada opção, por simulação."""
    p_tipos, p_opcoes = proporcoes
    por_tipo = dict(zip(modelo["tipos"], rng.multinomial(n, p_tipos).T))
    return {(tipo, alvo): rng.multinomial(por_tipo[tipo], p) for (tipo, alvo), p in p_opcoes.items()}


def simular(rng, modelo, proporcoes, novos):
    """Consumo dos ovos novos para cada total de `novos` (crescente): matriz simulação × item.

    Cada total continua do anterior, com as mesmas proporções; por isso meta maior nunca pede menos.
    """
    consumo = np.zeros((len(proporcoes[0]), len(modelo["itens"])))
    feitos = 0
    for n in novos:
        contagens = sortear_contagens(rng, modelo, proporcoes, n - feitos)
        consumo = consumo + sum(c @ modelo["grupos"][chave]["consumo"] for chave, c in contagens.items())
        feitos = n
        yield consumo


def testar_ano(modelo, ano, peso_ano, simulacoes=SIMULACOES):
    """Prevê um ano já encerrado usando só os anteriores e compara com o que foi gasto de verdade.

    Todas as opções valem: não se sabe o que estava ativo na época.
    """
    rng = np.random.default_rng(SEMENTE)
    n = int(modelo["ovos"][ano].sum())
    anteriores = [a for a in modelo["ovos"] if a < ano]
    proporcoes = sortear_proporcoes(rng, modelo, anteriores, ano, peso_ano, False, simulacoes)
    consumo, = simular(rng, modelo, proporcoes, [n])
    real = modelo["usado"][ano]
    previsto = np.percentile(consumo, PERCENTIS, axis=0)

    # Consumo médio até aquele ano: põe gramas e latas na mesma escala e tira o que nunca foi usado.
    ate_ano = [*anteriores, ano]
    escala = n * sum(modelo["usado"][a] for a in ate_ano) / sum(modelo["ovos"][a].sum() for a in ate_ano)
    vale = escala > 0
    # Erro de quantil: no P90, faltar custa 9 vezes o que custa sobrar.
    q = np.array(PERCENTIS)[:, None] / 100
    falta = real - previsto
    erro = np.maximum(q * falta, (q - 1) * falta)[:, vale] / escala[vale]
    return {
        "peso_ano": peso_ano, "temporada": ano, "ovos": n, "itens": int(vale.sum()),
        "erro": round(float(erro.mean()), 4),
        "cobertura": {f"p{p}": round(float((real <= linha + 1e-9)[vale].mean()), 2)
                      for p, linha in zip(PERCENTIS, previsto)},
    }


def escolher_peso(modelo, temporada):
    """Backtest de cada peso nos anos encerrados. Fica o de menor erro médio; no empate, o primeiro."""
    grandes = sorted(a for a, o in modelo["ovos"].items() if a < temporada and o.sum() >= MINIMO_OVOS)
    testes = [testar_ano(modelo, ano, peso) for peso in PESOS_ANO for ano in grandes[1:]]
    if not testes:
        return PESO_PADRAO, []
    erro = {p: np.mean([t["erro"] for t in testes if t["peso_ano"] == p]) for p in PESOS_ANO}
    return min(PESOS_ANO, key=erro.get), testes


def calcular(dados):
    """O campo `dados` da API, descrito em docs/api.md."""
    modelo = preparar(dados)
    if not modelo["ovos"]:
        raise ValueError("Não há nenhum ovo no banco para servir de base.")
    temporada = dados["temporada"]
    vendidos = int(modelo["ovos"][temporada].sum())
    peso_ano, testes = escolher_peso(modelo, temporada)

    rng = np.random.default_rng(SEMENTE)
    proporcoes = sortear_proporcoes(rng, modelo, list(modelo["ovos"]), temporada, peso_ano, True, SIMULACOES)
    novos = [max(0, meta - vendidos) for meta in METAS]
    exato = modelo["usado"][temporada]
    # percentil × meta × item
    tabela = np.stack([np.percentile(exato + c, PERCENTIS, axis=0)
                       for c in simular(rng, modelo, proporcoes, novos)], axis=1)

    def linhas(item, cadastro, *campos):
        saida = []
        for c in cadastro:
            i = modelo["itens"].index((item, c["id"]))
            if tabela[-1, -1, i] > 0:
                saida.append({campo: c[campo] for campo in campos} | {"vendido": round(float(exato[i]), 4)} | {
                    f"p{p}": [round(float(v), 4) for v in tabela[k, :, i]] for k, p in enumerate(PERCENTIS)})
        return saida

    return {
        "vendidos": vendidos,
        "metas": METAS,
        "ingredientes": linhas("ingrediente", dados["ingredientes"], "nome", "unidade"),
        "receitas": linhas("receita", dados["receitas"], "nome", "categoria"),
        "historico": [{"temporada": ano, "ovos": int(modelo["ovos"][ano].sum())}
                      for ano in sorted(modelo["ovos"]) if ano < temporada],
        "peso_ano": peso_ano,
        "backtest": testes,
    }


def comando_sql(temporada, resultado):
    texto = json.dumps(resultado, ensure_ascii=False, separators=(",", ":")).replace("'", "''")
    sql = (f"INSERT INTO predicoes (temporada, versao_modelo, payload)\n"
           f"VALUES ({int(temporada)}, '{VERSAO}', '{texto}');\n")
    if len(sql.encode()) > LIMITE_SQL:
        raise ValueError("A predição passou do tamanho que o D1 aceita num comando.")
    return sql


def main():
    argumentos = argparse.ArgumentParser(description="Predição de ingredientes.")
    argumentos.add_argument("--entrada", required=True)
    argumentos.add_argument("--saida", required=True)
    args = argumentos.parse_args()

    with open(args.entrada, encoding="utf-8") as f:
        dados = json.loads(json.load(f)[0]["results"][0]["entrada"])
    resultado = calcular(dados)
    with open(args.saida, "w", encoding="utf-8", newline="\n") as f:
        f.write(comando_sql(dados["temporada"], resultado))
    print(f"Temporada {dados['temporada']}: {resultado['vendidos']} ovos vendidos, "
          f"peso por ano {resultado['peso_ano']}, {len(resultado['backtest'])} testes no histórico.")


if __name__ == "__main__":
    main()
