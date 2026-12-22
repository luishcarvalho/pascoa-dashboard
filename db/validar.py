"""
validar.py
Confere o banco D1 depois da importação:
  1. totais por temporada (pedidos, itens, valores) contra as fontes;
  2. 2026 contra os JSONs que o dashboard antigo publicou (_backup_2026/site_json);
  3. integridade do catálogo (consumo sem alvo, recheio ativo sem regra etc.).

Uso (da raiz do repositório):
    python db/validar.py            # banco local
    python db/validar.py --remote   # banco remoto
Sai com código 1 se alguma checagem obrigatória falhar.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BACKUP = os.path.join(RAIZ, "_backup_2026", "site_json")
ALVO = "--remote" if "--remote" in sys.argv else "--local"

falhas: list[str] = []


def wrangler_cmd() -> list[str]:
    exe = shutil.which("wrangler")
    if not exe:
        sys.exit("wrangler não encontrado no PATH")
    # No Windows, chamar o .js direto evita o cmd.exe mexer nas aspas e no % do SQL.
    js = os.path.join(os.path.dirname(exe), "node_modules", "wrangler", "bin", "wrangler.js")
    return ["node", js] if os.path.exists(js) else [exe]


WRANGLER = wrangler_cmd()


def q(sql: str) -> list[dict]:
    r = subprocess.run(WRANGLER + ["d1", "execute", "pascoa", ALVO, "--json", "--command", sql],
                       capture_output=True, text=True, encoding="utf-8", cwd=RAIZ)
    if r.returncode != 0:
        sys.exit(f"Erro no wrangler:\n{r.stdout}\n{r.stderr}")
    return json.loads(r.stdout)[0]["results"]


def checar(cond: bool, msg: str) -> None:
    print(("  ✅ " if cond else "  ❌ ") + msg)
    if not cond:
        falhas.append(msg)


def perto(a: float, b: float, tol: float = 0.011) -> bool:
    return abs((a or 0) - (b or 0)) <= tol


# ── 1. Totais por temporada ─────────────────────────────────────────────────

def totais() -> None:
    print("\n1. Totais por temporada")
    esperado = {  # da saída de db/importar.py e das planilhas
        2024: {"itens": 81, "valor": 4250.00},
        2025: {"itens": 127, "valor": 8270.00},
        2026: {"itens": 160, "valor": 11777.00},
    }
    rows = q("""
        SELECT p.temporada, COUNT(DISTINCT p.id) AS pedidos, SUM(s.n_itens) AS itens,
               SUM(s.valor_itens_centavos) / 100.0 AS valor, SUM(s.taxa_entrega_centavos) / 100.0 AS taxa,
               SUM(s.pago_centavos) / 100.0 AS pago, SUM(s.faltante_centavos) / 100.0 AS faltante
        FROM pedidos p JOIN v_pedidos_saldo s ON s.pedido_id = p.id
        GROUP BY p.temporada ORDER BY p.temporada""")
    for r in rows:
        print(f"     {r['temporada']}: {r['pedidos']} pedidos, {r['itens']} itens, valor R$ {r['valor']:,.2f}, "
              f"taxa R$ {r['taxa']:,.2f}, pago R$ {r['pago']:,.2f}, faltante R$ {r['faltante']:,.2f}")
        e = esperado.get(r["temporada"])
        if e:
            checar(r["itens"] == e["itens"] and perto(r["valor"], e["valor"]),
                   f"{r['temporada']}: itens e valor batem com a planilha")
    g = q("SELECT COUNT(*) AS n, SUM(valor_total_centavos) / 100.0 AS total FROM gastos WHERE temporada = 2026")[0]
    print(f"     gastos 2026: {g['n']} lançamentos, R$ {g['total']:,.2f}")


# ── 2. 2026 contra o dashboard antigo ───────────────────────────────────────

def paridade_2026() -> None:
    print("\n2. 2026 contra os JSONs do dashboard antigo")
    fin = json.load(open(os.path.join(BACKUP, "financeiro.json"), encoding="utf-8"))
    met = json.load(open(os.path.join(BACKUP, "metrics.json"), encoding="utf-8"))["overall"]

    s = q("""SELECT SUM(valor_itens_centavos) / 100.0 AS receita, SUM(pago_centavos) / 100.0 AS pago,
                    SUM(faltante_centavos) / 100.0 AS faltante, SUM(n_itens) AS itens
             FROM v_pedidos_saldo WHERE temporada = 2026""")[0]
    g = q("SELECT SUM(valor_total_centavos) / 100.0 AS total FROM gastos WHERE temporada = 2026")[0]
    checar(perto(s["receita"], fin["receita_bruta"]), f"receita bruta R$ {s['receita']:,.2f} = {fin['receita_bruta']:,.2f}")
    checar(perto(s["pago"], fin["recebido"]), f"recebido R$ {s['pago']:,.2f} = {fin['recebido']:,.2f}")
    checar(perto(g["total"], fin["gastos_total"]), f"gastos R$ {g['total']:,.2f} = {fin['gastos_total']:,.2f}")
    checar(s["itens"] == met["total_pedidos"], f"ovos {s['itens']} = {met['total_pedidos']}")
    dif = s["faltante"] - fin["faltante"]
    print(f"  ℹ️  faltante calculado R$ {s['faltante']:,.2f} × digitado na planilha R$ {fin['faltante']:,.2f} "
          f"(diferença R$ {dif:,.2f}; agora o faltante é calculado: itens + taxa − pagamentos)")

    # Nenhuma linha perdida: contagem pelos textos originais.
    for campo in ("Recheio", "Docinho", "Tipo", "Chocolate"):
        rows = q(f"""SELECT json_extract(i.dados_originais, '$.{campo}') AS v, COUNT(*) AS n
                     FROM itens i JOIN pedidos p ON p.id = i.pedido_id
                     WHERE p.temporada = 2026 GROUP BY v""")
        banco = {r["v"]: r["n"] for r in rows if r["v"]}
        antigo = met["counts"][campo]
        checar(banco == antigo, f"contagem por {campo} igual à do dashboard antigo")

    # Ingredientes. Diferenças esperadas vêm das combinações que o código antigo ignorava.
    print("\n   Recheio — receitas a produzir (banco × antigo):")
    rows = q("""SELECT r.nome, SUM(c.quantidade) AS qtd
                FROM v_item_componentes c JOIN itens i ON i.id = c.item_id JOIN pedidos p ON p.id = i.pedido_id
                JOIN receitas r ON r.id = c.receita_id
                WHERE p.temporada = 2026 GROUP BY r.nome""")
    banco = {r["nome"]: r["qtd"] for r in rows}
    nomes = {"Brigadeiro": "Recheio de Brigadeiro", "Ninho": "Recheio de Ninho",
             "Maracujá": "Recheio de Maracujá", "Coco": "Recheio de Coco"}
    for k in nomes:
        b, v = banco.get(nomes[k], 0), met["receitas_recheios_total"].get(k, 0)
        print(f"     {k:<12} {b:7.2f} × {v:7.2f}  {'ok' if perto(b, v) else f'Δ {b - v:+.2f}'}")
    print("   Docinho — receitas (banco × antigo):")
    for k, v in met["receitas_docinhos_total"].items():
        b = banco.get(f"Docinho de {k}", 0)
        print(f"     {k:<12} {b:7.2f} × {v:7.2f}  {'ok' if perto(b, v) else f'Δ {b - v:+.2f}'}")
    print("   Chocolate da casca em gramas (banco × antigo):")
    rows = q("""SELECT ing.nome, SUM(c.quantidade) AS qtd
                FROM v_item_componentes c JOIN itens i ON i.id = c.item_id JOIN pedidos p ON p.id = i.pedido_id
                JOIN ingredientes ing ON ing.id = c.ingrediente_id
                WHERE p.temporada = 2026 AND c.alvo = 'chocolate' GROUP BY ing.nome""")
    banco = {r["nome"].replace("Chocolate ", ""): r["qtd"] for r in rows}
    for k, v in met["gasto_por_chocolate_gramas"].items():
        b = banco.get(k, 0)
        checar(perto(b, v), f"{k}: {b:,.0f} g = {v:,.0f} g")

    print("   Itens de 2026 que o código antigo não contava (explicam as diferenças acima):")
    rows = q("""SELECT json_extract(dados_originais, '$.Tipo') AS tipo,
                       json_extract(dados_originais, '$.Recheio') AS recheio,
                       json_extract(dados_originais, '$.Docinho') AS docinho, COUNT(*) AS n
                FROM itens i JOIN pedidos p ON p.id = i.pedido_id
                WHERE p.temporada = 2026 AND (
                      (i.tipo_ovo = 'Colher'  AND i.recheio_id IN (6, 9))
                   OR (i.tipo_ovo = 'Trufado' AND i.recheio_id IN (4, 7, 8, 9))
                   OR i.recheio2_id IS NOT NULL OR i.docinho_id = 8)
                GROUP BY 1, 2, 3""")
    for r in rows:
        print(f"     {r['n']}× {r['tipo']} / {r['recheio']} / docinho {r['docinho']}")


# ── 3. Integridade do catálogo ──────────────────────────────────────────────

def catalogo() -> None:
    print("\n3. Integridade do catálogo")
    orfaos = q("""SELECT c.id FROM consumo c WHERE
                    (c.alvo = 'recheio'   AND c.alvo_id NOT IN (SELECT id FROM recheios)) OR
                    (c.alvo = 'docinho'   AND c.alvo_id NOT IN (SELECT id FROM docinhos)) OR
                    (c.alvo = 'chocolate' AND c.alvo_id NOT IN (SELECT id FROM chocolates)) OR
                    (c.alvo = 'casca'     AND c.alvo_id NOT IN (SELECT id FROM cascas))""")
    checar(not orfaos, "toda linha de consumo aponta para um item de catálogo existente")

    sem_regra = q("""SELECT r.nome, t.tipo FROM recheios r
                     CROSS JOIN (SELECT 'Colher' AS tipo UNION ALL SELECT 'Trufado') t
                     WHERE NOT EXISTS (SELECT 1 FROM consumo c WHERE c.alvo = 'recheio' AND c.alvo_id = r.id
                                       AND c.receita_id IS NOT NULL AND (c.tipo_ovo IS NULL OR c.tipo_ovo = t.tipo))""")
    checar(not sem_regra, "todo recheio tem receita para Colher e Trufado"
           + (f" (faltam: {sem_regra})" if sem_regra else ""))

    sem_doc = q("""SELECT nome FROM docinhos d
                   WHERE NOT EXISTS (SELECT 1 FROM consumo c WHERE c.alvo = 'docinho' AND c.alvo_id = d.id)""")
    checar(not sem_doc, "todo docinho tem consumo definido" + (f" (faltam: {sem_doc})" if sem_doc else ""))

    sobreposto = q("""SELECT a.id FROM consumo a JOIN consumo b
                      ON a.alvo = b.alvo AND a.alvo_id = b.alvo_id AND a.id < b.id
                     AND COALESCE(a.receita_id, -a.ingrediente_id) = COALESCE(b.receita_id, -b.ingrediente_id)
                     AND (a.tipo_ovo IS NULL OR b.tipo_ovo IS NULL OR a.tipo_ovo = b.tipo_ovo)""")
    checar(not sobreposto, "nenhum consumo contado em dobro (regra geral + específica)")

    sem_recheio = q("""SELECT COUNT(*) AS n FROM itens i JOIN pedidos p ON p.id = i.pedido_id
                       WHERE i.recheio_id IS NULL AND json_extract(i.dados_originais, '$.Recheio') IS NOT NULL""")[0]["n"]
    checar(sem_recheio == 0, "nenhum item com recheio na planilha ficou sem recheio no banco")

    pend = q("SELECT COUNT(*) AS n FROM consumo WHERE confirmado = 0")[0]["n"]
    print(f"  ℹ️  {pend} regras de consumo marcadas como 'assumido' aguardam confirmação")


def main() -> None:
    print(f"Validando banco D1 ({ALVO[2:]})")
    totais()
    if os.path.isdir(BACKUP):
        paridade_2026()
    catalogo()
    print("\n" + ("TUDO OK" if not falhas else f"{len(falhas)} FALHA(S)"))
    sys.exit(1 if falhas else 0)


if __name__ == "__main__":
    main()
