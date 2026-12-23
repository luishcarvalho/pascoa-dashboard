"""Testes de scripts/predicao.py e db/predicao_entrada.sql. Dados fictícios e data/historico (público)."""

import json
import re
import sqlite3
import sys
import unittest
from collections import defaultdict
from contextlib import closing
from pathlib import Path

import numpy as np

RAIZ = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(RAIZ / "scripts"), str(RAIZ / "db")]

import importar  # noqa: E402
import predicao  # noqa: E402

ENTRADA_SQL = (RAIZ / "db" / "predicao_entrada.sql").read_text(encoding="utf-8")


def criar_banco(sql="", seed=False):
    banco = sqlite3.connect(":memory:")
    for arquivo in sorted((RAIZ / "db" / "migrations").glob("*.sql")):
        banco.executescript(arquivo.read_text(encoding="utf-8"))
    if seed:
        banco.executescript((RAIZ / "db" / "seed_dev.sql").read_text(encoding="utf-8"))
    banco.executescript(sql)
    return banco


def extrair(banco):
    with closing(banco):
        return json.loads(banco.execute(ENTRADA_SQL).fetchone()[0])


def inserir(ano, *ovos):
    """SQL de um pedido com os ovos (tipo, chocolate, recheio, recheio2, docinho)."""
    valores = ", ".join(
        f"({ano}, '{ovo[0]}', {', '.join('NULL' if v is None else str(v) for v in ovo[1:])})" for ovo in ovos)
    return (f"INSERT INTO pedidos (id, temporada) VALUES ({ano}, {ano});"
            f"INSERT INTO itens (pedido_id, tipo_ovo, chocolate_id, recheio_id, recheio2_id, docinho_id) VALUES {valores};")


def item(linhas, nome):
    return next(l for l in linhas if l["nome"] == nome)


HISTORICO = inserir(2026, *[("Colher", 1, 1, None, 2)] * 25, *[("Colher", 2, 3, None, 1)] * 15,
                    *[("Trufado", 1, 5, None, None)] * 10)
VENDIDOS = inserir(2027, *[("Colher", 1, 1, 5, 5)] * 10)


class EntradaTest(unittest.TestCase):
    def test_sem_dado_pessoal(self):
        dados = extrair(criar_banco(seed=True))
        campos = {c for v in dados.values() if isinstance(v, list) for linha in v for c in linha}
        self.assertEqual(campos, {"temporada", "tipo_ovo", "quantidade", "alvo", "id1", "id2", "id", "ativo",
                                  "alvo_id", "item", "nome", "unidade", "categoria"})
        texto = json.dumps(dados, ensure_ascii=False)
        for pessoal in ("Exemplo", "José", "Amostra", "HTML", "3790000", "Rua", "Avenida", "Cidade", "Retira", "obs", "2027-"):
            self.assertNotIn(pessoal, texto)

    def test_pedido_excluido_nao_conta(self):
        banco = criar_banco(VENDIDOS + "UPDATE pedidos SET excluido_em = '2027-01-01';")
        self.assertEqual(extrair(banco)["ovos"], [])

    def test_meio_a_meio_na_ordem_inversa_e_o_mesmo(self):
        banco = criar_banco(inserir(2027, ("Colher", 1, 1, 5, 5), ("Colher", 1, 5, 1, 5)))
        pares = [e for e in extrair(banco)["escolhas"] if e["alvo"] == "recheio"]
        self.assertEqual([(e["id1"], e["id2"], e["quantidade"]) for e in pares], [(1, 5, 2)])

    def test_consumo_por_opcao_segue_o_banco(self):
        # Regra nova em qualquer alvo, inclusive casca, vale sem mexer no Python.
        banco = criar_banco(seed=True)
        banco.execute("INSERT INTO consumo (alvo, alvo_id, tipo_ovo, ingrediente_id, quantidade) VALUES ('casca', 2, NULL, 11, 5)")
        modelo = predicao.preparar(extrair(banco))
        coluna = modelo["itens"].index(("ingrediente", 11))
        self.assertAlmostEqual(modelo["usado"][2027][coluna], 2 + 5)  # docinho Ferrero + casca Oreo

    def test_para_se_a_conta_divergir_das_views(self):
        dados = extrair(criar_banco(seed=True))
        dados["consumo"][0]["quantidade"] *= 2
        with self.assertRaisesRegex(ValueError, "views"):
            predicao.preparar(dados)


class CalculoTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dados = extrair(criar_banco(HISTORICO + VENDIDOS))
        cls.resultado = predicao.calcular(cls.dados)

    def test_consumo_exato_ate_o_vendido(self):
        # À mão, 10 ovos Colher, Blend, Brigadeiro + Maracujá, docinho Ninho e Brigadeiros:
        # recheio 1/6 de receita de cada; docinho 3/20 e 4/20 de receita.
        r = self.resultado
        self.assertEqual(r["vendidos"], 10)
        esperado = {
            "Leite Condensado": 10 * (1 / 6 + 1 / 6 + 0.15 + 0.2), "Creme de Leite": 10 * 4 / 6,
            "Chocolate em Pó": 10 * (0.5 + 0.3), "Leite em Pó": 10 * 0.4, "Suco Concentrado de Maracujá": 100,
            "Margarina": 3.5, "Chocolate Blend": 1750, "Nutella": 0,
        }
        for nome, valor in esperado.items():
            linha = item(r["ingredientes"], nome)
            for lista in ("p50", "p75", "p90", "p95"):
                for meta in (0, 1):  # metas 0 e 10: menor que o vendido vale o vendido
                    self.assertAlmostEqual(linha[lista][meta], valor, places=3, msg=nome)
            self.assertAlmostEqual(linha["vendido"], valor, places=3)
        self.assertAlmostEqual(item(r["receitas"], "Docinho de Ninho")["p95"][1], 2.0)

    def test_percentis_e_metas_crescentes(self):
        for linha in self.resultado["ingredientes"] + self.resultado["receitas"]:
            tabela = np.array([linha[f"p{p}"] for p in predicao.PERCENTIS])
            self.assertEqual(tabela.shape, (4, 31))
            self.assertTrue((np.diff(tabela, axis=0) >= 0).all(), linha["nome"])
            self.assertTrue((np.diff(tabela, axis=1) >= 0).all(), linha["nome"])

    def test_reproduzivel_e_cabe_no_d1(self):
        sql = predicao.comando_sql(2027, self.resultado)
        self.assertEqual(sql, predicao.comando_sql(2027, predicao.calcular(self.dados)))
        with closing(criar_banco(sql)) as banco:
            temporada, payload = banco.execute("SELECT temporada, payload FROM predicoes").fetchone()
        self.assertEqual((temporada, json.loads(payload)), (2027, self.resultado))

    def test_aspas_no_nome_nao_quebram_o_sql(self):
        r = {"nome": "D'água'); DROP TABLE predicoes; --"}
        with closing(criar_banco(predicao.comando_sql(2027, r))) as banco:
            self.assertEqual(json.loads(banco.execute("SELECT payload FROM predicoes").fetchone()[0]), r)

    def test_sem_vendas_e_sem_nenhum_ovo(self):
        r = predicao.calcular(extrair(criar_banco(HISTORICO)))
        self.assertEqual(r["vendidos"], 0)
        self.assertEqual(item(r["ingredientes"], "Leite Condensado")["p95"][0], 0)
        with self.assertRaisesRegex(ValueError, "nenhum ovo"):
            predicao.calcular(extrair(criar_banco()))


