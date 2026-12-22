"""Testes do modelo de predição. Rodar: python -m unittest tests/test_prediction.py

Usa só dados fictícios; não chama main(), que baixa a planilha.
"""

import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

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


if __name__ == "__main__":
    unittest.main()
