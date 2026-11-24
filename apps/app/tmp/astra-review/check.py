from pathlib import Path
import json
import fitz
from PIL import Image, ImageOps, ImageDraw
from playwright.sync_api import sync_playwright

root = Path.cwd()
out = root / "apps/app/tmp/astra-review"
picks = []
with sync_playwright() as driver:
    browser = driver.chromium.launch()
    page = browser.new_page(viewport={"width": 1300, "height": 900}, device_scale_factor=1)
    errors = []
    remote_urls = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda request: remote_urls.append(request.url) if request.url.startswith(("http:", "https:")) else None)
    for category, prefix in [("challan","AC"), ("sticker","AS"), ("report","AR")]:
        path = root / ("design-compare/astra-" + category + "-compare.html")
        page.goto(path.as_uri())
        page.evaluate("document.fonts.ready")
        ids = page.locator('[data-action="inspect"]').evaluate_all("(buttons) => buttons.map(b=> b.dataset.id)")
        assert ids == [prefix+"1",prefix+"2"], ids
        nav = page.locator("nav a").evaluate_all("(links) => links.map(a => a.getAttribute('href'))")
        assert all((path.parent/name).is_file() for name in nav), nav
        page.set_viewport_size({"width":390,"height":840})
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), (category, "phone horizontal scroll")
        for _ in range(2):
            page.locator('[data-action="theme"]').click()
        page.set_viewport_size({"width":1300,"height":900})
        if category=="challan":
            page.locator("#sample").select_option("reference")
        if category=="report":
            page.locator("#orientation").select_option("landscape")
        for id in ids:
            card = page.locator("#"+id)
            name = card.locator(".card-heading h2").inner_text().replace(id,"",1).strip(" \n·")
            card.locator('[data-action="inspect"]').click()
            page.wait_for_selector("#detail .paper")
            pdf = fitz.open(stream=page.pdf(prefer_css_page_size=True, print_background=False), filetype="pdf")
            nb = page.locator("#print-root > *").count()
            assert len(pdf)==nb, (id, len(pdf), nb)
            for sheet in pdf:
                txt = sheet.get_text()
                assert len(txt.strip()) > 30
                assert not any(term in txt for term in ["Mark as preferred","Dark canvas","Inspect pages"])
                if category == "challan":
                    assert abs(sheet.rect.width - 595) < 2 and abs(sheet.rect.height - 420)<2
                elif category == "sticker":
                    assert abs(sheet.rect.width - 595)<2 and abs(sheet.rect.height - 842)<2
                else:
                    assert abs(sheet.rect.width - 842)<2 and abs(sheet.rect.height - 595)<2
            clip=None
            if category=="sticker":
                box=page.locator("#detail .page-preview .label").first.bounding_box()
                paper=page.locator("#detail .page-preview .paper").first.bounding_box()
                if box and paper:
                    scale=pdf[0].rect.width/paper["width"]
                    x=(box["x"]-paper["x"])*scale
                    y=(box["y"]-paper["y"])*scale
                    clip=fitz.Rect(x,y,x+box["width"]*scale,y+box["height"]*scale)
            pix=pdf[0].get_pixmap(matrix=fitz.Matrix(2,2),clip=clip,alpha=False)
            img=Image.frombytes("RGB",(pix.width,pix.height),pix.samples)
            img.save(out/(id+".webp"),lossless=True)
            picks.append({"id":id,"name":name,"type":category,"pages":len(pdf)})
            page.keyboard.press("Escape")
        page.locator('[data-action="pick"]').first.click()
        page.reload()
        assert page.locator('[data-action="pick"]').first.get_attribute("aria-pressed") == "true"
    assert not errors, errors
    assert not remote_urls, remote_urls
    browser.close()
(out / "choices.json").write_text(json.dumps(picks,ensure_ascii=False),encoding="utf-8")
sheet=Image.new("RGB",(900,970),"#ddd")
draw=ImageDraw.Draw(sheet)
for i, pick in enumerate(picks):
    path=out/(pick["id"]+".webp")
    img=Image.open(path)
    img.thumbnail((435,285))
    x=(i%2)*450
    y=(i//2)*323
    sheet.paste(img,(x+7,y+5))
    draw.text((x+8,y+295),pick["id"]+" "+pick["name"],fill="black")
sheet.save(out/"review.jpg")
print(picks)

