"""Adds the 100STYLE captures (side steps, running backwards, tight turns) to the ones retarget.mjs writes.

python3 soma.py KIMODO_CPP_DIR STYLE_DIR CAPTURED.json OUT.json , then build.py OUT.json
STYLE_DIR: npz files of https://huggingface.co/datasets/seu-zuxing/100STYLE-SOMA (CC BY 4.0), which stand on
NVIDIA's SOMA skeleton; its rest pose is read from src/skeleton.hpp of github.com/LocalAI-org/kimodo.cpp.
CAPTURED.json: output of retarget.mjs."""
import json,os,re,sys,numpy as np
HERE=os.path.dirname(os.path.abspath(__file__));sys.path.insert(0,HERE+'/../film-players');SPEC,STYLE,CAPTURED,OUT=sys.argv[1:5]
from rig import load,worlds
from scipy.spatial.transform import Rotation as R
h=open(SPEC+'/src/skeleton.hpp').read();h=h[h.index('soma30_names'):h.index('g1skel34_names')]
SN=re.findall(r'"([A-Za-z0-9]+)"',h);SP=[int(v) for v in re.search(r'soma30_parents\{([^}]*)\}',h)[1].split(',')]
SO=np.array([[float(x.rstrip('F')) for x in g.split(',')] for g in re.findall(r'\{(-?[\d.e+-]+F?,-?[\d.e+-]+F?,-?[\d.e+-]+F?)\}',h)]);assert len(SO)==30
S0=np.zeros((30,3))
for i in range(1,30):S0[i]=S0[SP[i]]+SO[i]
j,_=load(HERE+'/../../Touchline/Resources/Film/players.glb');W=worlds(j);N={n.get('name'):i for i,n in enumerate(j['nodes'])};up={c:i for i,n in enumerate(j['nodes']) for c in n.get('children',[])}
V=lambda b:W[N[b]][:3,3];Q=lambda b:R.from_matrix(W[N[b]][:3,:3])
MAP=[('Hips','Hips'),('Spine','Spine1'),('Spine1','Spine2'),('Spine2','Chest'),('Neck','Neck1'),('Head','Head')]
for s in('Left','Right'):MAP+=[(s+'Shoulder',s+'Shoulder'),(s+'Arm',s+'Arm',s+'ForeArm',s+'ForeArm'),(s+'ForeArm',s+'ForeArm',s+'Hand',s+'Hand'),(s+'Hand',s+'Hand'),(s+'UpLeg',s+'Leg',s+'Leg',s+'Shin'),(s+'Leg',s+'Shin',s+'Foot',s+'Foot'),(s+'Foot',s+'Foot')]
B=[m[0] for m in MAP]
def al(a,b):
    a=a/np.linalg.norm(a);b=b/np.linalg.norm(b);c=np.cross(a,b);n=np.linalg.norm(c);return R.from_rotvec(c/n*np.arctan2(n,a@b)) if n>1e-8 else R.identity()
A={}
for m in MAP:
    A[m[0]]=al(V(m[2])-V(m[0]),S0[SN.index(m[3])]-S0[SN.index(m[1])]) if len(m)>2 else R.identity()
for s in('Left','Right'):A[s+'Hand']=A[s+'ForeArm']
def parent(b):
    p=up.get(N[b])
    while p is not None and j['nodes'][p].get('name') not in B:p=up.get(p)
    return None if p is None else j['nodes'][p]['name']
tl=np.linalg.norm(V('LeftLeg')-V('LeftUpLeg'))+np.linalg.norm(V('LeftFoot')-V('LeftLeg'));sl=np.linalg.norm(SO[23])+np.linalg.norm(SO[24]);K=tl/sl
def style(f):
    d=np.load(f,allow_pickle=True);N=[str(v) for v in d['joint_names']];P=d['joint_parents'];rest=d['rest_joints'];n=len(d['transl']);q=np.zeros((n,30,4));k=lambda a,b:np.linalg.norm(rest[N.index(a)]-rest[N.index(b)])
    # Joints the short skeleton leaves out pass their turn on.
    G={}
    for i,v in enumerate(N):
        L=R.from_rotvec(d['poses'][:,i]);G[v]=L if P[i]<0 else G[N[P[i]]]*L
    for i,v in enumerate(SN):q[:,i]=(G[v] if SP[i]<0 else G[SN[SP[i]]].inv()*G[v]).as_quat()
    s=tl/(k('LeftLeg','LeftShin')+k('LeftShin','LeftFoot'));return turn(q,d['transl'],s)
def turn(q,r,scale):
    n=len(r);G=[]
    for i in range(30):
        L=R.from_quat(q[:,i]);G.append(L if SP[i]<0 else G[SP[i]]*L)
    w={}
    for m in MAP:w[m[0]]=G[SN.index(m[1])]*A[m[0]]*Q(m[0])
    out=[r*scale]
    for b in B:p=parent(b);out.append((w[b] if p is None else w[p].inv()*w[b]).as_quat())
    return np.concatenate(out,1)
def rig():
    o=dict(off={},parent={})
    for b in B+['LeftToeBase','RightToeBase','LeftToe_End','RightToe_End']:
        n=j['nodes'][N[b]];o['off'][b]=n.get('translation',[0,0,0]);o['off'][b+'q']=n.get('rotation',[0,0,0,1]);o['parent'][b]=j['nodes'][up[N[b]]]['name'] if N[b] in up else None
    return o
if __name__=='__main__':
    old=json.load(open(CAPTURED));assert old['bones']==B;clips=old['clips']
    def keep(n,a):clips[n]=np.concatenate([a[:1],a]).round(5).tolist()
    for f in sorted(os.listdir(STYLE)):keep(f[:-4],style(f'{STYLE}/{f}'))
    json.dump(dict(bones=B,clips=clips,rig=rig()),open(OUT,'w'));print(len(clips))
