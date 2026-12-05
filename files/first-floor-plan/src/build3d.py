import json,sys,os,re
sys.path.insert(0,'/home/user/fp')
from plan_data import PLAN
OUT='/mnt/project-files/floor-plan/'
t=open('/home/user/fp/3d_template.html').read()
svg=open(OUT+'first-floor-plan.svg').read()
svg=re.sub(r' width="\d+" height="\d+" font-family',' role="img" aria-label="Dimensioned first floor plan" font-family',svg,count=1)
page=open(OUT+'index.html').read()
table=re.search(r'<table class="stack">.*?</table>',page,re.S).group(0)
import elec_html
out=t.replace('__ESVG__',elec_html.esvg(OUT+'first-floor-electrical.svg')).replace('__ETABLE__',elec_html.etable()).replace('__SVG__',svg).replace('__TABLE__',table).replace('__PLAN__',json.dumps(PLAN).replace('</','<\\/'))
os.makedirs(OUT+'3d/',exist_ok=True)
open(OUT+'3d/index.html','w').write(out)
json.dump(PLAN, open(OUT+'first-floor-plan.json','w'), indent=1)
import shutil
shutil.copytree('/home/user/fp/tex', OUT+'3d/textures', dirs_exist_ok=True)
print(len(out))
