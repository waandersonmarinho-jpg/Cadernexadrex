import numpy as np, cv2, sys
from PIL import Image
GOLD=np.array([255,198,92.])
BLUE=[(0,(48,50,58)),(0.28,(120,123,132)),(0.52,(188,190,198)),(0.76,(232,233,238)),(0.9,(248,248,250)),(1,(255,255,255))]  # cavalo preto em branco
REDP=[(0,(22,2,4)),(0.28,(80,8,12)),(0.52,(160,20,24)),(0.76,(225,60,50)),(0.9,(255,150,130)),(1,(255,235,225))]  # bispo vermelho metálico
YELP=[(0,(40,26,0)),(0.28,(130,90,0)),(0.52,(220,165,5)),(0.76,(252,212,30)),(0.9,(255,238,120)),(1,(255,252,225))]  # torre amarelo Ferrari
def lerp_pal(t,stops):
  t=np.clip(t,0,1);xs=[s[0] for s in stops];out=np.zeros(t.shape+(3,))
  for c in range(3): out[...,c]=np.interp(t,xs,[s[1][c] for s in stops])
  return out
PAL=[(0,(10,11,15)),(0.26,(42,46,56)),(0.5,(98,104,116)),(0.72,(170,176,188)),(0.88,(214,219,228)),(1,(250,252,255))]
def proc(src,dst,red=False,pal=None):
  im=np.asarray(Image.open(src).convert('RGBA')).astype(np.float32)
  rgb=im[...,:3];a=im[...,3];H,W=a.shape;op=a>40
  L=(0.299*rgb[...,0]+0.587*rgb[...,1]+0.114*rgb[...,2])/255
  sat=(rgb.max(2)-rgb.min(2))/255
  # --- base: faixa de baixo com pedra clara ---
  rows=np.arange(H)
  cnt=op.sum(1);lo_=int(H*.75);ym=lo_+int(np.argmax(cnt[lo_:]));bw=cnt[ym];ytop=ym
  for y in range(ym,int(H*.6),-1):
    if cnt[y]>=0.55*bw: ytop=y
    else: break
  ytop=max(ytop,int(H*.78))
  warm=(rgb[...,0]-rgb[...,2])
  base=op&(rows[:,None]>=ytop)&(warm>=17)&(L>0.2)&~((L<0.30)&(sat>0.10))
  bm=base.astype(np.uint8);bm=cv2.morphologyEx(bm,cv2.MORPH_CLOSE,np.ones((5,5),np.uint8));bm=cv2.morphologyEx(bm,cv2.MORPH_OPEN,np.ones((3,3),np.uint8))
  base=bm.astype(bool)&op
  fig=op&~base
  # --- figura: obsidiana/grafite com brilho metálico ---
  Lf=L[fig];lo,hi=np.percentile(Lf,2),np.percentile(Lf,99.5)
  t=np.clip((L-lo)/(hi-lo+1e-6),0,1)
  t=t**0.78
  blur=cv2.GaussianBlur(t,(0,0),2.2)
  spec=np.clip((t-blur)*3.2,0,1)          # brilho fino nas arestas/relevos
  t2=np.clip(t+spec*0.35,0,1)
  out=lerp_pal(t2,pal if isinstance(pal,list) else PAL)
  # destaques dourados: realces locais fortes viram filetes de ouro/bronze
  gold_m=np.clip((t-blur-0.12)*5,0,1)*np.clip((t-0.62)*4,0,1)
  gold_m=np.clip(cv2.GaussianBlur(gold_m,(0,0),0.8)*1.3,0,1)
  gold_m=np.maximum(gold_m,np.clip((t-0.70)*3.2,0,1)*np.clip((t-blur+0.02)*8,0,1)*0.75)
  gcol=GOLD*(0.55+0.6*t[...,None])
  out=out*(1-gold_m[...,None]*0.75)+np.clip(gcol,0,255)*gold_m[...,None]*0.75
  if red:  # soldados: tecido/couro em vermelho carmesim
    warm=(rgb[...,0]-rgb[...,2])
    rm=((warm>12)&(sat>0.10)&(L<0.30)&fig).astype(np.float32)
    rm=cv2.GaussianBlur(rm,(0,0),1.5)*np.clip((0.82-t)*4,0,1)*0.9
    redc=lerp_pal(t,[(0,(30,3,6)),(0.35,(110,12,18)),(0.65,(190,34,36)),(1,(240,110,95))])
    out=out*(1-rm[...,None])+redc*rm[...,None]
  if pal=='orig': out=rgb.copy()  # cor original (rainha e rei)
  # --- base preta fosca com anel dourado ---
  tb=np.clip((L-0.3)/0.6,0,1)
  bcol=np.stack([14+tb*46,14+tb*44,16+tb*46],-1)
  bcol=np.stack([112+tb*98,76+tb*80,46+tb*60],-1)  # base marrom claro (todas as pretas)
  tr=(a<40).astype(np.uint8);near=cv2.dilate(tr,np.ones((7,7),np.uint8)).astype(bool)
  bm=base.astype(np.uint8);ring=((bm-cv2.erode(bm,np.ones((7,7),np.uint8))).astype(bool))&near
  ring=ring.astype(np.float32)
  ring=cv2.GaussianBlur(ring.astype(np.float32),(0,0),0.7)
  bcol=bcol*(1-ring[...,None])+GOLD*ring[...,None]
  res=np.where(base[...,None],bcol,out)
  # contorno dourado fino na silhueta da figura (recorte contra as casas escuras)
  am=(a>128).astype(np.uint8)
  edge=(am-cv2.erode(am,np.ones((3,3),np.uint8))).astype(np.float32)*fig
  if True:  # todas as pretas sem base: remove o pedestal e desce a figura até o chão
    bd=cv2.dilate(base.astype(np.uint8),np.ones((5,5),np.uint8)).astype(bool)
    a=np.where(bd,0,a).astype(np.float32)
    a[(rows[:,None]>=ytop)&(a<150)]=0
    n,lab,st,_=cv2.connectedComponentsWithStats((a>60).astype(np.uint8),8)
    big=1+int(np.argmax(st[1:,4]))
    keep=cv2.dilate((lab==big).astype(np.uint8),np.ones((3,3),np.uint8)).astype(bool)
    a=np.where(keep,a,0)
    am=a>60;ys=np.where(am.any(1))[0];yb=ys.max()
    # limpa sobras finas (borda da base, pontas soltas) perto dos pés
    zone=rows[:,None]>=yb-40
    op5=cv2.morphologyEx(am.astype(np.uint8),cv2.MORPH_OPEN,np.ones((5,5),np.uint8)).astype(bool)&cv2.morphologyEx(am.astype(np.uint8),cv2.MORPH_OPEN,np.ones((15,1),np.uint8)).astype(bool)
    a=np.where(zone&~op5,0,a)
    a=np.where(zone&~cv2.dilate(op5.astype(np.uint8),np.ones((3,3),np.uint8)).astype(bool),0,a)
    n,lab,st,_=cv2.connectedComponentsWithStats((a>60).astype(np.uint8),8)
    big=1+int(np.argmax(st[1:,4]));a=np.where(cv2.dilate((lab==big).astype(np.uint8),np.ones((3,3),np.uint8)).astype(bool),a,0)
    am=a>60;ys=np.where(am.any(1))[0];yb=ys.max()
    while (a[yb]>60).sum()<22: a[yb]=0;yb-=1
    # corta restos finos da base abaixo dos pés
    sh=H-1-yb
    res=np.roll(res,sh,0);a=np.roll(a,sh,0);a[:sh]=0
    SH[dst]=sh
  if dst.endswith('bB.png'):  # bispo sem chifres de cervo (coordenadas da imagem final)
    yy,xx=np.mgrid[0:H,0:W]
    keep=(xx<112)|((xx>=143)&(xx<=178)&(yy>=116))|(yy>=150)
    a=np.where(keep,a,0)
  o=np.dstack([np.clip(res,0,255),a]).astype(np.uint8)
  Image.fromarray(o).save(dst)
  return ytop
SH={}
for k in 'PRNBQK':
  print(k,proc(f'/tmp/bp/orig/b{k}.png',f'/tmp/bp/b{k}.png',red=(k=='P'),pal=(BLUE if k=='N' else REDP if k=='B' else YELP if k=='R' else 'orig' if k in 'QK' else None)))
ims=[Image.open(f'/tmp/bp/b{k}.png') for k in 'PRNBQK']
W=sum(i.width for i in ims);c=Image.new('RGBA',(W,400),(140,110,80,255));x=0
for i in ims:c.alpha_composite(i,(x,0));x+=i.width
c.convert('RGB').save('/tmp/bp/new.png')

import json;print(json.dumps({k[-6:-4]:int(v) for k,v in SH.items()}))
