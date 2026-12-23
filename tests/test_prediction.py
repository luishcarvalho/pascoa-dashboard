"""Testes do modelo de predição. Rodar: python -m unittest tests/test_prediction.py

Usa só dados fictícios. main() roda sem internet: load_csv é substituída e a
saída vai para uma pasta temporária.
"""

import contextlib
import io
import json
import math
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import build_prediction  # noqa: E402
from build_prediction import (  # noqa: E402
    dirichlet_alpha,
    marginais_beta,
    proporcao_com_docinho,
)

CATEGORIAS = ["A", "B", "C"]
PESOS = {2024: 0.25, 2025: 0.5, 2026: 1.0}
CONTAGENS = {
    2024: {"A": 8, "B": 4},
    2025: {"A": 2, "B": 6},
    2026: {"A": 5, "B": 1},
}


class DirichletAlphaTest(unittest.TestCase):
    def test_soma_ponderada_mais_um(self):
        alpha = dirichlet_alpha(CONTAGENS, PESOS, CATEGORIAS)
        # A: 1 + 2 + 1 + 5; B: 1 + 1 + 3 + 1; C: nunca vendido
        np.testing.assert_allclose(alpha, [9.0, 6.0, 1.0])

    def test_segue_a_ordem_das_categorias(self):
        alpha = dirichlet_alpha(CONTAGENS, PESOS, ["C", "B", "A"])
        np.testing.assert_allclose(alpha, [1.0, 6.0, 9.0])

    def test_sem_historico_vira_uniforme(self):
        np.testing.assert_allclose(dirichlet_alpha({}, PESOS, CATEGORIAS), [1, 1, 1])


class MarginaisBetaTest(unittest.TestCase):
    def setUp(self):
        self.alpha = np.array([9.0, 6.0, 1.0])
        self.params = marginais_beta(CATEGORIAS, self.alpha)

    def test_formato_do_json(self):
        self.assertEqual(list(self.params), CATEGORIAS)
        for p in self.params.values():
            self.assertEqual(list(p), ["alpha", "beta", "mean", "std"])
            self.assertTrue(all(type(v) is float for v in p.values()))

    def test_valores(self):
        self.assertEqual(
            self.params["A"], {"alpha": 9.0, "beta": 7.0, "mean": 0.5625, "std": 0.1203}
        )

    def test_medias_somam_um(self):
        self.assertAlmostEqual(sum(p["mean"] for p in self.params.values()), 1.0, places=3)

    def test_descreve_as_amostras_da_dirichlet(self):
        amostras = np.random.default_rng(42).dirichlet(self.alpha, size=50_000)
        for i, c in enumerate(CATEGORIAS):
            with self.subTest(categoria=c):
                self.assertAlmostEqual(amostras[:, i].mean(), self.params[c]["mean"], delta=0.005)
                self.assertAlmostEqual(amostras[:, i].std(), self.params[c]["std"], delta=0.005)


class ProporcaoComDocinhoTest(unittest.TestCase):
    def test_aplica_peso_por_ano(self):
        stats = {
            2024: {"total": 100, "doc_counts": {"A": 60, "B": 20}},
            2026: {"total": 25, "doc_counts": {"A": 5}},
        }
        # (0.25*80 + 1*5) / (0.25*100 + 1*25) = 0.5; sem peso seria 85/125 = 0.68
        self.assertAlmostEqual(proporcao_com_docinho(stats, PESOS), 0.5)

    def test_total_ponderado_menor_que_um(self):
        stats = {2024: {"total": 2, "doc_counts": {"A": 1}}}
        self.assertAlmostEqual(proporcao_com_docinho(stats, PESOS), 0.5)

    def test_sem_pedidos(self):
        stats = {2026: {"total": 0, "doc_counts": {"A": 0}}}
        self.assertEqual(proporcao_com_docinho(stats, PESOS), 0.0)


