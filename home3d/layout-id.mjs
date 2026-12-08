// Layout object identifiers only; never creates credentials or authorization.
export function layoutUuid(provider=globalThis.crypto) {
  if(typeof provider?.randomUUID==='function')return provider.randomUUID();
  if(typeof provider?.getRandomValues!=='function')throw Error('当前浏览器无法生成安全标识，请使用支持安全随机数的浏览器后重试；输入已保留。');
  const bytes=new Uint8Array(16);provider.getRandomValues(bytes);
  bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
  const hex=Array.from(bytes,value=>value.toString(16).padStart(2,'0')).join('');
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}
