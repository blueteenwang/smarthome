const { randomUUID } = require('node:crypto');
function addSpace(rooms, name) {
  if(typeof name!=='string'||!name.trim()||name.trim().length>40)throw Error('空间名称需1–40个字符');
  const normalized=name.trim();if(rooms.some(room=>room.name===normalized))throw Error('空间名称已存在');
  if(rooms.length>=100)throw Error('空间数量已达上限');
  return [...rooms,{id:randomUUID(),name:normalized}];
}
function publicSpaces(rooms){return rooms.map(room=>({id:room.name,registryId:room.id,name:room.name}))}
module.exports={addSpace,publicSpaces};
