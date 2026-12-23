"""Divisions come from settings.json. These rules decide who sees whose data, so they are checked without a database or a directory."""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TWO = [{"key": "north", "label": "North", "ous": ["North"], "erp": {"address": "192.0.2.5", "name": "ERP North"}, "owner_groups": ["NX-Owners-North"]},
       {"key": "south", "label": "South", "ous": ["South"], "company_prefix": "southern"}]

try:
    import fastapi  # noqa: F401
    import psycopg  # noqa: F401
    import sqlalchemy  # noqa: F401
    HAVE = True
except ImportError:
    HAVE = False


@unittest.skipUnless(HAVE, "needs the web app's Python packages (backend/requirements.txt)")
class Divisions(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dir = tempfile.TemporaryDirectory()
        os.environ.update(NEXUS_ETC=cls.dir.name, NEXUS_COMMON=str(ROOT / "common"), NEXUS_SHARE=str(ROOT), CREDENTIALS_DIRECTORY=cls.dir.name)
        sys.path[:0] = [str(ROOT / "backend"), str(ROOT / "common")]
        cls.use(cls, [])
        from app import assets, authz, divs, inventory, teams, winctl
        cls.m = (assets, authz, divs, inventory, teams, winctl)

    def use(self, divisions):
        p = Path(self.dir.name) / "settings.json"
        p.write_text(json.dumps({"structure": {"divisions": divisions}, "teams": {"HR": {"groups": ["HR all"], "group_templates": ["HR {division}"]}}}), encoding="utf-8")
        from nexus_settings import S
        S._stamp = None

    def person(self, role="general", division="", groups=(), superadmin=False):
        p = self.m[1].Principal(id=0, username="zz-test", name="", first_name="", email="", title="", role=role, division=division, department="",
                                department_name="", groups={g.lower() for g in groups}, superadmin=superadmin)
        p._rules = []
        return p

    def test_no_divisions_nothing_is_split(self):
        self.use([])
        self.assertIsNone(self.m[2].scope(self.person()))
        self.assertIsNone(self.m[3].divisions_of(self.person("siteadmin")))
        self.assertEqual(self.m[4].division_keys(), ("",))

    def test_staff_see_only_their_division(self):
        self.use(TWO)
        divs = self.m[2]
        north = self.person(division="north")
        self.assertEqual(divs.scope(north), {"north"})
        self.assertFalse(divs.sees(north, "south"))
        self.assertFalse(divs.sees(north, "south", names=True))
        self.assertTrue(divs.sees(north, "", names=True))
        self.assertIsNone(divs.scope(self.person("admin")))

    def test_hr_of_a_division_stays_in_it(self):
        self.use(TWO)
        divs = self.m[2]
        self.assertEqual(divs.scope(self.person(division="south", groups=["HR South"])), {"south"})
        self.assertIsNone(divs.scope(self.person(division="south", groups=["HR all"])))

    def test_owner_groups_and_erp(self):
        self.use(TWO)
        teams, winctl = self.m[4], self.m[5]
        self.assertEqual(teams.owner_of({"nx-owners-north"}), {"north"})
        self.assertEqual(teams.owner_of({"nx-owners-other"}), set())
        self.assertEqual(winctl.DIVISION_ERP.get("north")[1], "ERP North")
        self.assertIsNone(winctl.DIVISION_ERP.get("south"))

    def test_asset_company_prefix(self):
        self.use(TWO)
        self.assertEqual(dict(self.m[0].DIV_PREFIX), {"north": "north", "south": "southern"})


if __name__ == "__main__":
    unittest.main()