class SorteioTest(unittest.TestCase):
    SIMULACOES = 20_000

    def setUp(self):
        # Preto (3) e docinho Morangos (9) estão inativos no catálogo.
        self.modelo = predicao.preparar(extrair(criar_banco(HISTORICO + inserir(
            2025, *[("Colher", 3, 1, 3, 9)] * 30, *[("Colher", 1, 1, None, None)] * 10))))
        self.rng = np.random.default_rng(1)

    def proporcoes(self, so_ativas=True):
        return predicao.sortear_proporcoes(self.rng, self.modelo, [2025, 2026], 2027, 0.5, so_ativas, self.SIMULACOES)

    def test_alfa_pesa_cada_ano(self):
        alfa = predicao.alfa({2025: np.array([8.0, 0]), 2026: np.array([2.0, 6])}, 2027, 0.5, 2)
        # 1/2 + 0,25 × 2025 + 0,5 × 2026
        np.testing.assert_allclose(alfa, [0.5 + 2 + 1, 0.5 + 0 + 3])

    def test_contagens_somam_n(self):
        contagens = predicao.sortear_contagens(self.rng, self.modelo, self.proporcoes(), 87)
        for alvo in ("recheio", "chocolate", "casca", "docinho"):
            total = sum(c.sum(axis=1) for (_, a), c in contagens.items() if a == alvo)
            self.assertTrue((total == 87).all(), alvo)

    def test_inativa_conta_no_historico_mas_nao_e_prevista(self):
        _, livres = self.proporcoes(so_ativas=False)
        _, ativas = self.proporcoes()
        for alvo, inativa in (("chocolate", 3), ("docinho", 9)):
            i = self.modelo["grupos"]["Colher", alvo]["opcoes"].index((inativa, None))
            self.assertGreater(livres["Colher", alvo][:, i].mean(), 0.1)
            self.assertEqual(ativas["Colher", alvo][:, i].max(), 0)
        # A parte do docinho inativo vai para os outros docinhos, não para "sem docinho".
        sem = self.modelo["grupos"]["Colher", "docinho"]["opcoes"].index((None, None))
        self.assertAlmostEqual(ativas["Colher", "docinho"][:, sem].mean(), livres["Colher", "docinho"][:, sem].mean(), delta=0.005)

    def test_varia_mais_que_o_valor_esperado(self):
        # O modelo antigo fazia proporção × N; sortear as contagens soma a variação dos próprios pedidos.
        n = 100
        p_tipos, p_opcoes = proporcoes = self.proporcoes()
        esperado = sum(n * p_tipos[:, [self.modelo["tipos"].index(tipo)]] * p @ self.modelo["grupos"][tipo, alvo]["consumo"]
                       for (tipo, alvo), p in p_opcoes.items())
        simulado, = predicao.simular(self.rng, self.modelo, proporcoes, [n])
        for ingrediente in (1, 8, 15):  # Leite Condensado, Nutella, Blend
            i = self.modelo["itens"].index(("ingrediente", ingrediente))
            self.assertGreater(simulado[:, i].var(), 1.05 * esperado[:, i].var())
            self.assertAlmostEqual(simulado[:, i].mean() / esperado[:, i].mean(), 1, delta=0.01)


class BacktestTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        sql = []
        for ano in (2024, 2025):
            importar.importar_anonimo(ano, importar.ler_csv(str(RAIZ / f"data/historico/pascoa_{ano}.csv")), sql, defaultdict(int))
        cls.resultado = predicao.calcular(extrair(criar_banco("\n".join(sql))))

    def test_historico_publico(self):
        r = self.resultado
        self.assertEqual(r["historico"], [{"temporada": 2024, "ovos": 81}, {"temporada": 2025, "ovos": 127}])
        self.assertEqual([(t["temporada"], t["peso_ano"]) for t in r["backtest"]], [(2025, p) for p in predicao.PESOS_ANO])
        melhor = min(r["backtest"], key=lambda t: t["erro"])
        self.assertEqual(r["peso_ano"], melhor["peso_ano"])
        for t in r["backtest"]:
            self.assertEqual(list(t["cobertura"].values()), sorted(t["cobertura"].values()))

    def test_ano_testado_nao_entra_no_treino(self):
        # Mudar os ovos do ano testado, sem mudar o total, não muda o que foi previsto para ele.
        previstos = []
        original = predicao.sortear_proporcoes
        def espiar(rng, modelo, anos, *resto):
            previstos.append(anos)
            return original(rng, modelo, anos, *resto)
        predicao.sortear_proporcoes = espiar
        try:
            predicao.testar_ano(predicao.preparar(extrair(criar_banco(HISTORICO + inserir(
                2025, *[("Colher", 1, 1, None, 2)] * 40)))), 2026, 0.5, 100)
        finally:
            predicao.sortear_proporcoes = original
        self.assertEqual(previstos, [[2025]])

    def test_poucos_ovos_nao_geram_backtest(self):
        r = predicao.calcular(extrair(criar_banco(seed=True)))
        self.assertEqual((r["backtest"], r["peso_ano"]), ([], predicao.PESO_PADRAO))


class CodigoTest(unittest.TestCase):
    def test_nenhuma_receita_no_python(self):
        codigo = (RAIZ / "scripts" / "predicao.py").read_text(encoding="utf-8")
        with closing(criar_banco()) as banco:
            nomes = [n for t in ("recheios", "docinhos", "ingredientes") for n, in banco.execute(f"SELECT nome FROM {t}")]
        self.assertEqual([n for n in nomes if re.search(rf"\b{re.escape(n)}\b", codigo)], [])


if __name__ == "__main__":
    unittest.main()
