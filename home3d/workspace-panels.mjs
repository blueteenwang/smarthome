/** Visible workspace chrome, expressed in the host's local screen coordinates. */
export function visibleWorkspaceRects(host, cache) {
  if(cache)return cachedWorkspaceRects(host,cache);
  return measureWorkspaceRects(host);
}
function measureWorkspaceRects(host,cache) {
  if(cache)cache.measurementCount=(cache.measurementCount||0)+1;
  const origin = host.getBoundingClientRect();
  const view = host.ownerDocument.defaultView;
  const scope = host.parentElement?.classList?.contains('h3-workspace') ? host.parentElement : host;
  const selectors = '.h3-space-toolbar,.h3-space-view-menu,.h3-space-more-menu,.h3-panel,.h3-camera-tools,.h3-inspector-restore,.h3-toolbar,.rx-header,.rx-status,.hc-room-context,.hc-insights-body,.rx-extra-actions,.h3-task-feedback,.h3-popup-links,.h3-statusbar,.h3-navigation-map';
  return [...scope.querySelectorAll(selectors)]
    .filter(node => {
      // Closed <details> can retain measurable descendant rectangles even
      // though only its first summary is painted. Those hidden bodies must
      // never repel markers or move camera focus away from the room.
      if (typeof node.checkVisibility === 'function' && !node.checkVisibility({checkOpacity:true,checkVisibilityCSS:true,contentVisibilityAuto:true})) return false;
      for (let ancestor = node; ancestor; ancestor = ancestor.parentElement) {
        if (ancestor !== node && ancestor.tagName?.toLowerCase() === 'details' && !ancestor.open) {
          const summary = Array.from(ancestor.children || []).find(child => child.tagName?.toLowerCase() === 'summary');
          if (!summary || summary !== node && !summary.contains?.(node)) return false;
        }
        if (ancestor.hidden) return false;
        const style = view?.getComputedStyle(ancestor);
        if (style?.display === 'none' || style?.visibility === 'hidden' || style?.visibility === 'collapse') return false;
        if (ancestor === scope) break;
      }
      return true;
    })
    .map(node => node.getBoundingClientRect())
    .filter(rect => rect.width > 0 && rect.height > 0)
    .filter(rect => !Number.isFinite(origin.right) || !Number.isFinite(origin.bottom) ||
      rect.right > origin.left && rect.left < origin.right && rect.bottom > origin.top && rect.top < origin.bottom)
    .map(rect => ({
      left: rect.left - origin.left,
      top: rect.top - origin.top,
      right: rect.right - origin.left,
      bottom: rect.bottom - origin.top,
      width: rect.width,
      height: rect.height,
    }));
}

