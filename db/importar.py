"""
importar.py
Converte o histórico (CSVs de 2024/2025 e a planilha de 2026) em um arquivo SQL de carga
para o D1, resolvendo os apelidos de recheio/docinho para o catálogo.

Uso (da raiz do repositório):
    python db/importar.py
    wrangler d1 execute pascoa --local --file _import/carga.sql

Entradas:
    data/historico/pascoa_2024.csv, pascoa_2025.csv    (anônimos, versionados)
    _backup_2026/planilha/Encomendas.csv, Gastos.csv   (dados pessoais, fora do git)
    data/geocache.json                                 (coordenadas dos endereços)
Saída:
    _import/carga.sql   (contém dados pessoais, fora do git)

A carga é idempotente: apaga antes tudo o que tiver origem 'importacao-*'.
Os IDs seguem a faixa AAAA0000 + sequência, para nunca colidir entre anos.
O script para com erro se encontrar um valor que não sabe mapear.
"""

from __future__ import annotations

import json
import os
import re
import sys
import unicodedata
from collections import Counter, defaultdict

import pandas as pd

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CSV_2024 = os.path.join(RAIZ, "data", "historico", "pascoa_2024.csv")
CSV_2025 = os.path.join(RAIZ, "data", "historico", "pascoa_2025.csv")
CSV_2026 = os.path.join(RAIZ, "_backup_2026", "planilha", "Encomendas.csv")
CSV_GASTOS_2026 = os.path.join(RAIZ, "_backup_2026", "planilha", "Gastos.csv")
GEOCACHE = os.path.join(RAIZ, "data", "geocache.json")
SAIDA = os.path.join(RAIZ, "_import", "carga.sql")

# ── Catálogo (IDs de db/migrations/0002_catalogo.sql) ───────────────────────

CHOCOLATES = {"blend": 1, "branco": 2, "preto": 3, "branco e preto (1 casca de cada)": 4}
CASCAS = {"lisa": 1, "oreo": 2, "crocante": 3, "confeti": 4, "confeti/lisa": 4}

R_BRIG, R_FERRERO, R_NINHO_NUT, R_NINHO_MOR, R_MARAC, R_PREST, R_KIDS, R_NINHO_KIDS, R_NINHO = range(1, 10)
# texto normalizado → (recheio_id, recheio2_id)
RECHEIOS = {
    "brigadeiro":                    (R_BRIG, None),
    "brigadeiro 70%":                (R_BRIG, None),
    "brigadeiro c/ nutella":         (R_BRIG, None),
    "ferrero rocher":                (R_FERRERO, None),
    "ninho com nutella":             (R_NINHO_NUT, None),
    "ninho c/ nutella":              (R_NINHO_NUT, None),
    "ninho com morango":             (R_NINHO_MOR, None),
    "maracuja":                      (R_MARAC, None),
    "prestigio":                     (R_PREST, None),
    "kids":                          (R_KIDS, None),
    "ninho kids":                    (R_NINHO_KIDS, None),
    "ninho":                         (R_NINHO, None),
    "ninho com brigadeiro":          (R_NINHO, None),
    "prestigio e ninho com nutella": (R_PREST, R_NINHO_NUT),
    "ninho nutella/ferrero":         (R_NINHO_NUT, R_FERRERO),
}

SEM_DOCINHO = {"nao", "-", "nenhum"}
DOCINHOS = {
    "ninho":                    1,
    "brigadeiro":               2,
    "brigadeiro e morangos":    3,
    "ninho e morangos":         4,
    "ninho e brigadeiros":      5,
    "brigadeiro e ninho":       5,
    "brigadeiro/ninho/confeti": 5,
    "ferrero rocher":           6,
    "kids":                     7,
    "ninho kids":               8,
    "morangos":                 9,
    "ninho e confeti":          10,
    "brigadeiro e confeti":     11,
    "brigadeiros e confeti":    11,
    "brigadeiro e coco":        12,
}

TURNOS = {"manha": "Manhã", "tarde": "Tarde", "noite": "Noite"}
METODOS = {"pix": "Pix", "dinheiro": "Dinheiro", "cartao": "Cartão"}
CATEGORIAS_GASTO = {"Matéria Prima", "Embalagem", "Utensílios", "Custo Operacional", "Marketing", "Outros"}
RETIRADA_RE = re.compile(r"retirada|retira|pickup|buscar", re.IGNORECASE)

# ── Helpers ─────────────────────────────────────────────────────────────────

problemas: list[str] = []


def chave(s) -> str:
    """Texto minúsculo, sem acento e sem espaços repetidos."""
    if s is None or (isinstance(s, float) and pd.isna(s)):
        return ""
    s = unicodedata.normalize("NFKD", str(s)).encode("ascii", "ignore").decode()
    return re.sub(r"\s+", " ", s).strip().lower()


