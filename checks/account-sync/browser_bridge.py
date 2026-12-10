"""Line-delimited JSON RPC to a disposable, loopback-only Playwright browser."""
import argparse
import asyncio
import importlib.metadata
import json
import sys
import traceback
from urllib.parse import urlsplit

from playwright.async_api import async_playwright


def emit(message):
    print(json.dumps(message), flush=True)


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--profile", required=True)
    parser.add_argument("--origin", required=True)
    parser.add_argument("--allowed-ports", required=True)
    args = parser.parse_args()
    ports = {int(port) for port in args.allowed_ports.split(",")}
    blocked = []
    pages = []

    def permitted(url):
        parsed = urlsplit(url)
        return parsed.scheme in ("http", "https", "ws", "wss") and parsed.hostname in ("127.0.0.1", "localhost") and parsed.port in ports

    async with async_playwright() as pw:
        context = await pw.chromium.launch_persistent_context(
            args.profile, channel="chrome", headless=True, service_workers="block",
            args=["--disable-background-networking", "--disable-component-update", "--disable-sync",
                  "--proxy-server=http://127.0.0.1:1", "--proxy-bypass-list=127.0.0.1;localhost"],
        )
        context.set_default_timeout(20_000)

        async def route_request(route):
            if permitted(route.request.url):
                await route.continue_()
            else:
                blocked.append(route.request.url)
                await route.abort("blockedbyclient")

        async def route_socket(route):
            if permitted(route.url):
                route.connect_to_server()
            else:
                blocked.append(route.url)
                await route.close()

        await context.route("**/*", route_request)
        await context.route_web_socket("**/*", route_socket)
        emit({"ready": True, "python": sys.version.split()[0],
              "playwright": importlib.metadata.version("playwright"), "browser": context.browser.version})
        tasks = set()

        async def dispatch(request):
            try:
                method = request["method"]
                if method == "tab":
                    page = await context.new_page()
                    pages.append(page)
                    await page.goto(args.origin + "/__sync-preflight")
                    result = len(pages) - 1
                elif method == "evaluate":
                    result = await pages[request["page"]].evaluate(request["expression"])
                elif method == "blocked":
                    result = blocked.copy()
                else:
                    raise ValueError("Unknown method: " + method)
                emit({"id": request["id"], "result": result})
            except Exception:
                emit({"id": request["id"], "error": traceback.format_exc()})

        try:
            while True:
                line = await asyncio.to_thread(sys.stdin.readline)
                if not line:
                    break
                request = json.loads(line)
                if request["method"] == "close":
                    for task in tasks:
                        task.cancel()
                    await asyncio.gather(*tasks, return_exceptions=True)
                    await context.close()
                    emit({"id": request["id"], "result": True})
                    break
                task = asyncio.create_task(dispatch(request))
                tasks.add(task)
                task.add_done_callback(tasks.discard)
        finally:
            await context.close()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except Exception:
        emit({"fatal": traceback.format_exc()})
        sys.exit(1)
