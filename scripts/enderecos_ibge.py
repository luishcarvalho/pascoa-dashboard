"""Gera site/enderecos.json, a lista usada para sugerir o local de uma entrega em Dores.

Fonte: IBGE, Cadastro Nacional de Endereços para Fins Estatísticos (CNEFE), Censo 2022. Dado público, sem moradores.
Uso: python scripts/enderecos_ibge.py 3123205_DORES_DO_INDAIA.zip site/enderecos.json

Formato: { "RUA TAL": [[numero, lat, lon], [numero, lat, lon, 1], ...] }. O 1 marca posição duvidosa: longe de onde os
números vizinhos indicam, ou com o mesmo endereço em lugares diferentes.
"""
import csv
import io
import json
import math
import sys
import zipfile
from collections import defaultdict
from statistics import median

DUVIDA_M = 100
VIZINHOS_ATE = 80  # diferença de numeração até onde o meio do caminho entre dois vizinhos ainda diz algo


def metros(a, b):
    return math.hypot(a[0] - b[0], (a[1] - b[1]) * math.cos(math.radians(a[0]))) * 111320


def ler(caminho):
    """rua → número → posições. Fora: sem número e quilômetro de estrada."""
    with zipfile.ZipFile(caminho) as z:
        nome = next(n for n in z.namelist() if n.lower().endswith(".csv"))
        bruto = z.read(nome)
    try:
        texto = bruto.decode("utf-8-sig")
    except UnicodeDecodeError:
        texto = bruto.decode("latin-1")
    ruas = defaultdict(lambda: defaultdict(list))
    for x in csv.DictReader(io.StringIO(texto), delimiter=";"):
        numero = x["NUM_ENDERECO"]
        if x["DSC_MODIFICADOR"] == "KM" or not numero.isdigit() or int(numero) == 0:
            continue
        rua = " ".join(filter(None, (x["NOM_TIPO_SEGLOGR"], x["NOM_TITULO_SEGLOGR"], x["NOM_SEGLOGR"])))
        ruas[rua][int(numero)].append((float(x["LATITUDE"]), float(x["LONGITUDE"])))
    return ruas


def pontos(numeros):
    meio = {n: (median(p[0] for p in v), median(p[1] for p in v)) for n, v in numeros.items()}
    ordem = sorted(meio)
    saida = []
    for i, n in enumerate(ordem):
        duvida = any(metros(p, meio[n]) > DUVIDA_M for p in numeros[n])
        if 0 < i < len(ordem) - 1 and ordem[i + 1] - ordem[i - 1] <= VIZINHOS_ATE:
            a, b = ordem[i - 1], ordem[i + 1]
            f = (n - a) / (b - a)
            esperado = tuple(meio[a][k] + f * (meio[b][k] - meio[a][k]) for k in (0, 1))
            duvida = duvida or metros(esperado, meio[n]) > DUVIDA_M
        saida.append([n, round(meio[n][0], 6), round(meio[n][1], 6)] + ([1] if duvida else []))
    return saida


def main(origem, destino):
    dados = {rua: pontos(numeros) for rua, numeros in sorted(ler(origem).items())}
    with open(destino, "w", encoding="utf-8", newline="\n") as f:
        json.dump(dados, f, ensure_ascii=False, separators=(",", ":"))
        f.write("\n")
    total = sum(map(len, dados.values()))
    print(f"{len(dados)} ruas, {total} endereços, {sum(len(p) > 3 for v in dados.values() for p in v)} duvidosos")


if __name__ == "__main__":
    main(*sys.argv[1:])
