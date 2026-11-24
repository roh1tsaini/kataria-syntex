from pathlib import Path
from html import escape
import base64
import json
p=Path(__file__).resolve().parent
picks=json.loads((p/"choices.json").read_text(encoding="utf8"))
cats={"challan":"Challans","sticker":"Box labels","report":"Sales reports"}
css="""
*{box-sizing:border-box}
.proof{margin:0}
.controls{display:flex;gap:12px 18px;flex-wrap:wrap;margin-bottom:12px}
.group{display:flex;gap:4px;align-items:center}
.group span{font-size:13px;margin-right:2px}
button{padding:5px 9px;min-height:34px;font:inherit;font-size:13px;cursor:pointer;color:var(--foreground);background:var(--card);border:1px solid var(--border);border-radius:var(--radius)}
button[aria-pressed=true]{background:var(--foreground);color:var(--background);border-color:var(--foreground)}
button:focus-visible{outline:2px solid var(--ring);outline-offset:2px}
figure{margin:0}
figcaption{font-size:14px;font-weight:600;margin:8px 0}
img{display:block;max-width:100%;max-height:470px;width:auto;border:1px solid var(--border);background:white}
[hidden]{display:none}
"""
groups=[]
for category, name in cats.items():
    group='<div class="group" role="group" aria-label="'+name+'"><span>'+name+'</span>'
    for pick in [i for i in picks if i["type"]==category]:
        id=pick["id"]
        group+=f'<button type="button" data-id="{id}" aria-label="{id} {escape(pick["name"],quote=True)}" aria-pressed="{str(id=="AC1").lower()}">{id}</button>'
    groups.append(group+"</div>")
figures=[]
for pick in picks:
    id=pick["id"]
    img=base64.b64encode((p/(id+".webp")).read_bytes()).decode("ascii")
    name=escape(id+" · "+pick["name"])
    hidden="" if id=="AC1" else " hidden"
    figures.append(f'<figure id="{id}"{hidden}><figcaption>{name}</figcaption><img alt="Print proof of {name}" src="data:image/webp;base64,{img}"></figure>')
js="""document.querySelectorAll("button").forEach(button=>button.addEventListener("click",()=>{document.querySelectorAll("button").forEach(other=>other.setAttribute("aria-pressed",String(other===button)));document.querySelectorAll("figure").forEach(figure=>figure.hidden=button.dataset.id!==figure.id)}));"""
(p/"inline.html").write_text(f'<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><style>{css}</style><main class="proof"><div class="controls">{"".join(groups)}</div>{"".join(figures)}</main><script>{js}</script></html>',encoding="utf8")
