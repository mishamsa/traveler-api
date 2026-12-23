"""Знімки панелі Grafana і сторінки сповіщень Prometheus."""
import sys
from playwright.sync_api import sync_playwright

with sync_playwright() as p:
    page = p.chromium.launch(channel="chrome").new_page(viewport={"width": 1600, "height": 960}, locale="uk-UA")
    if sys.argv[1] == "dashboard":
        page.goto("http://localhost:3000/login")
        page.fill("input[name=user]", "admin")
        page.fill("input[name=password]", "grafana")
        page.click("button[type=submit]")
        page.wait_for_timeout(3000)
        page.goto("http://localhost:3000/d/traveler?kiosk&from=now-9m&to=now&theme=light")
        page.wait_for_timeout(8000)
        page.screenshot(path="out/dashboard.png")
        page.goto("http://localhost:9090/targets")
        page.wait_for_timeout(2500)
        page.screenshot(path="out/targets.png")
    else:
        page.goto("http://localhost:9090/alerts")
        page.wait_for_timeout(2500)
        page.screenshot(path="out/alerts.png")
