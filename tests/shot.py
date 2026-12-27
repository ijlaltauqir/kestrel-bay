"""Runs a script of steps against the built game in headless Chrome and saves screenshots."""
import sys, json, time, functools, threading, http.server
from playwright.sync_api import sync_playwright
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
def serve(d='dist'):
    s = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=d)); threading.Thread(target=s.serve_forever, daemon=True).start(); return s.server_port
def run(fn, w=1120, h=630, query='?manual'):
    port = serve()
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        pg = b.new_page(viewport={'width': w, 'height': h}); logs = []
        pg.on('console', lambda m: logs.append(m.type + ': ' + m.text) if m.type in ('error', 'warning') else None)
        pg.on('pageerror', lambda e: logs.append('PAGEERROR ' + str(e)))
        t = time.time(); pg.goto(f'http://127.0.0.1:{port}/index.html{query}')
        pg.wait_for_function('window.kb', timeout=120000); print('load', round(time.time() - t, 1), 's')
        fn(pg)
        for l in dict.fromkeys(logs):
            if 'GPU stall' not in l and 'GL Driver Message' not in l: print(l[:600])
        b.close()
