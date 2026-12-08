// Window height is the actual glass span above its sill. Legacy windows keep
// their original bottom and top until either measurement is explicitly edited.
export function windowOpeningMetrics(room,opening){
 const bottom=opening.sill??.8;
 return {bottom,top:opening.height!==undefined?bottom+opening.height:Math.min(room.height,2.05)};
}
