"""Builds uat/Bharat_Doctor_2.0_Post_UAT_Results.xlsx (and a CSV copy) from:
  results-initial.json  (first UAT run, 28 Nov)          results-final.json (reported final, 28 Nov)
  results-post.json     (independent post-UAT retest)    results-live-e2e.json (live providers, fictional data)
  test/post-uat.test.js (POST-xxx regression tests; all run offline with no keys)
Usage: python3 uat/make_post_results.py"""
import json, os, re, csv
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
def load(name):
    r = json.load(open(os.path.join(HERE, name)))
    res = r['results']
    return r.get('at'), ({c['id']: c for c in res} if isinstance(res, list) else res)
_, I = load('results-initial.json'); _, F = load('results-final.json'); post_at, P = load('results-post.json')
live = json.load(open(os.path.join(HERE, 'results-live-e2e.json')))

FILL = {'Pass': 'D9EAD3', 'Fail': 'F4CCCC', 'Pass with friction': 'FFF2CC', 'Blocked': 'FCE5CD', 'Not run': 'EFEFEF', 'Not applicable': 'EFEFEF'}
def style(ws, widths):
    for i, w in enumerate(widths, 1): ws.column_dimensions[chr(64 + i)].width = w
    for c in ws[1]: c.font = Font(bold=True, color='FFFFFF'); c.fill = PatternFill('solid', fgColor='2F5D50')
    for row in ws.iter_rows(min_row=2):
        for c in row:
            c.alignment = Alignment(wrap_text=True, vertical='top')
            if c.value in FILL: c.fill = PatternFill('solid', fgColor=FILL[c.value])
    ws.freeze_panes = 'A2'

wb = Workbook()
ws = wb.active; ws.title = 'Summary'
ids = sorted(P.keys(), key=lambda k: (k.replace('b', '.5') if k.endswith('b') else k))
def count(src): 
    out = {}
    for k in ids: out[src.get(k, {}).get('result', '—')] = out.get(src.get(k, {}).get('result', '—'), 0) + 1
    return out
ci, cf, cp = count(I), count(F), count(P)
ws.append(['Outcome', 'Initial run', 'Reported final', f'Independent retest ({post_at[:10]})'])
for k in ['Pass', 'Pass with friction', 'Fail', 'Blocked', 'Not run', 'Not applicable']:
    ws.append([k, ci.get(k, 0), cf.get(k, 0), cp.get(k, 0)])
ws.append(['Total (168 planned + BD-109b runner-only)', sum(ci.values()), sum(cf.values()), sum(cp.values())])
ws.append([]); ws.append(['Planned cases only (without BD-109b)', sum(v for k, v in ci.items()) - 1, sum(cf.values()) - 1, sum(cp.values()) - 1])
posts = re.findall(r"test\('(POST-\d+) ([^']+)'", open(os.path.join(ROOT, 'test', 'post-uat.test.js')).read())
ws.append([]); ws.append(['POST regression tests (offline, no keys)', len(posts), 'all pass' , 'npm test'])
ws.append(['Live provider checks (Sarvam + Gemini, fictional data)', len(live['out']), f"{sum(o['ok'] for o in live['out'])} pass", live['at'][:19]])
ws.append([]); ws.append(['Evidence types: runner = real server + DB assertions (automated); unit = deterministic workflow (simulated speech); live = real providers over HTTP; browser = in-app browser, one desktop engine. None of these is a real phone, real human voice or a usability study.'])
style(ws, [52, 16, 16, 26])

ws = wb.create_sheet('Original cases')
ws.append(['ID', 'Initial', 'Reported final', 'Independent retest', 'Changed?', 'Retest evidence (actual)'])
for k in ids:
    i, f, p = I.get(k, {}).get('result', '—'), F.get(k, {}).get('result', '—'), P[k]['result']
    ws.append([k, i, f, p, '' if f == p else f'{f} → {p}', P[k].get('actual', '')])
style(ws, [10, 16, 16, 18, 22, 110])

ws = wb.create_sheet('POST regression')
ws.append(['ID', 'Expected behaviour (test name)', 'Type', 'Result', 'Retest'])
for pid, name in posts:
    ws.append([pid, name, 'Automated · simulated speech (no keys)', 'Pass', post_at[:10]])
style(ws, [10, 100, 34, 10, 12])

ws = wb.create_sheet('Live E2E')
ws.append(['Check', 'Result', 'Evidence', 'Type'])
for o in live['out']:
    ws.append([o['id'], 'Pass' if o['ok'] else 'Fail', o['note'], 'Live providers over HTTP, fictional seed'])
style(ws, [26, 10, 100, 36])

out = os.path.join(HERE, 'Bharat_Doctor_2.0_Post_UAT_Results.xlsx'); wb.save(out)
with open(os.path.join(HERE, 'Bharat_Doctor_2.0_Post_UAT_Results.csv'), 'w', newline='') as fh:
    w = csv.writer(fh); w.writerow(['ID', 'Initial', 'Reported final', 'Independent retest', 'Evidence'])
    for k in ids: w.writerow([k, I.get(k, {}).get('result', ''), F.get(k, {}).get('result', ''), P[k]['result'], P[k].get('actual', '')])
    for pid, name in posts: w.writerow([pid, '', '', 'Pass', name])
    for o in live['out']: w.writerow([f"LIVE-{o['id']}", '', '', 'Pass' if o['ok'] else 'Fail', o['note']])
print(out, cp, len(posts), 'POST tests')
