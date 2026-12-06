#!/usr/bin/env python3
"""NEXUS-GRID WORKSPACE — setup without a browser: the essentials only (organisation, web address, administrator).
Connect your apps afterwards in the browser (nexus-setup) — everything set here is kept.

Property of NEXUS-GRIDS · Author: Ritesh Vyas
"""
import getpass
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import setup_apply  # noqa: E402


def ask(q, default="", check=None, secret=False):
    while True:
        p = f"  {q}" + (f" [{default}]" if default and not secret else "") + ": "
        v = (getpass.getpass(p) if secret else input(p)).strip() or default
        err = check(v) if check else None
        if not err:
            return v
        print(f"    ✗ {err}")


def main():
    if os.geteuid() != 0:
        sys.exit("Run as root:  sudo nexus-setup text")
    print("\n  NEXUS-GRID WORKSPACE — text setup\n  Property of NEXUS-GRIDS · Author: Ritesh Vyas\n")
    org = ask("Organisation name", check=lambda v: None if v else "required")
    short = ask("Short name", org.split(" ")[0])
    host = ask("Web address of the workspace (empty = this server's address)", "",
               check=lambda v: None if not v or re.match(r"^[A-Za-z0-9.-]+$", v) else "letters, digits, dots and dashes only")
    installed = os.path.exists(os.path.join(setup_apply.ETC, "installed"))
    admin = {}
    if not installed or ask("Create another administrator? (y/N)", "n").lower().startswith("y"):
        user = ask("Administrator user name", "itadmin", check=lambda v: None if setup_apply.NAME_RE.match(v.lower()) else "letters, digits, . - _")
        name = ask("Full name", user)
        email = ask("E-mail", "")
        while True:
            pw = ask("Password (10+ characters)", secret=True, check=lambda v: None if len(v) >= 10 else "at least 10 characters")
            if ask("Repeat the password", secret=True) == pw:
                break
            print("    ✗ the two passwords are different")
        admin = {"username": user.lower(), "name": name, "email": email, "password": pw}
    cfg = {"org": {"name": org, "short": short, "timezone": "UTC", "country": ""}, "hostname": host, "admin": admin,
           "modules": {"signin": {"enabled": True, "provider": "local", "values": {}},
                       "workplace": {"enabled": True, "provider": "builtin", "values": {}},
                       "operations": {"enabled": True, "provider": "builtin", "values": {}}}}
    print()
    try:
        urls = setup_apply.apply(cfg, lambda line: print("  " + line))
    except setup_apply.ApplyError as e:
        sys.exit(f"\n  ✗ {e}\n")
    print("\n  Open: " + "  or  ".join(urls[:3]))
    print("  Connect your apps any time with:  nexus-setup\n")


if __name__ == "__main__":
    main()
