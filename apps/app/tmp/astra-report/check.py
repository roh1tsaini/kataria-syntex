from playwright.sync_api import sync_playwright
from pathlib import Path
import fitz
from decimal import Decimal
base = Path("apps/app/tmp/astra-report")
with sync_playwright() as pl:
 exe = next(Path.home().glob("AppData/Local/ms-playwright/chromium-1254/chrome-win64/chrome.exe"), None)
 if not exe: exe = Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe")
 browser = pl.chromium.launch(executable_path=str(exe),args=["--allow-file-access-from-files"])
 p = browser.new_page(viewport={"width":1200,"height":850})
 errors=[]
 p.on("pageerror",lambda e: errors.append(str(e)))
 p.goto(Path("design-compare/astra-report-compare.html").resolve().as_uri())
 p.evaluate("document.fonts.ready")
 for id in ["AR1","AR2"]:
  p.locator("#gallery [data-action=inspect][data-id="+id+"]").click()
  for orient in ["portrait","landscape"]:
   for sample in ["long","normal"]:
    p.select_option("#orientation",orient)
    p.select_option("#sample",sample)
    p.emulate_media(media="print")
    sheets = p.locator("#print-root article")
    n=sheets.count()
    expected = 35 if sample=="long" else 11
    assert sum(sheets.nth(i).locator("tbody tr").count() for i in range(n)) == expected
    for i in range(n):
     issue=sheets.nth(i).evaluate('''el=>{const rect=e=>e.getBoundingClientRect();const r=rect(el),f=rect(el.querySelector(".folio")),b=rect(el.querySelector(".folio").previousElementSibling);return {footGap:f.top-b.bottom,bottom:r.bottom-f.bottom,over:[...el.querySelectorAll("*")].filter(e=>rect(e).right>r.right+1).map(e=>e.tagName),rowOverlap:[...el.querySelectorAll("td,th")].filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.innerText)}}''')
     assert issue["footGap"]>=0 and issue["bottom"]>2 and not issue["over"] and not issue["rowOverlap"],(id,orient,sample,issue)
    data = p.pdf(prefer_css_page_size=True, print_background=False)
    pdf=fitz.open(stream=data,filetype="pdf")
    assert len(pdf)==n, (len(pdf),n)
    total = sum(Decimal(x) for x in p.locator("#print-root tbody tr td.net").all_text_contents())
    for i,page in enumerate(pdf):
     txt = page.get_text()
     assert str(total) in txt and str(1596 + (i*(13 if orient=="portrait" else 9) if sample=="long" else 0)) in txt and ("Page "+str(i+1)) in txt,(i,txt)
     assert abs(page.rect.width-(595.276 if orient=="portrait" else 841.89))<1
    if sample=="normal" and orient=="landscape":
     page=pdf[0]
     page.get_pixmap(matrix=fitz.Matrix(.78,.78)).save(base/(id+".png"))
    print(id, orient, sample, n, total)
    p.emulate_media(media="screen")
  p.keyboard.press("Escape")
 p.locator("[data-action=pick][data-id=AR2]").click()
 p.reload()
 assert p.locator("[data-action=pick][data-id=AR2]").get_attribute("aria-pressed")=="true"
 p.set_viewport_size({"width":360,"height":800})
 p.locator("[data-action=theme]").click()
 assert p.evaluate("document.documentElement.scrollWidth <= innerWidth")
 assert not errors, errors
 browser.close()
