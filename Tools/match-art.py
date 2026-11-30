"""Build the native one-shot match sprites and a preview of those same frames (Pillow)."""
from pathlib import Path
import json
import math
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "Touchline/Resources/Assets.xcassets"
SIZE, SCALE, FRAMES = 144, 3, 20
CREAM, GOLD, MINT, SLATE, RED = "#FAF7DF", "#FAD26C", "#A5F0BA", "#A7B7BF", "#FF604E"
KINDS = ["goal", "sub", "yellow", "red", "secondYellow", "win", "draw", "loss", "injury", "injuryOff"]

def ease(t):
    t = max(0, min(1, t))
    return 1 - (1-t)**3

def glyph(kind, t):
    image = Image.new("RGBA", (SIZE*SCALE, SIZE*SCALE))
    draw = ImageDraw.Draw(image)
    def points(arr):
        return [(round(x*SCALE),round(y*SCALE)) for x,y in arr]
    def poly(arr, c):
        draw.polygon(points(arr), fill=c)
    def line(arr, c, w):
        draw.line(points(arr), fill=c, width=round(w*SCALE), joint="curve")
    def disc(x,y,r,c):
        draw.ellipse(points([(x-r,y-r),(x+r,y+r)]),fill=c)
    def ball(x,y,r):
        disc(x,y,r,CREAM)
        poly([(x+r*.42*math.cos(i*math.tau/5-1.57),y+r*.42*math.sin(i*math.tau/5-1.57)) for i in range(5)],"#284938")
        for i in range(5):
            angle=i*math.tau/5-1.57
            line([(x+r*.4*math.cos(angle),y+r*.4*math.sin(angle)),(x+r*.86*math.cos(angle),y+r*.86*math.sin(angle))],"#486653",max(1,r*.08))
    def card(cx,cy,tilt,c):
        a=math.radians(tilt)
        def rotate(x,y):return (cx+x*math.cos(a)-y*math.sin(a),cy+x*math.sin(a)+y*math.cos(a))
        outline=[(-22,-34),(22,-34),(25,-31),(25,31),(22,34),(-22,34),(-25,31),(-25,-31)]
        poly([rotate(x+3,y+4) for x,y in outline],"#102D28")
        poly([rotate(x,y) for x,y in outline],c)
        line([rotate(-15,-25),rotate(15,-25)],CREAM,2)
    p=ease(t)
    if kind=="goal":
        # The net bulges at impact and then settles.
        impact=math.sin(max(0,min(1,(t-.46)/.54))*math.pi)*9
        for y in (38,55,72,89,106): line([(82,y),(113+impact,y-8),(127,y-11)],"#84B79D",2)
        for x in (82,97,112,127): line([(x,38-(x-82)/4),(x+impact*(x==112),70-(x-82)/4),(x,106-(x-82)/4)],"#84B79D",2)
        line([(82,107),(82,37),(127,26)],CREAM,4)
        x=18+77*ease(t*1.8);y=85-18*p
        line([(max(3,x-57),y+8),(x-13,y+3)],MINT,4)
        ball(x,y,14)
    elif kind=="sub":
        for positive,y,c in [(True,51,MINT),(False,92,GOLD)]:
            cx=73+(-25 if positive else 25)*(1-p);sign=1 if positive else -1
            poly([(cx+sign*x,y+dy) for x,dy in [(-38,-6),(12,-6),(12,-19),(39,0),(12,19),(12,6),(-38,6)]],c)
    elif kind in ("injury","injuryOff"):
        # Athletic tape signals treatment; an outward arrow marks withdrawal.
        off=kind=="injuryOff"
        cx,cy=(60 if off else 72),((58 if off else 72)+11*(1-p))
        a=math.radians(-38+8*(1-p))
        def pt(x,y):return cx+x*math.cos(a)-y*math.sin(a),cy+x*math.sin(a)+y*math.cos(a)
        tape=[(-38,-13),(-31,-20),(31,-20),(38,-13),(38,13),(31,20),(-31,20),(-38,13)]
        poly([pt(x,y) for x,y in tape],GOLD)
        poly([pt(x,y) for x,y in [(-14,-17),(14,-17),(14,17),(-14,17)]],CREAM)
        for x in (-27,27):
            for y in (-6,6):
                sx,sy=pt(x,y);disc(sx,sy,2.1,"#986129")
        if off:
            arrow=9*ease((t-.15)/.65)
            line([(104,74),(104,122)],SLATE,3)
            line([(57+arrow,99),(104+arrow,99),(93+arrow,88)],MINT,6)
            line([(104+arrow,99),(93+arrow,110)],MINT,6)
    elif kind in ("yellow","red","secondYellow"):
        if kind=="secondYellow":
            card(56,75-10*p,-16,GOLD)
            q=ease((t-.25)/.75)
            card(85,116-43*q,22-12*q,RED)
        else:
            card(72,117-47*p,35-45*p,GOLD if kind=="yellow" else RED)
    elif kind=="win":
        rise=1-ease(t*1.4)
        for i in range(8):
            a=i*math.tau/8
            r=23+19*p
            line([(72+math.cos(a)*r,62+math.sin(a)*r),(72+math.cos(a)*(r+7),62+math.sin(a)*(r+7))],GOLD,3)
        poly([(46,84+16*rise),(66,92+16*rise),(62,127),(50,116),(37,121)],"#EDAF45")
        poly([(76,91+16*rise),(94,83+16*rise),(107,121),(92,116),(83,126)],GOLD)
        disc(72,63+16*rise,32,GOLD);disc(72,63+16*rise,26,"#B57D32");ball(72,63+16*rise,20)
    elif kind=="draw":
        for i,c in [(0,CREAM),(1,MINT)]:
            x=(20 if i==0 else -20)*(1-p)
            poly([(35+x,52+25*i),(111+x,52+25*i),(104+x,63+25*i),(28+x,63+25*i)],c)
    elif kind=="loss":
        # The flag descends along the pole, with a final fold in the cloth.
        line([(44,22),(44,117)],SLATE,5);line([(29,118),(63,118)],SLATE,4)
        top=26+30*p
        poly([(47,top),(76,top-3),(107,top+8),(91,top+20),(105,top+34),(76,top+24),(47,top+28)],"#9BABBA")
        poly([(76,top-3),(107,top+8),(91,top+20),(76,top+11)],"#CFD9D8")
    return image.resize((SIZE,SIZE),Image.Resampling.LANCZOS)

