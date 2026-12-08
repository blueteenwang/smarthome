// A bounded, local navigation graph. `clear` owns the room/body/model geometry
// authority; this module never invents passages or crosses room boundaries.
export function createWaypointNavigation({points,start,clear,maxNodes=1600,maxWaypoints=6}={}) {
  const empty={waypoints:[],pathTo:()=>null,pathToPoint:()=>null,canReach:()=>false};
  if(!Array.isArray(points)||!points.length||!start||typeof clear!=='function'||!clear(start))return empty;
  const xs=points.map(p=>p.x),zs=points.map(p=>p.z),minX=Math.min(...xs),minZ=Math.min(...zs),width=Math.max(...xs)-minX,depth=Math.max(...zs)-minZ;
  if(![minX,minZ,width,depth].every(Number.isFinite)||width<=0||depth<=0)return empty;
  const spacing=Math.max(.25,Math.sqrt(width*depth/Math.max(16,Math.min(1600,maxNodes))));
  const nx=Math.min(1600,Math.max(1,Math.floor(width/spacing))),nz=Math.min(1600,Math.max(1,Math.floor(depth/spacing))),nodes=new Map();
  const line=(a,b)=>{const n=Math.max(1,Math.ceil(Math.hypot(a.x-b.x,a.z-b.z)/.05));if(n>2000)return false;for(let i=0;i<=n;i++)if(!clear({x:a.x+(b.x-a.x)*i/n,z:a.z+(b.z-a.z)*i/n}))return false;return true;};
  let count=0;for(let x=0;x<nx&&count<1600;x++)for(let z=0;z<nz&&count<1600;z++){count++;const p={x:minX+(x+.5)*width/nx,z:minZ+(z+.5)*depth/nz};if(clear(p))nodes.set(x+','+z,{...p,key:x+','+z,xIndex:x,zIndex:z,edges:[]});}
  for(const node of nodes.values())for(const [dx,dz]of [[1,0],[0,1]]){const other=nodes.get((node.xIndex+dx)+','+(node.zIndex+dz));if(other&&line(node,other)){node.edges.push(other.key);other.edges.push(node.key);}}
  const seeds=p=>[...nodes.values()].filter(n=>Math.hypot(n.x-p.x,n.z-p.z)<=spacing*2.5).sort((a,b)=>Math.hypot(a.x-p.x,a.z-p.z)-Math.hypot(b.x-p.x,b.z-p.z)).slice(0,12).filter(n=>line(p,n));
  const walk=p=>{const parents=new Map(),queue=[];for(const node of seeds(p)){parents.set(node.key,null);queue.push(node.key);}for(let i=0;i<queue.length;i++)for(const key of nodes.get(queue[i]).edges)if(!parents.has(key)){parents.set(key,queue[i]);queue.push(key);}return parents;};
  const reachable=walk(start),candidates=[...reachable.keys()].map(k=>nodes.get(k)).filter(p=>Math.hypot(p.x-start.x,p.z-start.z)>=.45),selected=[];
  // Spread the small set over reachable floor, deterministically, rather than
  // placing redundant targets beside each other or behind disconnected furniture.
  while(selected.length<Math.min(6,Math.max(0,maxWaypoints))&&candidates.length){let best=-1,score=-1;for(let i=0;i<candidates.length;i++){const p=candidates[i],distance=Math.min(...[start,...selected].map(q=>Math.hypot(p.x-q.x,p.z-q.z)));if(distance>score){score=distance;best=i;}}if(score<.45)break;selected.push(candidates.splice(best,1)[0]);}
  const waypoints=selected.map(p=>({id:'floor:'+p.key,point:{x:p.x,z:p.z}}));
  function pathToPoint(from,target){
    if(!target||![target.x,target.z].every(Number.isFinite)||!clear(from)||!clear(target))return null;
    if(line(from,target))return [{x:target.x,z:target.z}];
    const parents=walk(from),last=seeds(target).find(node=>parents.has(node.key));if(!last)return null;
    const path=[];let key=last.key;
    while(key!==null){const node=nodes.get(key);path.push({x:node.x,z:node.z});key=parents.get(key);}path.reverse();path.push({x:target.x,z:target.z});
    const result=[];let at=from,index=0;while(index<path.length){let next=index;while(next+1<path.length&&line(at,path[next+1]))next++;result.push(path[next]);at=path[next];index=next+1;}return result;
  }
  return {waypoints,pathToPoint,canReach(point){return Boolean(point&&[point.x,point.z].every(Number.isFinite)&&clear(point)&&(line(start,point)||seeds(point).some(node=>reachable.has(node.key))));},
    pathTo(from,id){const target=selected.find(n=>'floor:'+n.key===id);return target?pathToPoint(from,target):null;}};
}
