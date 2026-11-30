"""Verify the real local paragraph translator and cold cache at phone width."""
from argparse import ArgumentParser
from pathlib import Path
import runpy
from playwright.sync_api import expect, sync_playwright

serve = runpy.run_path(str(Path(__file__).with_name("sync-browser.py")))["serving"]


def run(dist, executable):
    with serve(dist) as origin, sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=executable, headless=True,
            args=["--no-sandbox", "--disable-dev-shm-usage"])
        context = browser.new_context(viewport={"width": 390, "height": 844},
            has_touch=True, is_mobile=True, service_workers="block")
        calls, errors = [], []
        def fence(route):
            url = route.request.url
            if not url.startswith((origin+"/", "blob:", "data:")):
                return route.abort()
            if "/vendor/bergamot/" in url:
                calls.append(url)
            route.continue_()
        context.route("**/*", fence)
        context.add_init_script("""if(!localStorage.getItem('folio-v2')){
          localStorage.setItem('folio-v2',JSON.stringify({prefs:{
          readingLanguage:'en',dictionaryTarget:'ru',languageSetup:'done'}}));
        }""")
        page = context.new_page()
        page.set_default_timeout(60000)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(origin + "/app.html#library")
        page.locator("#folio-boot").wait_for(state="detached")
        page.locator("#import-open").click()
        page.locator("#original-file").set_input_files({
            "name": "Automatic translation fixture.txt", "mimeType": "text/plain",
            "buffer": b"The river enters the sea.\n\nThe small ship crosses the river."})
        page.locator("#preview-import").click()
        page.locator("#save-import").click()
        expect(page.locator("#reader")).to_be_visible()
        expect(page.locator("#reader #translation-full, #reader #local-translation-open, #reader .reading-footer, #reader .progress-rail")).to_have_count(0)
        expect(page.locator("#translation-dialog")).to_be_hidden()
        ribbon = page.locator("#translation-track .machine-line")
        expect(ribbon).to_contain_text("река", ignore_case=True)
        assert any("model-enru/" in url for url in calls), calls
        page.wait_for_function("""async () => {
          const db = await new Promise((resolve,reject)=>{
            const req=indexedDB.open('folio-library');
            req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
          });
          try { return await new Promise((resolve,reject)=>{
            const req=db.transaction('books').objectStore('books').getAllKeys();
            req.onsuccess=()=>resolve(req.result.some(k=>Array.isArray(k)&&k[0]==='paragraph-translation-v1'));
            req.onerror=()=>reject(req.error);
          }); } finally {db.close();}
        }""")
        cached = ribbon.inner_text()
        calls.clear()
        page.reload(wait_until="domcontentloaded")
        page.locator("#folio-boot").wait_for(state="detached")
        expect(ribbon).to_have_text(cached)
        expect(page.locator("#translation-dialog")).to_be_hidden()
        assert calls == [], calls
        assert not errors, errors
        print("Passed: real English→Russian model, no manual buttons or dialog, persisted cache hit with zero model/engine requests after reload.")
        browser.close()


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("dist", type=Path)
    parser.add_argument("--chromium")
    args = parser.parse_args()
    run(args.dist.resolve(), args.chromium)
