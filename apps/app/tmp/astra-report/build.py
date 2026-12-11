from pathlib import Path
import re
d = Path('apps/app/tmp/astra-report')
p = Path('design-compare/report-styles-compare.html')
s = p.read_text(encoding='utf8')
def sub(start,end,text):
 global s
 i = s.index(start)
 j = s.index(end,i)
 s = s[:i]+text+s[j:]
sub('      /* Paper is independent','      #print-root {',(d/'print.css').read_text(encoding='utf8')+'\n')
sub('        function summary(','        function fit(markup',(d/'functions.js').read_text(encoding='utf8')+'\n')
s = s.replace('Sales reports \u2014 Kataria Syntex print comparison','Astra sales reports \u2014 Kataria Syntex').replace('Print studies','Astra print studies').replace('<h1>Sales reports</h1>','<h1>Astra sales reports</h1>')
s = re.sub(r'href="(report|sticker|challan)-styles-compare.html"',r'href="astra-\1-compare.html"',s)
s = re.sub(r'Four ways to present the same sales record\. Compare the structure,\s+then inspect a full-size A4 page in portrait or landscape\.', 'Compare a party statement with a dispatch register using the same sales and weights.', s)
s = s.replace('← All four designs','← Both designs')
sub('      <p class="recommendation">','    </header>','      <p class="recommendation"><strong>For sending to a party, try AR1.</strong><span>The recipient and total net weight are visible before the carton details.</span></p>\n')
s = re.sub(r'<span id="copy-control".*?</select></span\s*>', '', s, flags=re.S)
s = re.sub(r'\s*\$\("#orientation-control"\)\?\.toggleAttribute\(.*?\$\("#back"\)\.hidden', '\n          $("#back").hidden', s, flags=re.S)
s = re.sub(r'\$\{config.kind === "sticker" \? `<div class="detail-label">.*? : ""\}', '', s)
s = re.sub(r'\$\{config.kind === "sticker" \? "Proposed A4 layout:.*?"\}', 'Print at actual size on A4.', s)
s = s.replace('fit(config.kind === "sticker" ? label(d, getRows()[0]) : pages(d)[0])', 'fit(pages(d)[0])').replace('${config.kind === "sticker" ? "Inspect label + A4 sheet" : "Inspect pages"}','Inspect pages')
s = s.replace('kataria-print-review-v2-${config.kind}', 'kataria-astra-report-review-v1')
s = s.replace('${config.kind === "challan" ? "A5 landscape" : config.kind === "sticker" ? "A4 portrait" : `A4 ${state.orientation}`}', 'A4 ${state.orientation}')
sub('        $("#copy")','        window.addEventListener("hashchange"', '')
s = s.replace('          copy: "Original",\n','').replace('          cones: i === 2 ? 30 : 27,\n','').replace('          cones: sum(rows, "cones"),\n','').replace('originalRows.map((r, i) =>','originalRows.map((r) =>')
sub('          ...{','          paper: (state)', '''          designs: [
            {id:"AR1",name:"Party statement",style:"statement",desc:"A statement for sharing with the party. The net weight leads, with the material and shade beside each carton."},
            {id:"AR2",name:"Dispatch register",style:"register",desc:"A compact register for checking weights. Shared yarn details sit in the margin so each carton has a short, aligned entry."}
          ],
''')
s = s.replace('Sample data from the existing print studies. Designs and fields are for\n        review; a preference does not update the app. Statutory fields and final\n        print requirements still need confirmation.', 'Mark a preference to keep your choice in this browser for 30 days.')
s = s.replace('No preference marked. Inspect the layouts or print a sample before choosing.', 'No preference marked.').replace('. This does not change the app.', '.')
s = s.replace('.register .paper-foot,.statement .paper-foot {padding-top:3mm}','')
Path('design-compare/astra-report-compare.html').write_text(s,encoding='utf8')