def texto(s) -> str | None:
    if s is None or (isinstance(s, float) and pd.isna(s)):
        return None
    s = str(s).strip()
    return s or None


def centavos(s) -> int:
    """'R$ 1.234,56' | 'R$50' | 'RS50' | '70.5' → centavos."""
    t = texto(s)
    if not t:
        return 0
    t = re.sub(r"^R\s*[$S]\s*", "", t, flags=re.IGNORECASE).replace(" ", "")
    if "," in t:
        t = t.replace(".", "").replace(",", ".")
    try:
        return round(float(t) * 100)
    except ValueError:
        problemas.append(f"valor monetário inválido: {s!r}")
        return 0


def data_iso(s, ano: int) -> str | None:
    """'30/03' | 'Sab - 04/04' → 'AAAA-MM-DD'."""
    m = re.search(r"(\d{1,2})/(\d{1,2})", str(s or ""))
    return f"{ano}-{int(m.group(2)):02d}-{int(m.group(1)):02d}" if m else None


def booleano(s) -> bool:
    return chave(s) in {"true", "sim", "1", "verdadeiro"}


def mapear(tabela: dict, valor, rotulo: str, ano: int):
    k = chave(valor)
    if not k:
        return None
    if k not in tabela:
        problemas.append(f"{ano}: {rotulo} desconhecido: {valor!r}")
        return None
    return tabela[k]


def mapear_docinho(valor, ano: int):
    k = chave(valor)
    if not k or k in SEM_DOCINHO:
        return None
    return mapear(DOCINHOS, valor, "docinho", ano)


def status(feito, entregue) -> str:
    if booleano(entregue):
        return "entregue"
    return "feito" if booleano(feito) else "a_fazer"


def sql(v) -> str:
    if v is None:
        return "NULL"
    if isinstance(v, bool):
        return "1" if v else "0"
    if isinstance(v, (int, float)):
        return repr(v)
    return "'" + str(v).replace("'", "''") + "'"


def insert(tabela: str, linha: dict) -> str:
    cols = ", ".join(linha)
    vals = ", ".join(sql(v) for v in linha.values())
    return f"INSERT INTO {tabela} ({cols}) VALUES ({vals});"


def ler_csv(caminho: str) -> pd.DataFrame:
    try:
        df = pd.read_csv(caminho, encoding="utf-8", dtype=str)
    except UnicodeDecodeError:
        df = pd.read_csv(caminho, encoding="cp1252", dtype=str)
    df.columns = [c.strip() for c in df.columns]
    return df.loc[:, [c for c in df.columns if c and not c.startswith("Unnamed")]]


def originais(row, colunas) -> str:
    return json.dumps({c: texto(row.get(c)) for c in colunas if c in row and texto(row.get(c))},
                      ensure_ascii=False)


# ── Histórico anônimo (2024 e 2025): um pedido por ovo ──────────────────────

def importar_anonimo(ano: int, df: pd.DataFrame, out: list[str], resumo: dict) -> None:
    col_crianca = next((c for c in df.columns if chave(c).startswith("crian")), None)
    seq = 0
    for _, row in df.iterrows():
        tipo = texto(row.get("Tipo"))
        if not tipo:
            continue                      # linhas vazias da planilha
        seq += 1
        pid = iid = ano * 10000 + seq
        recheio = mapear(RECHEIOS, row.get("Recheio"), "recheio", ano) or (None, None)
        preco = centavos(row.get("Total"))

        out.append(insert("pedidos", {
            "id": pid, "temporada": ano, "dia_entrega": data_iso(row.get("Dia Entrega"), ano),
            "modalidade": "retirada", "origem": f"importacao-{ano}",
        }))
        out.append(insert("itens", {
            "id": iid, "pedido_id": pid, "tipo_ovo": tipo.capitalize(),
            "chocolate_id": mapear(CHOCOLATES, row.get("Chocolate"), "chocolate", ano),
            "casca_id": mapear(CASCAS, row.get("Casca"), "casca", ano),
            "recheio_id": recheio[0], "recheio2_id": recheio[1],
            "docinho_id": mapear_docinho(row.get("Docinho"), ano),
            "infantil": chave(row.get(col_crianca)).startswith("sim") if col_crianca else False,
            "preco_centavos": preco,
            "status": status(row.get("Feito"), row.get("Entregue")),
            "dados_originais": originais(row, ["Dia Entrega", "Tipo", "Chocolate", "Casca", "Recheio",
                                               "Docinho", col_crianca, "Total", "Recebido", "Pago"]),
        }))

        # Pagamento: 2025 tem "Recebido"; 2024 só tem "Pago" (True/False) + "Total".
        if "Recebido" in df.columns:
            pago = centavos(row.get("Recebido"))
        else:
            pago = preco if booleano(row.get("Pago")) else 0
        if pago > 0:
            out.append(insert("pagamentos", {
                "id": pid, "pedido_id": pid, "valor_centavos": pago,
                "metodo": mapear(METODOS, row.get("Pagamento"), "método", ano) if "Pagamento" in df.columns else None,
                "observacao": f"importado da planilha {ano}",
            }))
        resumo["itens"] += 1
        resumo["valor"] += preco
        resumo["pago"] += pago
    resumo["pedidos"] = seq


