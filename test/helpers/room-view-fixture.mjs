// Minimal connected DOM model for real unavailable-view rendering and teardown.
export function roomViewElement(){
 const attributes={};return {hidden:false,inert:false,disabled:false,isConnected:true,dataset:{},style:{},children:[],textContent:'',value:'',classList:{add(){},remove(){}},
  setAttribute(key,value){attributes[key]=value},getAttribute:key=>attributes[key],removeAttribute(key){delete attributes[key]},
  querySelector(){return null},querySelectorAll(){return[]},append(...items){for(const item of items){item.isConnected=true;item.parentElement=this;}this.children.push(...items)},prepend(...items){for(const item of items){item.isConnected=true;item.parentElement=this;}this.children.unshift(...items)},
  replaceChildren(...items){for(const child of this.children)child.isConnected=false;this.children=[];this.append(...items)},remove(){this.isConnected=false;if(this.parentElement)this.parentElement.children=this.parentElement.children.filter(child=>child!==this);}};
}
export function unavailableViewDocument(t){const previous=globalThis.document;globalThis.document={hidden:false,activeElement:null,createElement:roomViewElement};t.after(()=>{globalThis.document=previous});}
