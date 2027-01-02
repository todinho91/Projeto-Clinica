from pathlib import Path
from html import escape
out=Path(__file__).parent
def preview(theme,mobile=False,tour=False):
 B=theme=='B'
 w,h=(390,844) if mobile else (1440,900)
 bg,ink,mut,blue,accent,edge=('#f2f6f3','#203b36','#506b63','#086d76','#087e89','#d8e5df') if B else ('#f1f5f9','#182f47','#526b80','#1467ab','#087e89','#dce6ee')
 a=[f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}"><defs><linearGradient id="hero"><stop stop-color="{("#134b46" if B else "#12375f")}"/><stop offset="1" stop-color="{("#389581" if B else "#1385a0")}"/></linearGradient></defs>']
 def rect(x,y,w,h,c,r=0,stroke='none'):
  a.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{c}" stroke="{stroke}"/>')
 def txt(x,y,t,size=14,c=ink,b=400):
  a.append(f'<text x="{x}" y="{y}" font-family="Arial,sans-serif" font-size="{size}" font-weight="{b}" fill="{c}">{escape(t)}</text>')
 rect(0,0,w,h,bg)
 if not mobile:
  rect(0,0,244,h,'white');txt(25,50,'♥  Vitalis',27,blue,700);txt(25,70,'Gestão em saúde',12,mut)
  rect(15,96,214,65,bg,13,edge);txt(29,118,'Consultório ativo',11,mut);txt(29,140,'Espaço demonstração A',14,ink,700)
  y=194
  for group,items in [('VISÃO GERAL',['Meu consultório','Painel profissional']),('ATENDIMENTO',['Agenda','Pacientes','Prontuário clínico']),('GESTÃO',['Financeiro','Cobranças','Relatórios','Operações pendentes']),('CONFIGURAÇÃO',['Especialidades','Disponibilidade','Bloqueios','Locais de atendimento'])]:
   txt(25,y,group,10,mut,700);y+=15
   for i in items:
    if i=='Meu consultório':rect(14,y-3,216,34,'#dcefe9' if B else '#e2effb',9)
    txt(27,y+19,'◇',17,blue);txt(53,y+18,i,13,ink,700 if i=='Meu consultório' else 400);y+=35
   y+=16
  x=286;cw=1110
  txt(x,43,'☰     Área profissional',14,mut);rect(1290,15,104,35,'white',10,edge);txt(1307,38,'?  Ajuda',14,ink,700)
  txt(x,95,'Área profissional / Meu consultório',13,mut);hy=115;hh=205
 else:
  x=14;cw=362;txt(14,32,'☰   Área profissional',14,mut);txt(320,32,'? Ajuda',13,blue,700);txt(x,73,'Área profissional / Meu consultório',12,mut);hy=90;hh=175
 rect(x,hy,cw,hh,'url(#hero)',15 if mobile else 24)
 txt(x+22,hy+35,'VITALIS · ÁREA PROFISSIONAL',10,'#d2e9f8',700)
 txt(x+22,hy+76,'Meu consultório',27 if mobile else 42,'white',700)
 if mobile:
  txt(x+22,hy+105,'Acompanhe a rotina e acesse',13,'white');txt(x+22,hy+124,'as ferramentas do consultório.',13,'white')
 else:
  txt(x+22,hy+112,'Acompanhe a rotina e acesse as principais ferramentas',17,'#e1f0fa');txt(x+22,hy+136,'do seu consultório.',17,'#e1f0fa')
 ax=x+cw-(74 if mobile else 260);ay=hy+(115 if mobile else 40)
 if not mobile:
  a.append(f'<circle cx="{ax+90}" cy="{ay+60}" r="90" fill="#b8ecff" opacity=".12"/>')
  rect(ax,ay,170,120,'#83c4d6',15,'#c9efff');rect(ax+14,ay+15,140,13,'#e4f8ff',5)
  a.append(f'<path d="M{ax+17} {ay+64}h20l9 -20 12 32 12 -21h24" fill="none" stroke="#176b9b" stroke-width="4" stroke-linejoin="round"/>')
  rect(ax+16,ay+90,75,7,'#e4f8ff',4)
 y=hy+hh+39;txt(x,y,'Visão do dia',21,ink,700)
 if not mobile:txt(x+cw-156,y,'Dados de demonstração',13,mut)
 y+=17
 labels=['Pacientes ativos','Consultas hoje','Próximos atendimentos','Concluídos'];vals=['24','4','2','18']
 cols=2 if mobile else 4;gap=10 if mobile else 14;ww=(cw-gap*(cols-1))/cols;ch=104 if mobile else 132
 for i,(label,val) in enumerate(zip(labels,vals)):
  xx=x+(i%cols)*(ww+gap);yy=y+(i//cols)*(ch+gap)
  rect(xx,yy,ww,ch,'white',12,edge);rect(xx+12,yy+12,30,28,['#e0effc','#dff3eb','#eee8fc','#fff0d9'][i],8)
  txt(xx+20,yy+31,'◇',17,blue,700);txt(xx+12,yy+57,label,11 if mobile else 13,mut);txt(xx+12,yy+88,val,27,ink,700)
 y+=((4+cols-1)//cols)*(ch+gap)+24
 txt(x,y,'Acesso rápido',20,ink,700);y+=15
 for i,t in enumerate(['Agenda','Pacientes','Disponibilidade','Prontuário clínico']):
  cc=1 if mobile else 2;qw=(min(cw,600)-(cc-1)*10)/cc;xx=x+i%cc*(qw+10);yy=y+i//cc*52
  rect(xx,yy,qw,44,'white',10,edge);txt(xx+12,yy+27,'◇  '+t,13,ink,700)
 if not mobile:
  txt(x+650,y-15,'Próxima consulta',20,ink,700);rect(x+650,y,460,95,'white',15,edge);txt(x+668,y+30,'Confirmada',12,accent,700);txt(x+668,y+54,'09:30 · Paciente exemplo',16,ink,700);txt(x+668,y+76,'Consultório de demonstração',12,mut)
 if tour:
  tx,ty,tw,th=(12,490,366,210) if mobile else (950,370,350,210)
  rect(tx+4,ty+6,tw,th,'#b1c1cd',15);rect(tx,ty,tw,th,'white',15,'#b5cde0')
  txt(tx+18,ty+25,'Passo 2 de 4',12,mut);rect(tx+18,ty+36,tw-36,5,'#dce6ee',3);rect(tx+18,ty+36,(tw-36)/2,5,blue,3)
  txt(tx+18,ty+70,'Indicadores',19,ink,700);txt(tx+18,ty+96,'Consulte os números do período.',14,ink)
  txt(tx+18,ty+117,'Esta prévia usa dados sintéticos.',14,ink)
  txt(tx+18,ty+158,'Anterior     Pular',13,blue,700);rect(tx+tw-105,ty+139,88,34,blue,8);txt(tx+tw-93,ty+161,'Próximo',13,'white',700)
 a.append('</svg>')
 name=f'{theme}-'+('mobile' if mobile else 'desktop')+('-tour' if tour else '')+'.svg'
 (out/name).write_text(''.join(a))
for theme,mobile,tour in [('A',False,False),('B',False,False),('B',True,False),('A',False,True),('B',True,True)]:preview(theme,mobile,tour)
