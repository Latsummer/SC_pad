import json
import unittest

from extract_scminer_data import extract_mineral_payload, mining_methods, parse_location_page


def parse_call(payload):
    return f"module.exports=JSON.parse({json_string(payload)})"


def json_string(payload):
    return repr(json.dumps(payload, separators=(",", ":")))


class ScminerExtractTests(unittest.TestCase):
    def test_selects_versioned_mineral_payload(self):
        stale = {
            "lastSyncedAt": "2026-10-10T21:14:34.720Z",
            "source": "api.star-citizen.wiki",
            "minerals": [{"name": "Hadanite", "bestSellPricePerScu": 600000}],
        }
        actual = {
            "version": "5.0.0-live.13468618",
            "updatedAt": "2026-12-19T09:31:45.283Z",
            "minerals": [
                {
                    "name": "Beryl",
                    "category": "ship",
                    "props": {"value": "20,000"},
                    "locations": {"stanton": [{"name": "Aberdeen", "abundance": 2}]},
                }
            ],
        }
        chunk = f"{parse_call(stale)};{parse_call(actual)};"
        self.assertEqual(extract_mineral_payload(chunk), actual)

    def test_parses_rendered_cards_and_unconfirmed_abundance(self):
        html = """
        <div>Showing <span>2</span> celestial bodies</div>
        <div>Aaron Halo</div><div>Orbit: <span>Stanton Star</span></div>
        <span>stanton</span><span>Belt</span><span>0.00G</span><span>Vacuum Belt</span>
        <span>Ship Laser Ores (</span><span>2</span><span>)</span><span>Prospector / MOLE</span>
        <a href="/data/mineral-directory/beryl"><span>Beryl</span><span>18%</span></a>
        <a href="/data/mineral-directory/quantainium"><span>Quantainium</span><span>2%</span></a>
        <div>Optimal Refinery: MIC-L5 + 13% (Titanium)</div><div>Scan Log</div>
        <div>Nyx I</div><div>Orbit: <span>Nyx Star</span></div>
        <span>nyx</span><span>Planet</span><span>TBC</span>
        <span>Ship Laser Ores (</span><span>1</span><span>)</span><span>Prospector / MOLE</span>
        <span>Copper</span><span>by ground</span><div>Scan Log</div>
        """
        locations, displayed = parse_location_page(html)
        self.assertEqual(
            locations[0],
            {
                "id": "aaron-halo",
                "name": "Aaron Halo",
                "orbit": "Stanton Star",
                "system": "Stanton",
                "body_type": "Belt",
                "gravity": "0.00G",
                "environment": ["Vacuum Belt"],
            },
        )
        self.assertEqual(locations[1]["environment"], [])
        self.assertEqual(locations[1]["gravity"], "TBC")
        self.assertEqual(
            displayed,
            {
                ("Aaron Halo", "Beryl", "ship"): 18.0,
                ("Aaron Halo", "Quantainium", "ship"): 2.0,
            },
        )

    def test_rejects_incomplete_location_page(self):
        with self.assertRaisesRegex(ValueError, "declared 2 cards, found 0"):
            parse_location_page("<div>Showing <span>2</span> celestial bodies</div>")

    def test_gem_mining_methods_match_current_site_groups(self):
        self.assertEqual(mining_methods("Carinite", "fps"), ["roc", "fps"])
        self.assertEqual(mining_methods("Hadanite", "fps"), ["roc", "fps"])
        self.assertEqual(mining_methods("Beradom", "vehicle"), ["roc"])
        self.assertEqual(mining_methods("Jaclium", "fps"), ["fps"])
        self.assertEqual(mining_methods("Janalite", "fps"), ["fps"])
        self.assertEqual(mining_methods("Quantainium", "ship"), ["ship"])


if __name__ == "__main__":
    unittest.main()
