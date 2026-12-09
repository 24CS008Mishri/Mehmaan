"""Fit two sandwich cartons and two 500 ml bottles against the generated SDF."""
import argparse
from itertools import combinations
import xml.etree.ElementTree as ET

parser=argparse.ArgumentParser()
parser.add_argument('world')
args=parser.parse_args()
model=ET.parse(args.world).find(".//model[@name='delivery_robot']")
base=model.find("link[@name='base_link']")
def bounds(name):
    shape=base.find(f"collision[@name='{name}_collision']")
    centre=list(map(float,shape.findtext('pose').split()))
    size=list(map(float,shape.findtext('geometry/box/size').split()))
    return [(p-d/2,p+d/2) for p,d in zip(centre,size)]

base_z=float(base.findtext('pose').split()[2])
lid=model.find("link[@name='bin_lid']")
ceiling=float(lid.findtext('pose').split()[2])-base_z-float(lid.findtext('collision/geometry/box/size').split()[2])/2
bay=( (bounds('bay_end-1')[0][1],bounds('bay_end1')[0][0]),
      (bounds('bay_side-1')[1][1],bounds('bay_side1')[1][0]),
      (bounds('bay_floor')[2][1],ceiling) )
packages=[]
def pack(x,y,bottom,length,width,height):
    item=[(x-length/2,x+length/2),(y-width/2,y+width/2),(bottom,bottom+height)]
    assert all(lo<=a<b<=hi for (lo,hi),(a,b) in zip(bay,item))
    packages.append(item)
z=bay[2][0]
for layer in range(2): pack(-.075,0,z+layer*.06,.15,.15,.06)
for y in (-.055,.055): pack(.075,y,z,.065,.065,.21)
for a,b in combinations(packages,2):
    assert any(u[1]<=v[0] or v[1]<=u[0] for u,v in zip(a,b))
print('Clear internal dimensions (m):',[round(hi-lo,3) for lo,hi in bay])
print('Four non-overlapping packages; closed lid clearance (m):',round(ceiling-z-.21,3))
