import test from 'node:test';
import assert from 'node:assert/strict';
import { InspectorToggle, visibleWorkspaceRects } from '../home3d/workspace-panels.mjs';

function fixture() {
  const document = {
    activeElement: null,
    defaultView: { getComputedStyle: node => node.style },
    createElement: () => node(),
  };
  function node(rect = { left: 0, top: 0, right: 10, bottom: 10, width: 10, height: 10 }) {
    return {
      ownerDocument: document, parentElement: null, hidden: false, style: {}, children: [], attributes: {},
      setAttribute(name, value) { this.attributes[name] = value; },
      append(child) { this.children.push(child); child.parentElement = this; },
      before(child) {
        const parent = this.parentElement;
        parent.children.splice(parent.children.indexOf(this), 0, child);
        child.parentElement = parent;
      },
      focus() { document.activeElement = this; },
      getBoundingClientRect() { return rect; },
    };
  }
  const host = node({ left: 100, top: 50, right: 700, bottom: 450, width: 600, height: 400 });
  const panel = node(), header = node(), closeButton = node();
  host.append(panel); panel.append(header); header.append(closeButton);
  return { document, node, host, panel, header, closeButton };
}

test('folding preserves editor inputs and restores keyboard focus without touching close', () => {
  const f = fixture();
  const input = f.node(); input.value = '尚未提交的输入'; f.panel.append(input);
  const close = () => {}; f.closeButton.onclick = close;
  const toggle = new InspectorToggle(f);
  toggle.sync({ type: 'device', id: 'light.example' });
  toggle.foldButton.onclick();
  assert.equal(f.panel.hidden, true);
  assert.equal(toggle.restoreButton.hidden, false);
  assert.equal(f.document.activeElement, toggle.restoreButton);
  assert.equal(input.value, '尚未提交的输入');
  assert.equal(f.panel.children[1], input);
  assert.equal(f.closeButton.onclick, close);
  assert.equal(f.header.children[0], toggle.foldButton);
  toggle.restoreButton.onclick();
  assert.equal(f.panel.hidden, false);
  assert.equal(toggle.restoreButton.hidden, true);
  assert.equal(f.document.activeElement, toggle.foldButton);
});

test('same-object redraw stays folded; selection change and clear reset folding', () => {
  const f = fixture(), toggle = new InspectorToggle(f);
  toggle.sync({ type: 'device', id: 'light.example' }); toggle.fold();
  f.panel.hidden = false;
  toggle.sync({ type: 'device', id: 'light.example' });
  assert.equal(f.panel.hidden, true);
  assert.equal(toggle.collapsed, true);
  toggle.sync({ type: 'room', id: 'light.example' });
  assert.equal(f.panel.hidden, false);
  assert.equal(toggle.collapsed, false);
  toggle.fold(); toggle.sync(null);
  assert.equal(f.panel.hidden, true);
  assert.equal(toggle.restoreButton.hidden, true);
  assert.equal(toggle.collapsed, false);
  toggle.restore();
  assert.equal(f.panel.hidden, true);
});

test('workspace rectangles exclude hidden chrome and expose only local geometry', () => {
  const f = fixture();
  const visible = f.node({ left: 120, top: 80, right: 220, bottom: 180, width: 100, height: 100 });
  visible.privateState = 'must not be returned';
  const hidden = f.node(), cssHidden = f.node(), zero = f.node({ width: 0, height: 10 });
  hidden.hidden = true; cssHidden.style.display = 'none';
  const hiddenParent = f.node(), child = f.node(); hiddenParent.hidden = true; hiddenParent.append(child);
  for (const node of [visible, hidden, cssHidden, zero, hiddenParent]) f.host.append(node);
  f.host.querySelectorAll = selector => {
    for (const required of ['.h3-panel','.h3-camera-tools','.h3-inspector-restore','.h3-toolbar','.rx-header','.hc-insights-body']) assert.ok(selector.split(',').includes(required));
    return [visible, hidden, cssHidden, zero, child];
  };
  assert.deepEqual(visibleWorkspaceRects(f.host), [{ left: 20, top: 30, right: 120, bottom: 130, width: 100, height: 100 }]);
});


test('canvas blockers include sibling tools and open detail bodies in the stage coordinate frame',()=>{
 const f=fixture(),workspace=f.node(),toolbar=f.node({left:130,top:60,right:330,bottom:104,width:200,height:44});
 workspace.classList={contains:name=>name==='h3-workspace'};workspace.append(f.host);workspace.append(toolbar);
 const details=f.node(),body=f.node({left:490,top:110,right:690,bottom:350,width:200,height:240});workspace.append(details);details.append(body);
 workspace.querySelectorAll=()=>[toolbar,body];
 assert.deepEqual(visibleWorkspaceRects(f.host),[
  {left:30,top:10,right:230,bottom:54,width:200,height:44},
  {left:390,top:60,right:590,bottom:300,width:200,height:240},
 ]);
 details.hidden=true;assert.equal(visibleWorkspaceRects(f.host).length,1);
});
test('page chrome outside the canvas does not consume a device focus target',()=>{
 const f=fixture(),workspace=f.node(),above=f.node({left:100,top:0,right:700,bottom:40,width:600,height:40});
 workspace.classList={contains:name=>name==='h3-workspace'};workspace.append(f.host);workspace.append(above);workspace.querySelectorAll=()=>[above];
 assert.deepEqual(visibleWorkspaceRects(f.host),[]);
});

test('panel size survives fold and redraw, but a new selection resets expansion without replacing inputs',()=>{
 const f=fixture(),toggle=new InspectorToggle(f),input=f.node();input.value='Synthetic unapplied';f.panel.append(input);const selection={type:'room',id:'synthetic-room',openingIndex:0};
 toggle.sync(selection);assert.equal(toggle.sizeButton.attributes['aria-expanded'],'false');toggle.sizeButton.onclick();assert.equal(f.panel.attributes['data-expanded'],'true');assert.equal(toggle.sizeButton.attributes['aria-expanded'],'true');
 toggle.fold();toggle.restore();toggle.sync({...selection});assert.equal(f.panel.attributes['data-expanded'],'true');assert.equal(input.value,'Synthetic unapplied');assert.ok(f.panel.children.includes(input));
 toggle.sync({...selection,openingIndex:1});assert.equal(f.panel.attributes['data-expanded'],'false');assert.equal(toggle.sizeButton.attributes['aria-expanded'],'false');assert.equal(input.value,'Synthetic unapplied');
});
