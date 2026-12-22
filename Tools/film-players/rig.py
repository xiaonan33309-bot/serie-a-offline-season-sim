"""Reads what build.py needs from a glTF binary: joints in the world and vertex data."""
import json,struct,numpy as np
from scipy.spatial.transform import Rotation as R
def load(f):
    b=open(f,'rb').read();n=struct.unpack('<I',b[12:16])[0];return json.loads(b[20:20+n]),b[28+n:]
def worlds(j):
    W={};
    def go(i,M):
        n=j['nodes'][i]
        if 'matrix' in n:L=np.array(n['matrix'],float).reshape(4,4).T
        else:
            L=np.eye(4);L[:3,:3]=R.from_quat(n.get('rotation',[0,0,0,1])).as_matrix()*np.array(n.get('scale',[1,1,1]));L[:3,3]=n.get('translation',[0,0,0])
        W[i]=M@L
        for c in n.get('children',[]):go(c,W[i])
    for r in j['scenes'][0]['nodes']:go(r,np.eye(4))
    return W
T={5126:'f4',5123:'u2',5121:'u1',5125:'u4'};N={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4,'MAT4':16}
def acc(j,b,i):
    a=j['accessors'][i];v=j['bufferViews'][a['bufferView']];o=v.get('byteOffset',0)+a.get('byteOffset',0);d=np.dtype(T[a['componentType']]);k=N[a['type']];s=v.get('byteStride') or d.itemsize*k
    return np.ndarray((a['count'],k),d,b,o,(s,d.itemsize)).copy()
