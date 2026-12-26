#!/usr/bin/env python3
"""Static candidate checks; stdlib, no provider requests, no app or live changes."""
from html.parser import HTMLParser
from pathlib import Path
import json
import xml.etree.ElementTree as ET
from urllib.parse import urlparse
BASE='https://clear-macro-path.lovable.app'
EN='/guides/macro-tracker.html'; ES='/es/guias/contador-macros.html'
APPLE='https://apps.apple.com/us/app/macro-goal/id6755788871'
GOOGLE='https://play.google.com/store/apps/details?id=com.robertojose.macrogoal'
ROOT=Path(__file__).resolve().parent/'public'
VOID={'meta','link','br','img','input','hr','area','base','col','embed','param','source','track','wbr'}
class Page(HTMLParser):
 def __init__(self):
  super().__init__();self.tags=[];self.stack=[];self.text=[];self.ld=[];self.inscript=False
 def handle_starttag(self,t,a):
  self.tags.append((t,dict(a)))
  if t not in VOID:self.stack.append(t)
  if t=='script':self.inscript=True;assert dict(a)=={'type':'application/ld+json'},'Unexpected executable script'
 def handle_endtag(self,t):
  assert self.stack and self.stack.pop()==t,('Unbalanced',t)
  if t=='script':self.inscript=False
 def handle_data(self,d):
  if self.inscript:self.ld.append(d)
  elif self.stack and 'style' not in self.stack:self.text.append(d)
 def tag(self,t):return [a for key,a in self.tags if key==t]
def check_page(file,loc,alt,lang):
 p=Page();p.feed((ROOT/file).read_text(encoding='utf8'));assert not p.stack
 assert p.tag('html')[0]['lang']==lang
 assert len(p.tag('h1'))==1 and len(p.tag('title'))==1 and len(p.tag('main'))==1
 assert any(x.get('name')=='description' and len(x.get('content',''))>70 for x in p.tag('meta'))
 assert any(x.get('rel')=='canonical' and x['href']==BASE+loc for x in p.tag('link'))
 alts={x['hreflang']:x['href'] for x in p.tag('link') if x.get('rel')=='alternate'}
 assert alts=={'en':BASE+EN,'es':BASE+ES,'x-default':BASE+EN}
 links={a.get('href') for a in p.tag('a')}
 assert {APPLE,GOOGLE,BASE+alt,BASE+'/',BASE+'/privacy',BASE+'/terms',BASE+'/health-ai',BASE+'/help'}<=links
 assert all(urlparse(h).scheme=='https' for h in links if h)
 d=json.loads(''.join(p.ld));assert d['@type']=='SoftwareApplication';assert d['name']=='Macro Goal'
 assert d['installUrl']==[APPLE,GOOGLE];assert d['operatingSystem']=='iOS, Android'
 assert 'offers' not in d and 'aggregateRating' not in d and 'review' not in d
 assert not p.tag('form')
 body=''.join(p.text).lower();assert 'premium' in body and 'android' in body and 'iphone' in body
 assert '#1' not in body and 'number one' not in body and 'número 1' not in body
 return len(body)
assert check_page('guides/macro-tracker.html',EN,ES,'en')>1800
assert check_page('es/guias/contador-macros.html',ES,EN,'es')>1800
s=ET.fromstring((ROOT/'sitemap.xml').read_text())
ns={'s':'http://www.sitemaps.org/schemas/sitemap/0.9','x':'http://www.w3.org/1999/xhtml'}
assert {el.text for el in s.findall('s:url/s:loc',ns)}=={BASE+'/',BASE+EN,BASE+ES}
for u in s.findall('s:url',ns)[1:]:
 assert sorted((x.get('hreflang'),x.get('href')) for x in u.findall('x:link',ns))==sorted([('en',BASE+EN),('es',BASE+ES),('x-default',BASE+EN)])
robots=(ROOT/'robots.txt').read_text();assert robots=='User-agent: *\nAllow: /\nSitemap: '+BASE+'/sitemap.xml\n'
print('PASS: EN / ES parse, 2 canonical, reciprocal 6 hreflang, 2 exact app links each, truthful SoftwareApplication schema, no executable scripts/form/rank claims, XML sitemap and robots policy.')
