export const PANEL_BASE_DINING_TABLE=Object.freeze({width:2.1,height:.76,depth:1,front:'+Z'});
/** Thin stone dining slab with two broad bronze panel supports. */
export function createPanelBaseDiningTable(T,{stoneMaterial,stone=true}={}){
 const root=new T.Group();root.name='panel_base_dining_table';root.userData.panelBaseDiningTable={supportCount:2,topThickness:.026,stone,front:'+Z'};
 const bronze=new T.MeshStandardMaterial({color:'#51453c',roughness:.3,metalness:.42});bronze.name='adjustable_bronze_panel_base';bronze.userData.furnitureFinish=true;bronze.userData.furnitureMetalFinish=true;
 const railMaterial=new T.MeshStandardMaterial({color:'#292c2b',roughness:.4,metalness:.5});railMaterial.name='fixed_dark_table_rails';railMaterial.userData.furnitureFinish=false;
 let localStoneMap;
 if(stone&&!stoneMaterial){const size=128,data=new Uint8Array(size*size*4);for(let y=0;y<size;y++)for(let x=0;x<size;x++){const u=x/size,v=y/size,cloud=Math.sin(u*19+Math.sin(v*9)*2)*.35+Math.sin(v*24+u*7)*.2,flow=u*7+v*3+Math.sin(v*13+u*5)*.55,vein=Math.exp(-Math.pow(Math.sin(flow*4),2)*100),fine=Math.exp(-Math.pow(Math.sin(flow*11+cloud),2)*220),shade=123+cloud*20+vein*36+fine*13,i=(y*size+x)*4;data[i]=shade+5;data[i+1]=shade;data[i+2]=shade-8;data[i+3]=255;}localStoneMap=new T.DataTexture(data,size,size,T.RGBAFormat);localStoneMap.name='local_grey_brown_table_stone';localStoneMap.colorSpace=T.SRGBColorSpace;localStoneMap.generateMipmaps=true;localStoneMap.minFilter=T.LinearMipmapLinearFilter;localStoneMap.magFilter=T.LinearFilter;localStoneMap.needsUpdate=true;}
 const topMaterial=stoneMaterial||new T.MeshPhysicalMaterial({color:stone?'#ffffff':'#8d7054',...(localStoneMap?{map:localStoneMap}:{}),roughness:stone?.22:.52,metalness:0,clearcoat:stone?.32:0,clearcoatRoughness:.16});topMaterial.name=topMaterial.name||'panel_table_top';topMaterial.userData.furnitureFinish=!stone;
 // Rounded rectangle extruded through a fine beveled edge. Its exact envelope
 // includes the bevel rather than expanding the nominal tabletop dimensions.
 const radius=.06,bevel=.0015,w=2.1-2*bevel,d=1-2*bevel,shape=new T.Shape(),x=-w/2,z=-d/2;
 shape.moveTo(x+radius,z);shape.lineTo(x+w-radius,z);shape.quadraticCurveTo(x+w,z,x+w,z+radius);shape.lineTo(x+w,z+d-radius);shape.quadraticCurveTo(x+w,z+d,x+w-radius,z+d);shape.lineTo(x+radius,z+d);shape.quadraticCurveTo(x,z+d,x,z+d-radius);shape.lineTo(x,z+radius);shape.quadraticCurveTo(x,z,x+radius,z);
 const topGeometry=new T.ExtrudeGeometry(shape,{depth:.026-2*bevel,steps:1,bevelEnabled:true,bevelThickness:bevel,bevelSize:bevel,bevelSegments:2,curveSegments:8});topGeometry.rotateX(-Math.PI/2);topGeometry.translate(0,.734+bevel,0);
 // Stable planar stone coordinates cover the whole rounded slab, including
 // vertices originally emitted with negative world-coordinate extrusion UVs.
 const topPositions=topGeometry.attributes.position,topUV=topGeometry.attributes.uv;for(let i=0;i<topPositions.count;i++)topUV.setXY(i,Math.max(0,Math.min(1,(topPositions.getX(i)+1.05)/2.1)),Math.max(0,Math.min(1,(topPositions.getZ(i)+.5))));topUV.needsUpdate=true;
 const top=new T.Mesh(topGeometry,topMaterial);top.name='thin_beveled_rounded_tabletop';top.castShadow=true;top.receiveShadow=true;root.add(top);
 const rails=new T.InstancedMesh(new T.BoxGeometry(1.58,.022,.025),railMaterial,2),matrix=new T.Matrix4();rails.name='slim_underside_rails';for(let i=0;i<2;i++){matrix.makeTranslation(0,.723,i?-.34:.34);rails.setMatrixAt(i,matrix);}rails.castShadow=true;rails.receiveShadow=true;root.add(rails);
 const panels=new T.InstancedMesh(new T.BoxGeometry(.025,.712,.66),bronze,2);panels.name='two_broad_panel_legs';for(let i=0;i<2;i++){matrix.makeTranslation(i?-.48:.48,.356,0);panels.setMatrixAt(i,matrix);}panels.castShadow=true;panels.receiveShadow=true;root.add(panels);
 return root;
}
