import sys
from playwright.sync_api import sync_playwright
para = ("Traditional banking has always protected client confidentiality: a bank does not publish its customers' "
        "balances on a public website. But a bank can respond to a lawful order, file a suspicious-activity report, "
        "freeze an account, and produce records for an auditor. The question is whether a blockchain architecture "
        "can do the same. Midnight adds regulatory compliance functionality that legacy privacy coins lack, through "
        "selective disclosure configured at the application layer by the issuer. ")
sections = []
for n in range(1, 9):
    sections.append(f"<h2>{n}. Section {n}: Institutional requirements</h2>" + f"<p>{para * 3}</p>")
    if n == 3:
        sections.append("<ul><li>Shielded transactions obscure sender, recipient and amount.</li>"
                        "<li>Viewing keys grant read access to authorised parties.</li></ul>")
        sections.append("<table border=1><tr><th>Capability</th><th>Monero</th><th>Midnight</th></tr>"
                        "<tr><td>Regulatory access</td><td>No pathway exists</td><td>Configured by issuer</td></tr></table>")
    if n == 5:
        sections.append('<p><img width=200 height=80 src="data:image/svg+xml;utf8,<svg xmlns=\'http://www.w3.org/2000/svg\' width=\'200\' height=\'80\'><rect width=\'200\' height=\'80\' fill=\'%2300f\'/></svg>"></p>')
        sections.append("<ol><li>Open the wallet.</li><li>Select Redeem NIGHT.</li><li>Confirm the transaction ID c1df20f8e4bd65e8c6e47cc7255b08a71c7555aeb5b71403a0c5284c98a1f6a0.</li></ol>")
toc = "".join(f"<div>Section {n}: Institutional requirements ........................ {n+1}</div>" for n in range(1, 9))
html = f"""<html lang="en"><head><style>body{{font-family:serif;font-size:11pt}} p{{text-align:justify;hyphens:auto}}
</style></head><body><h1>Midnight Network Institutional Guide</h1><h2>Contents</h2>{toc}
<div style="page-break-after:always"></div>{''.join(sections)}</body></html>"""
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(); pg.set_content(html)
    pg.pdf(path=sys.argv[1], format="A4", display_header_footer=True,
           margin={"top": "70px", "bottom": "70px", "left": "60px", "right": "60px"},
           header_template='<div style="font-size:9px;width:100%;text-align:center">Midnight Network | Institutional Guide</div>',
           footer_template='<div style="font-size:9px;width:100%;text-align:center">Midnight Foundation | midnight.network | October 2026 &nbsp; Page <span class="pageNumber"></span></div>')
    b.close()
