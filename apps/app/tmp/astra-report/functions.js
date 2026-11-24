        function formatDate(value) {
          const [day, month, year] = value.split("/");
          return new Intl.DateTimeFormat("en-GB", {
            day: "2-digit", month: "short", year: "numeric", timeZone: "UTC",
          }).format(new Date(Date.UTC(Number(year), Number(month) - 1, Number(day))));
        }
        function folio(page, count) {
          return `<footer class="folio"><span><b>Kataria Syntex</b> · Surat</span><span>Sales challan report &nbsp; / &nbsp; Page <b>${page}</b> of ${count}</span></footer>`;
        }
        function columns(widths) {
          return `<colgroup>${widths.map(w => `<col style="width:${w}%">`).join("")}</colgroup>`;
        }
        function weightCells(row) {
          return `<td class="weight">${kg(row.gross)}</td><td class="weight">${kg(row.tare)}</td><td class="weight net">${kg(row.gross - row.tare)}</td>`;
        }
        const weightHeads = ["Gross", "Tare", "Net"].map(h => `<th class="weight" scope="col">${h}</th>`).join("");
        function note(row) {
          return row.remarks ? `<span class="row-note">${escape(row.remarks)}</span>` : "";
        }
        function statementPage(group, rows, page, count) {
          const grand = totals(rows);
          const subtotal = totals(group);
          const first = group[0];
          return `<article class="paper report statement ${state.orientation}" data-page="${page}">
            <header class="imprint"><div><div class="brandline">Kataria Syntex</div><p class="address">Plot No. 115–116, Jai Jalaram Ind. Estate, G.H.B. Road, Pandesara, Surat · 394221</p></div><div class="issued">Prepared<strong>08 Aug 2026 · 18:36</strong></div></header>
            <div class="statement-hero"><h2>Sales statement</h2><div class="hero-net"><span class="key">Total net dispatched</span><strong>${kg(grand.net)}</strong><small>kg</small></div></div>
            <div class="statement-context"><div><span class="key">Party</span><b>${escape(first.party)}</b></div><div><span class="key">Reporting date</span><b>${formatDate(first.date)}</b></div><div><span class="key">Total cartons</span><b>${grand.count}</b></div></div>
            <div class="section-cap"><strong>Challan ${escape(first.challan)}</strong><span>Weights in kilograms</span></div>
            <table class="data-grid"><colgroup><col style="width:8%"><col style="width:7%"><col style="width:27%"><col style="width:22%"><col style="width:12%"><col style="width:12%"><col style="width:12%"></colgroup>
            <thead><tr><th scope="col">Carton</th><th scope="col">Lot</th><th scope="col">Denier / quality</th><th scope="col">Shade</th>${weightHeads}</tr></thead><tbody>
            ${group.map(r => `<tr><td class="carton">${escape(r.box)}</td><td>${escape(r.lot)}</td><td>${escape(r.material)}${note(r)}</td><td>${escape(r.shade)}</td>${weightCells(r)}</tr>`).join("")}</tbody></table>
            <div class="statement-totals"><b class="total-name">${count === 1 ? "Statement total" : "Page total"} · ${subtotal.count} cartons</b><span>Gross <b>${kg(subtotal.gross)}</b></span><span>Tare <b>${kg(subtotal.tare)}</b></span><span>Net <b>${kg(subtotal.net)}</b> kg</span></div>
            ${count > 1 && page === count ? `<div class="statement-totals"><b class="total-name">Statement total · ${grand.count} cartons</b><span>Gross <b>${kg(grand.gross)}</b></span><span>Tare <b>${kg(grand.tare)}</b></span><span>Net <b>${kg(grand.net)}</b> kg</span></div>` : ""}
            ${folio(page,count)}</article>`;
        }
        function registerPage(group, rows, page, count) {
          const first = group[0];
          const grand = totals(rows);
          function totalLine(items, caption) {
            const t = totals(items);
            return `<tr class="page-weight"><th colspan="2" scope="row">${caption} · ${t.count}</th><td class="weight">${kg(t.gross)}</td><td class="weight">${kg(t.tare)}</td><td class="weight">${kg(t.net)}</td></tr>`;
          }
          return `<article class="paper report register ${state.orientation}" data-page="${page}">
            <header class="registry-head"><div><div class="brandline">KATARIA SYNTEX</div><h2>Dispatch register</h2></div><div class="issued"><strong>Prepared 08 Aug 2026 · 18:36</strong>Plot No. 115–116, Jai Jalaram Ind. Estate,<br>G.H.B. Road, Pandesara, Surat · 394221</div></header>
            <div class="register-body"><aside class="register-rail"><div class="key">Party</div><p class="party">${escape(first.party)}</p>
            <div class="rail-field"><span class="key">Dispatch date</span><b>${formatDate(first.date)}</b></div>
            <div class="rail-field"><span class="key">Denier / quality</span><b>${escape(first.material)}</b></div>
            <div class="rail-field"><span class="key">Shade</span><b>${escape(first.shade)}</b></div>
            <div class="rail-field"><span class="key">Whole report</span><b>${grand.count} cartons</b><p>${kg(grand.net)} kg net</p></div></aside>
            <section class="register-detail"><div class="section-cap"><strong>Challan ${escape(first.challan)}</strong><span>Weights in kilograms</span></div>
            <table class="data-grid">${columns([25,15,20,20,20])}<thead><tr><th scope="col">Carton</th><th scope="col">Lot</th>${weightHeads}</tr></thead>
            <tbody>${group.map(r=>`<tr><td class="carton">${escape(r.box)}${note(r)}</td><td>${escape(r.lot)}</td>${weightCells(r)}</tr>`).join("")}</tbody>
            <tfoot>${totalLine(group,count === 1 ? "Total" : "Page total")}${count > 1 && page === count ? totalLine(rows,"Report total") : ""}</tfoot></table></section></div>
            ${folio(page,count)}</article>`;
        }
        function pages(design) {
          const rows = getRows();
          const capacity = state.stress ? state.orientation === "portrait" ? 13 : 9 : 11;
          const count = Math.ceil(rows.length / capacity);
          const drawPage = design.style === "statement" ? statementPage : registerPage;
          return Array.from({length:count}, (_,i) => drawPage(rows.slice(i*capacity,(i+1)*capacity),rows,i+1,count));
        }
