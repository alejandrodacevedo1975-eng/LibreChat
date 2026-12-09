import unittest
from datetime import datetime, timedelta, timezone

from bridges import fixture_bridge
from content_factory import analyze_with_urls
from content_pattern_analyzer import ContentPatternAnalyzer
from opportunity_scorer import OpportunityScorer
from viral_analyzer import ViralAnalyzer


class RecoveryTests(unittest.TestCase):
    def test_original_bridge_shapes_with_fixture_transports(self):
        event = '{"llm_message":{"role":"assistant","content":[{"type":"text","text":"resultado"}]}}'
        self.assertEqual(fixture_bridge("openhands", "log\n" + event), "resultado")
        self.assertEqual(fixture_bridge("openmanus", " borrador\n"), "borrador")
        self.assertTrue(fixture_bridge("agent_reach", "página simulada")["success"])
        with self.assertRaises(ValueError):
            fixture_bridge("unknown", "x")

    def test_opportunity_scoring_keeps_rank_and_priority(self):
        result = OpportunityScorer().score([
            {"opportunity": "A", "confidence": "90", "evidence": "fixture"},
            {"opportunity": "B", "confidence": "invalid"},
        ])
        self.assertEqual(result["total"], 2)
        self.assertEqual(result["top_opportunity"]["potential_score"], 91)
        self.assertEqual(result["top_opportunity"]["priority"], "ALTA")
        self.assertEqual([item["rank"] for item in result["opportunities"]], [1, 2])
        self.assertIsNone(OpportunityScorer().score([])["top_opportunity"])

    def test_patterns_find_repeated_title_structure(self):
        result = ContentPatternAnalyzer().analyze([
            {"title": "Top 5 ideas de prueba"},
            {"title": "Los 7 mejores ejemplos"},
        ])
        self.assertEqual(result["total_videos"], 2)
        self.assertEqual(result["patterns"]["title_structures"][0], {
            "structure": "LISTA_NUMERADA", "frequency": 2,
        })
        self.assertEqual(result["opportunities"][0]["type"], "structure")

    def test_viral_url_survives_reranking_with_duplicate_titles(self):
        videos = [
            {"title": "Mismo título", "channel": "A", "url": "https://example.invalid/a", "views": 2},
            {"title": "Mismo título", "channel": "B", "url": "https://example.invalid/b", "views": 90},
        ]
        rows = analyze_with_urls(videos)["analysis"]
        self.assertEqual([(row["channel"], row["url"]) for row in rows], [
            ("B", "https://example.invalid/b"), ("A", "https://example.invalid/a"),
        ])

    def test_viral_analysis_filters_old_videos_and_scores_fresh_ones(self):
        now = datetime.now(timezone.utc)
        new = (now - timedelta(days=1)).strftime("%Y%m%d")
        old = (now - timedelta(days=400)).strftime("%Y%m%d")
        result = ViralAnalyzer().analyze([
            {"title": "Tutorial", "views": 1000, "duration": 60, "upload_date": new},
            {"title": "Viejo", "views": 5000, "duration": 60, "upload_date": old},
        ])
        self.assertEqual(result["discarded_old_videos"], 1)
        self.assertEqual(result["analysis"][0]["viral_score"], 100)


if __name__ == "__main__":
    unittest.main()