class MainTest(unittest.TestCase):
    """Compara o JSON de main() com a média e o desvio exatos da Dirichlet."""

    # Pedidos fictícios por ano: (recheio, docinho) -> quantidade
    PEDIDOS = {
        2024: {("Brigadeiro", "Brigadeiro"): 30, ("Ninho com Nutella", "Não"): 10},
        2025: {("Brigadeiro", "Ninho"): 10, ("Ninho com Nutella", "Brigadeiro"): 20},
        2026: {
            ("Brigadeiro", "Brigadeiro"): 15,
            ("Ninho com Nutella", "Ninho"): 15,
            ("Ninho com Nutella", "Não"): 10,
        },
    }
    N = 300

    @classmethod
    def setUpClass(cls):
        fontes = {
            build_prediction.CSV_2024: cls.planilha(2024),
            build_prediction.CSV_2025: cls.planilha(2025),
            build_prediction.CSV_URL_2026: cls.planilha(2026),
        }
        with (
            tempfile.TemporaryDirectory() as pasta,
            contextlib.chdir(pasta),  # main() grava em dist/data relativo
            mock.patch.object(build_prediction, "load_csv", side_effect=fontes.__getitem__),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            build_prediction.main()
            texto = Path("dist/data/prediction.json").read_text(encoding="utf-8")
        cls.cenario = json.loads(texto)["scenarios"][str(cls.N)]

    @classmethod
    def planilha(cls, ano):
        linhas = [
            {"Recheio": recheio, "Tipo": "Colher", "Docinho": docinho}
            for (recheio, docinho), qtd in cls.PEDIDOS[ano].items()
            for _ in range(qtd)
        ]
        return pd.DataFrame(linhas)

    def soma_ponderada(self, filtro):
        return sum(
            math.exp(1.5 * (ano - 2026)) * qtd
            for ano, pedidos in self.PEDIDOS.items()
            for pedido, qtd in pedidos.items()
            if filtro(*pedido)
        )

    def check_dirichlet(self, stats, alpha, coef):
        """stats deve ter média e desvio de soma(coef_i * p_i), com p ~ Dirichlet(alpha)."""
        total = sum(alpha.values())
        media = sum(coef.get(c, 0) * a for c, a in alpha.items()) / total
        quad  = sum(coef.get(c, 0) ** 2 * a for c, a in alpha.items()) / total
        desvio = math.sqrt((quad - media ** 2) / (total + 1))
        self.assertAlmostEqual(stats["mean"] / media, 1, delta=0.02, msg="média")
        self.assertAlmostEqual(stats["std"] / desvio, 1, delta=0.05, msg="desvio padrão")

    def test_recheios_seguem_a_dirichlet(self):
        alpha = {
            r: 1 + self.soma_ponderada(lambda recheio, _, r=r: recheio == r)
            for r in build_prediction.RECHEIOS
        }
        gramas = self.N * build_prediction.NUTELLA_G_POR_OVO
        self.check_dirichlet(
            self.cenario["Nutella (g)"],
            alpha,
            {"Ferrero Rocher": gramas, "Ninho com Nutella": gramas},
        )

    def test_docinhos_seguem_a_dirichlet(self):
        alpha = {
            t: 1 + self.soma_ponderada(lambda _, docinho, t=t: docinho == t)
            for t in build_prediction.DOCINHO_TIPOS
        }
        p_tem_doc = (
            self.soma_ponderada(lambda _, docinho: docinho != "Não")
            / self.soma_ponderada(lambda *_: True)
        )
        receitas = self.N * p_tem_doc / build_prediction.DOCINHOS_POR_RECEITA
        coef = {t: receitas * tops["Brigadeiro"]
                for t, tops in build_prediction.TOPPINGS_ING.items()}
        self.check_dirichlet(self.cenario["_receitas_docinho"]["Brigadeiro"], alpha, coef)


if __name__ == "__main__":
    unittest.main()