// Cache only screen chrome. Camera movement and moving labels do not change these rectangles.
function cachedWorkspaceRects(host,cache) {
  const view=host.ownerDocument?.defaultView;
  if(!view?.MutationObserver||!view?.ResizeObserver){cache.dispose?.();return measureWorkspaceRects(host,cache);}
  if(cache.host!==host){
    cache.dispose?.();cache.host=host;cache.dirty=true;
    const scope=host.parentElement?.classList?.contains('h3-workspace')?host.parentElement:host;
    const invalidate=()=>{cache.dirty=true;};
    const isLabel=node=>{
      const element=node?.nodeType===3?node.parentElement:node;
      return Boolean(cache.labelRoot?.contains(element)||cache.anchorRoot?.contains(element)||element?.closest?.('.h3-labels,.device-anchor-overlay,[data-navigation-map-geometry]'));
    };
    const changed=records=>{if(records.some(record=>!isLabel(record.target)))invalidate();};
    const mutation=cache.mutation=new view.MutationObserver(changed);
    mutation.observe(scope,{attributes:true,childList:true,characterData:true,subtree:true});
    const resize=cache.resize=new view.ResizeObserver(invalidate);
    resize.observe(host);if(scope!==host)resize.observe(scope);
    cache.scope=scope;cache.observed=new Set();
    cache.moving=new Map();
    const transition=event=>{
      if(isLabel(event.target))return;
      const name=event.propertyName||event.animationName||'animation';
      if(event.type==='transitionrun'||event.type==='animationstart'){
        if(!cache.moving.has(event.target))cache.moving.set(event.target,new Set());
        cache.moving.get(event.target).add(name);
      }else{
        cache.moving.get(event.target)?.delete(name);
        if(!cache.moving.get(event.target)?.size)cache.moving.delete(event.target);
      }
      invalidate();
    };
    const events=['transitionrun','transitionend','transitioncancel','animationstart','animationend','animationcancel'];
    for(const event of events)scope.addEventListener(event,transition,true);
    view.addEventListener('resize',invalidate);view.addEventListener('scroll',invalidate,true);
    view.visualViewport?.addEventListener('resize',invalidate);
    view.visualViewport?.addEventListener('scroll',invalidate);
    cache.dispose=()=>{mutation.disconnect();resize.disconnect();for(const event of events)scope.removeEventListener(event,transition,true);view.removeEventListener('resize',invalidate);view.removeEventListener('scroll',invalidate,true);view.visualViewport?.removeEventListener('resize',invalidate);view.visualViewport?.removeEventListener('scroll',invalidate);cache.host=null;cache.rects=null;cache.observed.clear();cache.moving.clear();};
    cache.flush=()=>changed(mutation.takeRecords());
  }
  cache.flush();
  for(const target of cache.moving.keys())if(target.isConnected===false)cache.moving.delete(target);
  if(cache.moving.size)cache.dirty=true;
  if(cache.dirty){
    cache.dirty=false;cache.rects=measureWorkspaceRects(host,cache);
    cache.labelRoot=cache.scope.querySelector?.('.h3-labels');
    cache.anchorRoot=cache.scope.querySelector?.('.device-anchor-overlay');
    const nodes=new Set(cache.scope.querySelectorAll('.h3-space-toolbar,.h3-space-view-menu,.h3-space-more-menu,.h3-panel,.h3-camera-tools,.h3-inspector-restore,.h3-toolbar,.rx-header,.rx-status,.hc-room-context,.hc-insights-body,.rx-extra-actions,.h3-task-feedback,.h3-popup-links,.h3-statusbar,.h3-navigation-map'));
    for(const node of cache.observed)if(!nodes.has(node))cache.resize.unobserve(node);
    for(const node of nodes)if(!cache.observed.has(node))cache.resize.observe(node);
    cache.observed=nodes;
  }
  return cache.rects;
}

/** Folding preserves the selected object's existing editor and pending inputs. */
export class InspectorToggle {
  constructor({ host, panel, closeButton }) {
    this.panel = panel;
    this.selectionKey = null;
    this.collapsed = false;
    const document = host.ownerDocument;
    this.foldButton = document.createElement('button');
    this.foldButton.type = 'button';
    this.foldButton.className = 'h3-inspector-fold';
    this.foldButton.textContent = '收起';
    this.foldButton.setAttribute('aria-label', '收起属性面板');
    this.foldButton.setAttribute('aria-expanded', 'true');
    closeButton.before(this.foldButton);
    this.expanded = false;
    this.sizeButton = document.createElement('button');
    this.sizeButton.type = 'button';
    this.sizeButton.className = 'h3-inspector-size';
    this.sizeButton.onclick = () => {this.expanded=!this.expanded;this.syncSize();};
    closeButton.before(this.sizeButton);
    this.syncSize();
    this.restoreButton = document.createElement('button');
    this.restoreButton.type = 'button';
    this.restoreButton.className = 'h3-inspector-restore';
    this.restoreButton.textContent = '展开属性';
    this.restoreButton.setAttribute('aria-label', '展开属性面板');
    this.restoreButton.setAttribute('aria-expanded', 'false');
    this.restoreButton.hidden = true;
    host.append(this.restoreButton);
    this.foldButton.onclick = () => this.fold();
    this.restoreButton.onclick = () => this.restore();
  }

