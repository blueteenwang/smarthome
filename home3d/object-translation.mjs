// Convert a screen arrow into a room-local floor displacement. The projection
// already includes room rotation, so moving right stays right in any view.
export function screenDirectionOffset(center, project, direction, meters) {
  const target={left:[-1,0],right:[1,0],up:[0,-1],down:[0,1]}[direction];
  if(!target||!Number.isFinite(meters)||meters<=0||meters>.1)return null;
  const p=project(center),x=project({x:center.x+.1,z:center.z}),z=project({x:center.x,z:center.z+.1});
  if(![p,x,z].every(q=>q&&Number.isFinite(q.x)&&Number.isFinite(q.y)))return null;
  const a=x.x-p.x,b=z.x-p.x,c=x.y-p.y,d=z.y-p.y,det=a*d-b*c;
  if(Math.abs(det)<1e-6)return null;
  const dx=(d*target[0]-b*target[1])/det,dz=(a*target[1]-c*target[0])/det,length=Math.hypot(dx,dz);
  return length>0?{x:dx/length*meters,z:dz/length*meters}:null;
}
