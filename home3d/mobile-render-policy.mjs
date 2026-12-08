/** Renderer-only presentation policy. No DOM, timers, observations or controls. */
export function mobileRenderPolicy({phone=false}={}){
 const mobile=phone===true;
 return Object.freeze({antialias:true,floorCastShadow:!mobile,floorReceiveShadow:true,reuseShadowDuringNavigation:mobile});
}
/** Keep dirty state caller-owned. A false result must never consume it. */
export function shouldRefreshShadow({phone=false,navigating=false,hasCache=false,dirty=false}={}){
 if(dirty!==true)return false;
 if(phone===true&&navigating===true&&hasCache===true)return false;
 return true;
}