  fold() {
    if (this.selectionKey === null) return;
    this.collapsed = true;
    this.panel.hidden = true;
    this.restoreButton.hidden = false;
    this.foldButton.setAttribute('aria-expanded', 'false');
    this.restoreButton.focus();
  }

  restore() {
    if (this.selectionKey === null) return;
    this.collapsed = false;
    this.panel.hidden = false;
    this.restoreButton.hidden = true;
    this.foldButton.setAttribute('aria-expanded', 'true');
    this.foldButton.focus();
  }

  syncSize() {
    this.panel.setAttribute('data-expanded',String(this.expanded));
    this.sizeButton.textContent=this.expanded?'缩小':'展开';
    this.sizeButton.setAttribute('aria-label',this.expanded?'缩小属性面板':'展开属性面板');
    this.sizeButton.setAttribute('aria-expanded',String(this.expanded));
  }

  sync(selection) {
    const key = selection ? JSON.stringify([selection.type, selection.id, Number.isInteger(selection.openingIndex)?selection.openingIndex:null]) : null;
    if(key!==this.selectionKey){this.expanded=false;this.syncSize();}
    if (key !== this.selectionKey) this.collapsed = false;
    this.selectionKey = key;
    this.panel.hidden = key === null || this.collapsed;
    this.restoreButton.hidden = key === null || !this.collapsed;
    this.foldButton.setAttribute('aria-expanded', String(!this.collapsed));
  }
}

/** A stable clear target for camera focus; it does not move an object. */
export function workspaceFocusPoint(width,height,blockedRects=[]) {
  if(![width,height].every(Number.isFinite)||width<64||height<64)return null;
  const blocked=blockedRects.filter(b=>[b.left,b.top,b.right,b.bottom].every(Number.isFinite));
  let best=null,score=-Infinity;
  for(let row=0;row<9;row++)for(let col=0;col<9;col++){
    const x=width*(col+.5)/9,y=height*(row+.5)/9;
    let clearance=Math.min(x,y,width-x,height-y);
    for(const b of blocked)clearance=Math.min(clearance,Math.hypot(Math.max(b.left-x,0,x-b.right),Math.max(b.top-y,0,y-b.bottom)));
    if(clearance<24)continue;
    const value=clearance-Math.hypot(x-width/2,y-height/2)*.12;
    if(value>score){score=value;best={x,y};}
  }
  return best;
}

// Track the content currently mounted in the body, rather than the app's next
// selection: changing selection happens before the previous body is replaced.
const inspectorSelections = new WeakMap();
const inspectorKey = selection => selection ? JSON.stringify([selection.type,selection.id,Number.isInteger(selection.openingIndex)?selection.openingIndex:null]) : null;
export function captureInspectorScroll(body) {
  return {key:inspectorSelections.get(body)??null,top:Number.isFinite(body?.scrollTop)?Math.max(0,body.scrollTop):0};
}
export function restoreInspectorScroll(body,selection,snapshot) {
  if(!body)return;
  const key=inspectorKey(selection);
  body.scrollTop=key!==null&&snapshot?.key===key&&Number.isFinite(snapshot.top)?Math.max(0,snapshot.top):0;
  inspectorSelections.set(body,key);
}

/** Cancel only inputs not yet applied to the layout draft. No layout/history IO. */
export function restorePropertyInputs(body,values) {
  if(!body||!values?.has)return 0;
  let restored=0;
  for(const input of body.querySelectorAll('[data-prop]')){
    if(!values.has(input.dataset.prop))continue;
    const value=values.get(input.dataset.prop);
    if(input.value!==value){input.value=value;restored++;}
  }
  return restored;
}
export function syncPropertyActions(body,{pending=false,busy=false}={}) {
  for(const button of body?.querySelectorAll('[data-apply-properties],[data-cancel-properties]')||[])
    button.disabled=!pending||busy;
}