# ── 2026: clientes, pedidos agrupados, itens, pagamentos ────────────────────

def importar_2026(df: pd.DataFrame, geocache: dict, out: list[str], resumo: dict) -> None:
    ano = 2026
    df = df[df["Nome"].map(texto).notna()].copy()
    df["_nome"] = df["Nome"].map(chave)
    df["_end"] = df["Endereço"].map(lambda s: texto(s) or "")
    df["_ret"] = df["_end"].map(lambda e: not e or bool(RETIRADA_RE.search(e)))

    # Clientes: um por nome; endereço padrão = o endereço de entrega mais usado.
    clientes: dict[str, int] = {}
    for i, (nome_k, g) in enumerate(sorted(df.groupby("_nome"), key=lambda x: x[1].index.min()), start=1):
        cid = ano * 10000 + i
        clientes[nome_k] = cid
        entregas = g.loc[~g["_ret"], "_end"]
        endereco = Counter(entregas).most_common(1)[0][0] if len(entregas) else None
        geo = geocache.get(endereco) if endereco else None
        out.append(insert("clientes", {
            "id": cid, "nome": texto(g["Nome"].iloc[0]), "endereco": endereco,
            "cidade": texto(g["Cidade"].dropna().iloc[0]) if g["Cidade"].notna().any() else None,
            "lat": geo["lat"] if geo else None, "lon": geo["lon"] if geo else None,
            "origem": f"importacao-{ano}",
        }))
    resumo["clientes"] = len(clientes)

    # Pedidos: mesmo cliente + dia + turno + endereço. Ordem = menor código P###.
    df["_cod"] = df["Pedido"].map(lambda s: int(re.sub(r"\D", "", str(s)) or 99999))
    grupos = df.groupby(["_nome", df["Dia Entrega"].fillna(""), df["Turno"].fillna(""), "_end"], sort=False)
    grupos = sorted(grupos, key=lambda x: x[1]["_cod"].min())

    for seq, (_, g) in enumerate(grupos, start=1):
        pid = ano * 10000 + seq
        primeiro = g.iloc[0]
        endereco = primeiro["_end"]
        retirada = bool(primeiro["_ret"])
        geo = None if retirada else geocache.get(endereco)
        obs_end = endereco if (retirada and endereco and chave(endereco) != "retirada") else None
        out.append(insert("pedidos", {
            "id": pid, "temporada": ano, "cliente_id": clientes[primeiro["_nome"]],
            "dia_entrega": data_iso(primeiro.get("Dia Entrega"), ano),
            "turno": mapear(TURNOS, primeiro.get("Turno"), "turno", ano),
            "modalidade": "retirada" if retirada else "entrega",
            "endereco_entrega": None if retirada else endereco,
            "cidade": texto(primeiro.get("Cidade")),
            "lat": geo["lat"] if geo else None, "lon": geo["lon"] if geo else None,
            "taxa_entrega_centavos": sum(centavos(v) for v in g["Entrega"]),
            "observacao": f"Endereço na planilha: {obs_end}" if obs_end else None,
            "origem": f"importacao-{ano}",
        }))
        for _, row in g.iterrows():
            iid = ano * 10000 + int(row["_cod"])
            recheio = mapear(RECHEIOS, row.get("Recheio"), "recheio", ano) or (None, None)
            tipo = texto(row.get("Tipo"))
            if not tipo:
                problemas.append(f"2026: pedido {row['Pedido']} sem tipo")
                continue
            preco = centavos(row.get("Valor"))
            out.append(insert("itens", {
                "id": iid, "pedido_id": pid, "tipo_ovo": tipo.capitalize(),
                "chocolate_id": mapear(CHOCOLATES, row.get("Chocolate"), "chocolate", ano),
                "recheio_id": recheio[0], "recheio2_id": recheio[1],
                "docinho_id": mapear_docinho(row.get("Docinho"), ano),
                "infantil": booleano(row.get("Infantil")),
                "preco_centavos": preco,
                "status": status(row.get("Feito"), row.get("Entregue")),
                "observacao": texto(row.get("Observação")),
                "codigo_legado": texto(row.get("Pedido")),
                "dados_originais": originais(row, ["Tipo", "Chocolate", "Recheio", "Docinho", "Infantil",
                                                   "Dia Entrega", "Turno", "Valor", "Entrega",
                                                   "Recebido", "Faltante"]),
            }))
            resumo["itens"] += 1
            resumo["valor"] += preco
        pago = sum(centavos(v) for v in g["Recebido"])
        if pago > 0:
            out.append(insert("pagamentos", {
                "id": pid, "pedido_id": pid, "valor_centavos": pago,
                "observacao": "importado da planilha 2026 (data e método não registrados)",
            }))
        resumo["pago"] += pago
        resumo["taxa"] += sum(centavos(v) for v in g["Entrega"])
    resumo["pedidos"] = len(grupos)