def main():
    all_frames={}
    for kind in KINDS:
        frames=[glyph(kind,i/(FRAMES-1)) for i in range(FRAMES)]
        all_frames[kind]=frames
        sheet=Image.new("RGBA",(SIZE*5,SIZE*4))
        for n,img in enumerate(frames): sheet.paste(img,(n%5*SIZE,n//5*SIZE))
        folder=ASSETS/("Moment-"+kind+".imageset");folder.mkdir(exist_ok=True)
        sheet.save(folder/"frames.png",optimize=True)
        content={"images":[{"filename":"frames.png","idiom":"universal","scale":"1x"}],"info":{"author":"xcode","version":1}}
        (folder/"Contents.json").write_text(json.dumps(content,indent=2)+"\n",encoding="utf8")
    import os
    fontpath=Path(os.environ.get("WINDIR","."))/"Fonts"/"msyhbd.ttc"
    labels=["进球","换人","黄牌","红牌","两黄变红","胜利","平局","失利","受伤继续","伤退"] if fontpath.exists() else KINDS
    font=ImageFont.truetype(str(fontpath),17) if fontpath.exists() else ImageFont.load_default(size=17)
    previews=[]
    for n in range(FRAMES):
        card=Image.new("RGB",(612,8+166*math.ceil(len(KINDS)/4)),"#F4F2E9");draw=ImageDraw.Draw(card)
        for k,kind in enumerate(KINDS):
            x,y=9+(k%4)*151,9+(k//4)*166
            draw.rounded_rectangle((x,y,x+140,y+153),radius=12,fill="#153C32")
            icon=all_frames[kind][n].resize((108,108),Image.Resampling.LANCZOS)
            card.paste(icon,(x+16,y+5),icon)
            draw.text((x+70,y+120),labels[k],font=font,fill=CREAM,anchor="ma")
        previews.append(card)
    previews[0].save(ROOT/"output/match-moments.gif",save_all=True,append_images=previews[1:],duration=[50]*19+[1400],loop=0,disposal=2)

if __name__=="__main__":
    main()
