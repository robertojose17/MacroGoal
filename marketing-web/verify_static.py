#!/usr/bin/env python3
from html.parser import HTMLParser
from pathlib import Path
import json, xml.etree.ElementTree as ET
ROOT=Path(__file__).resolve().parent/'public'
BASE='https://macro-goal--website.expo.app'; APPLE='https://apps.apple.com/us/app/macro-goal/id6755788871'; PLAY='https://play.google.com/store/apps/details?id=com.robertojose.macrogoal'; POL='https://clear-macro-path.lovable.app'
VOID={'meta','link','br','img','input','hr','area','base','col','embed','param','source','track','wbr'}
class Page(HTMLParser):
 def __init__(self):
  super().__init__();self.tags=[];self.stack=[];self.text=[];self.ld=[];self.inscript=False
 def handle_starttag(self,t,a):
  self.tags.append((t,dict(a)))
  if t not in VOID:self.stack.append(t)
  if t=='script':self.inscript=True;assert dict(a)=={'type':'application/ld+json'}
 def handle_endtag(self,t):
  assert self.stack and self.stack.pop()==t,('Unbalanced',t)
  if t=='script':self.inscript=False
 def handle_data(self,d):
  if self.inscript:self.ld.append(d)
  elif self.stack and 'style' not in self.stack:self.text.append(d)
 def tag(self,t):return [a for key,a in self.tags if key==t]
paths={'/':'index.html','/es/index.html':'es/index.html','/guides/macro-tracker.html':'guides/macro-tracker.html','/es/guias/contador-macros.html':'es/guias/contador-macros.html'}
pairs=[('/','/es/index.html'),('/guides/macro-tracker.html','/es/guias/contador-macros.html')]
for pair in pairs:
 for index,route in enumerate(pair):
  lang=('en','es')[index];p=Page();p.feed((ROOT/paths[route]).read_text());assert not p.stack
  assert p.tag('html')[0]['lang']==lang and len(p.tag('h1'))==1 and len(p.tag('main'))==1
  assert any(x.get('name')=='description' and len(x.get('content',''))>70 for x in p.tag('meta'))
  assert any(x.get('rel')=='canonical' and x['href']==BASE+route for x in p.tag('link'))
  assert {x['hreflang']:x['href'] for x in p.tag('link') if x.get('rel')=='alternate'}=={'en':BASE+pair[0],'es':BASE+pair[1],'x-default':BASE+pair[0]}
  links={a.get('href') for a in p.tag('a')};assert {APPLE,PLAY}<=links
  for x in ['/privacy','/terms','/health-ai','/community','/help']:
   assert POL+x in links if route in pairs[0] else x=='/community' or POL+x in links
  for u in links:
   if u.startswith(BASE):
    assert u[len(BASE):] in paths
   elif u.startswith('/'):
    assert u in paths
   elif u.startswith('#'):
    assert u[1:] in {x.get('id') for _,x in p.tags}
   else:assert u in {APPLE,PLAY,'mailto:macrogoalapp@gmail.com'} or u.startswith(POL+'/')
  ld=json.loads(''.join(p.ld));assert ld['@type']=='SoftwareApplication' and ld['name']=='Macro Goal'
  assert ld['url']==BASE+'/' and ld['@id']==BASE+'/#macro-goal-app'
  assert ld['installUrl']==[APPLE,PLAY] and 'aggregateRating' not in ld and 'offers' not in ld
  assert not p.tag('form')
  body=''.join(p.text).lower();assert 'premium' in body and 'android' in body and 'iphone' in body
  assert '#1' not in body and 'number one' not in body and 'número 1' not in body
  if route in pairs[0]:
   assert 'social' in body and '30' in body and '7' in body and 'fib' in body
   for e in ('approve','revok','block','not your detailed meal diary') if lang=='en' else ('aprueb','revocar','bloquear','no tu diario detallado'):
    assert e in body,(route,e)
  print('PASS',route,lang)
s=ET.fromstring((ROOT/'sitemap.xml').read_text())
ns={'s':'http://www.sitemaps.org/schemas/sitemap/0.9','x':'http://www.w3.org/1999/xhtml'}
assert {el.text for el in s.findall('s:url/s:loc',ns)}=={BASE+p for p in paths}
for u in s.findall('s:url',ns):
 route=u.find('s:loc',ns).text[len(BASE):];pair=next(p for p in pairs if route in p)
 links={x.get('hreflang'):x.get('href') for x in u.findall('x:link',ns)}
 assert links=={'en':BASE+pair[0],'es':BASE+pair[1],'x-default':BASE+pair[0]}
assert (ROOT/'robots.txt').read_text()=='User-agent: *\nAllow: /\nSitemap: '+BASE+'/sitemap.xml\n'
print('PASS sitemap, crawler permission, language variants and internal link integrity')