def importar_gastos_2026(df: pd.DataFrame, out: list[str], resumo: dict) -> None:
    ano = 2026
    seq = 0
    for _, row in df.iterrows():
        if not texto(row.get("Produto")) and not centavos(row.get("Valor Total")):
            continue
        seq += 1
        categoria = texto(row.get("Categoria"))
        if categoria and categoria not in CATEGORIAS_GASTO:
            problemas.append(f"gasto: categoria desconhecida {categoria!r}")
        parcelas = texto(row.get("Parcelas"))
        quantidade = texto(row.get("Quantidade"))
        valor = centavos(row.get("Valor Total"))
        traco = lambda v: None if texto(v) in (None, "-") else texto(v)
        out.append(insert("gastos", {
            "id": ano * 10000 + seq, "temporada": ano, "data": data_iso(row.get("Data"), ano),
            "categoria": categoria, "produto": texto(row.get("Produto")), "volume": texto(row.get("Volume")),
            "loja": texto(row.get("Loja")),
            "quantidade": float(quantidade) if quantidade else None,
            "valor_unitario_centavos": centavos(row.get("Valor Un")) if texto(row.get("Valor Un")) else None,
            "valor_total_centavos": valor,
            "metodo": mapear(METODOS, row.get("Método"), "método", ano),
            "parcelas": int(float(parcelas)) if parcelas else None,
            "banco": traco(row.get("Banco")), "desconto": traco(row.get("Desconto")),
            "observacao": texto(row.get("Observação")), "origem": f"importacao-{ano}",
        }))
        resumo["valor"] += valor
    resumo["gastos"] = seq


# ── Main ────────────────────────────────────────────────────────────────────

def main() -> None:
    for caminho in (CSV_2024, CSV_2025, CSV_2026, CSV_GASTOS_2026, GEOCACHE):
        if not os.path.exists(caminho):
            sys.exit(f"Arquivo não encontrado: {caminho}")

    with open(GEOCACHE, encoding="utf-8") as f:
        geocache = {k: v for k, v in json.load(f).items() if v and not k.startswith("__")}

    out = [
        "-- Carga gerada por db/importar.py. CONTÉM DADOS PESSOAIS: não commitar.",
        "-- Apaga a importação anterior (só registros com origem 'importacao-*').",
        "DELETE FROM pagamentos WHERE pedido_id IN (SELECT id FROM pedidos WHERE origem LIKE 'importacao-%');",
        "DELETE FROM itens WHERE pedido_id IN (SELECT id FROM pedidos WHERE origem LIKE 'importacao-%');",
        "DELETE FROM pedidos WHERE origem LIKE 'importacao-%';",
        "DELETE FROM clientes WHERE origem LIKE 'importacao-%';",
        "DELETE FROM gastos WHERE origem LIKE 'importacao-%';",
    ]
    resumos: dict = defaultdict(lambda: defaultdict(int))
    importar_anonimo(2024, ler_csv(CSV_2024), out, resumos[2024])
    importar_anonimo(2025, ler_csv(CSV_2025), out, resumos[2025])
    importar_2026(ler_csv(CSV_2026), geocache, out, resumos[2026])
    importar_gastos_2026(ler_csv(CSV_GASTOS_2026), out, resumos["gastos 2026"])

    if problemas:
        print("ERRO: valores que o importador não sabe mapear:")
        for p in sorted(set(problemas)):
            print("  -", p)
        sys.exit(1)

    os.makedirs(os.path.dirname(SAIDA), exist_ok=True)
    with open(SAIDA, "w", encoding="utf-8") as f:
        f.write("\n".join(out) + "\n")

    print(f"OK: {SAIDA} ({len(out)} comandos)")
    for k, r in resumos.items():
        partes = [f"{n}={v / 100:,.2f}" if n in ("valor", "pago", "taxa") else f"{n}={v}" for n, v in r.items()]
        print(f"  {k}: " + ", ".join(partes))


if __name__ == "__main__":
    main()
