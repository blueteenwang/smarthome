// Compact edit chrome reuses existing actions and their original handlers.
const primary=new Set(['addObject','edit','save','more']);
export class EditorToolbar {
  constructor({root,actions,menu,more,resolve,isEditing=()=>false}) {
    Object.assign(this,{root,actions,menu,more,resolve,isEditing});this.moves=new Map();this.active=false;this.returnFocus=false;
    const doc=root.ownerDocument;
    menu.addEventListener('click',event=>{
      const button=event.target.closest?.('button');
      if(!this.active||!button||button.disabled||!menu.contains(button))return;
      this.returnFocus=true;this.close();
      Promise.resolve().then(()=>{if(this.returnFocus&&this.active&&!doc.querySelector('dialog[open],[aria-modal="true"]')&&(doc.activeElement===button||menu.contains(doc.activeElement)))more.focus({preventScroll:true});});
    },true);
    doc.addEventListener('task-closed',()=>{
      if(this.returnFocus&&this.active&&isEditing()&&!doc.querySelector('dialog[open],[aria-modal="true"]')){this.returnFocus=false;more.focus({preventScroll:true});}
    },true);
    doc.addEventListener('pointerdown',event=>{if(!menu.contains(event.target)&&event.target!==more&&!event.target.closest?.('dialog,[aria-modal="true"]'))this.returnFocus=false;},true);
  }
  close(){this.menu.hidden=true;this.more.setAttribute('aria-expanded','false');}
  sync(edit,{preserveOpen=false}={}) {
    this.active=Boolean(edit);this.root.dataset.editorCompact=String(this.active);
    if(!this.active){
      for(const [node,marker] of this.moves)if(marker.parentNode)marker.after(node);
      if(!preserveOpen){this.close();this.returnFocus=false;}
      return;
    }
    const candidates=[...this.actions.querySelectorAll('button'),...['editCamera','editFocus','positionPick'].map(this.resolve)].filter(Boolean);
    for(const node of candidates){
      if(primary.has(node.dataset.h3)||this.menu.contains(node))continue;
      if(!this.moves.has(node)){const marker=node.ownerDocument.createComment('editor toolbar action');node.before(marker);this.moves.set(node,marker);}
      if(node.parentNode!==this.menu)this.menu.append(node);
    }
  }
}
