// Copies and pastes between the three running apps with the real Ctrl+C and Ctrl+V.
// First: `npx vite preview --port 4198` in apps/VectorForge, `--port 4199` in apps/MotionForge (both built), and SurfacePaint's server on
// port 7420 (SURFACEPAINT_ROOT=apps/SurfacePaint spserver). Then: CHROME=/path/to/chrome node tests/e2e-exchange.mjs
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(join(root, 'apps/MotionForge/package.json')), puppeteer = (await import(req.resolve('puppeteer-core'))).default;
import { readFileSync } from 'node:fs';
const b=await puppeteer.launch({executablePath:process.env.CHROME,headless:true,protocolTimeout:300000,args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
for(const o of['http://localhost:4198','http://localhost:4199','http://127.0.0.1:7420'])await b.defaultBrowserContext().overridePermissions(o,['clipboard-read','clipboard-write','clipboard-sanitized-write']);
const errs=[];let bad=0;const check=(n,ok,x='')=>{if(!ok)bad++;console.log((ok?'PASS ':'FAIL ')+n,x)};
const open=async(u,n)=>{const p=await b.newPage();await p.setViewport({width:1400,height:850});p.on('pageerror',e=>errs.push(n+': '+e.message.slice(0,200)));await p.goto(u,{waitUntil:'domcontentloaded'});return p};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const key=async(p,k,m='Control')=>{await p.bringToFront();await p.keyboard.down(m);await p.keyboard.press(k);await p.keyboard.up(m);await wait(900)};
// copied only once the clipboard holds something else (software 3D can keep SurfacePaint busy for a while)
const clip=p=>p.evaluate(()=>navigator.clipboard.readText().catch(()=>''));
const copy=async p=>{await p.bringToFront();const was=await clip(p);await key(p,'c');for(let i=0;i<240&&await clip(p)===was;i++)await wait(500);await wait(300)};
const vf=await open('http://localhost:4198/','vf');await vf.waitForFunction(()=>window.vectorforge);await wait(1500);
const mf=await open('http://localhost:4199/','mf');await mf.waitForFunction(()=>window.MF?.CMDS);
// --- VF drawing → MF
const vdoc=JSON.parse(readFileSync(join(root, 'apps/MotionForge/tests/fixtures/sample.vforge'),'utf8'));
await vf.evaluate(d=>{const a=window.vectorforge;a.docs.switchTo?.(a.docs.index);a.store.load(d);},vdoc);await wait(500);
await vf.evaluate(()=>{document.activeElement?.blur?.();const a=window.vectorforge;a.store.setSelection([Object.values(a.store.doc.nodes).find(n=>n.name==='Chamfer rect').id,Object.values(a.store.doc.nodes).find(n=>n.name==='Cut').id,Object.values(a.store.doc.nodes).find(n=>n.name==='Hello').id])});
await key(vf,'c');
await mf.bringToFront();await mf.evaluate(()=>{MF.loadDemo('spinner');MF.P.w=800;MF.P.h=600;});await wait(600);await mf.evaluate(()=>document.activeElement?.blur?.());
const n0=await mf.evaluate(()=>MF.P.layers.length);await key(mf,'v');
let L=await mf.evaluate(()=>MF.P.layers.map(l=>({n:l.name,t:l.type,k:l.kind,fill:l.props.fill?.v.type,st:l.strokes?.length,vf:l.vforge?.node.type})));
check('VF → MF: objects come as layers with their gradients and extra strokes',L.length===n0+3&&L.some(l=>l.n==='Chamfer rect'&&l.k==='rect'&&l.fill==='linear'&&l.st===1)&&L.some(l=>l.n==='Hello'&&l.t==='text'),JSON.stringify(L.slice(0,3)));
// animate one, copy all three, back to VF
await mf.evaluate(()=>{const c=MF.P.layers.find(l=>l.name==='Cut');c.props.rotation.k=[{id:'a',t:0,v:0,e:[.3,0,.7,1]},{id:'b',t:1,v:90,e:[.3,0,.7,1]}];const ids=['Cut','Chamfer rect','Hello'].map(n=>MF.P.layers.find(l=>l.name===n).id);MF.S.sel=ids[0];MF.S.selSet=new Set(ids);MF.S.selKeys.clear()});
await key(mf,'c');
await vf.evaluate(()=>{const a=window.vectorforge;a.store.setSelection([]);window._n=new Set(Object.keys(a.store.doc.nodes))});await key(vf,'v');
let V=await vf.evaluate(()=>{const a=window.vectorforge;return Object.values(a.store.doc.nodes).filter(n=>!window._n.has(n.id)).map(n=>({id:n.id,n:n.name,t:n.type,op:n.op,kids:n.children?.length,fill:n.style.fill.type,strokes:n.style.strokes?.length,k:!!n.data?.motionforge}))});
check('MF → VF: the boolean is a live boolean again, text is text',V.some(n=>n.n==='Cut'&&n.t==='boolean'&&n.kids===2&&n.k)&&V.some(n=>n.n==='Hello'&&n.t==='text')&&V.some(n=>n.n==='Chamfer rect'&&n.t==='rect'&&n.strokes===1),JSON.stringify(V));
// change a color and move in VF, back to MF: keyframes live on
await vf.evaluate(id=>{const a=window.vectorforge,s=a.store,n=s.get(id);n.style.fill={type:'solid',color:'#ff0066',alpha:1};n.transform.x+=10;s.update(id,{},true);s.commit('x');s.setSelection([id]);document.activeElement?.blur?.()},V.find(n=>n.n==='Cut').id);
await key(vf,'c');const before=await mf.evaluate(()=>{const c=MF.P.layers.find(l=>l.name==='Cut');window._ids=new Set(MF.P.layers.map(l=>l.id));return c.props.position.v});
await mf.evaluate(()=>document.activeElement?.blur?.());await key(mf,'v');
const C=await mf.evaluate(()=>MF.P.layers.filter(l=>!window._ids.has(l.id)).map(l=>({n:l.name,col:l.props.fill.v.color,keys:l.props.rotation.k?.map(k=>[k.t,k.v]),pos:l.props.position.v})));
check('VF → MF: the edited object keeps its animation and takes the new color',C.length===1&&C[0].keys?.length===2&&C[0].keys[1][1]===90&&C[0].col[0]===255&&C[0].col[2]===102,JSON.stringify(C)+' was '+before);
// --- SP
const sp=await open('http://127.0.0.1:7420/','sp');// an autosave left by an earlier run: SurfacePaint asks about it before it starts
for(let i=0;i<60&&!await sp.evaluate(()=>!!window.__sp?.library?.index);i++){await sp.evaluate(()=>[...document.querySelectorAll('.modal-back button')].find(x=>x.textContent.trim()==='Discard it')?.click());await wait(1000)};await wait(1500);
await sp.evaluate(async()=>{const b=await(await fetch('/lib/Presets/Sample%20Projects/Suzanne.sfp')).blob();window._sz=b.size});
console.log('sample size',await sp.evaluate(()=>window._sz),await sp.evaluate(()=>Object.keys(__sp.Proj).join(' ')));
await sp.evaluate(async()=>{const b=await(await fetch('/lib/Presets/Sample%20Projects/Suzanne.sfp')).blob();await __sp.Proj.openProjectBlob(b,null)});await wait(3000);
await vf.evaluate(()=>{const a=window.vectorforge;a.store.setSelection([Object.values(a.store.doc.nodes).find(n=>n.name==='Chamfer rect').id])});await key(vf,'c');
await sp.bringToFront();await sp.evaluate(()=>{__sp.C.setTool('decal');document.activeElement?.blur?.()});await wait(500);await key(sp,'v');await sp.waitForFunction(()=>__sp.DEC.def.src.svg,{timeout:240000}).catch(()=>0);await wait(800);
let D=await sp.evaluate(()=>{const s=__sp.DEC.sel?.src||__sp.DEC.def.src;return{kind:s.kind,svg:s.svg?.text.length,url:!!s.url,bundle:/vectorforge-clip/.test(s.svg?.text||''),tool:__sp.S.tool,toast:[...document.querySelectorAll('.toast')].map(x=>x.textContent).slice(-1)}});
check('VF → SP: pasted as a vector decal that keeps its objects',D.kind==='image'&&D.url&&D.bundle,JSON.stringify(D));
// place it, swap a color, copy, paste to VF
await sp.mouse.click(500,400);await sp.waitForFunction(()=>__sp.DEC.sel,{timeout:40000}).catch(()=>0);await wait(3000);
const pl=await sp.evaluate(async()=>{const d=__sp.DEC.sel;if(!d)return null;const c=[...d.src.svg.text.matchAll(/stop-color="(#\w+)"/g)].map(m=>m[1].toLowerCase())[0];await __sp.C.setSvgColor(d,c,'#00ff88');document.activeElement?.blur?.();return{name:d.name,c}});
check('SP: the pasted drawing is placed on the model',!!pl,JSON.stringify(pl));

if(pl){await copy(sp);await vf.evaluate(()=>{const a=window.vectorforge;a.store.setSelection([]);window._n=new Set(Object.keys(a.store.doc.nodes));document.activeElement?.blur?.()});await key(vf,'v');
V=await vf.evaluate(()=>Object.values(window.vectorforge.store.doc.nodes).filter(n=>!window._n.has(n.id)).map(n=>({n:n.name,t:n.type,stops:n.style.fill.stops?.map(s=>s.color),strokes:n.style.strokes?.length,cs:n.cornerStyle})));
check('SP → VF: the same object with the swapped color',V.length===1&&V[0].t==='rect'&&V[0].stops.includes('#00ff88')&&V[0].strokes===1,JSON.stringify(V));}
// text decal → VF and back
await sp.evaluate(()=>{const{DEC}=__sp;const d=DEC.sel;d.src={kind:'text',text:{text:'FORGE',font:'Arial',bold:true,italic:false,color:'#ffcc00',outline:.4,outlineColor:'#102030',spacing:.5,lineHeight:1.1,align:'center',arc:0,shadow:{on:true,color:'#000000',dist:.4,angle:45,blur:.3,opacity:.6}}};d.name='FORGE';document.activeElement?.blur?.()});
await copy(sp);await vf.evaluate(()=>{const a=window.vectorforge;a.store.setSelection([]);window._n=new Set(Object.keys(a.store.doc.nodes))});await key(vf,'v');
const T=await vf.evaluate(()=>{const a=window.vectorforge;const n=Object.values(a.store.doc.nodes).find(n=>!window._n.has(n.id));if(!n)return null;const r={t:n.type,text:n.text,stroke:n.style.strokeWidth,po:n.style.paintOrder,fx:n.style.strokeFx?.map(f=>f.kind)};a.store.update(n.id,{text:'STUDIO'});a.store.commit('t');a.store.setSelection([n.id]);return r});
check('SP → VF: a text decal is text with its outline and shadow',T?.t==='text'&&T.text==='FORGE'&&T.stroke>5&&T.po==='stroke'&&T.fx?.[0]==='shadow',JSON.stringify(T));
await key(vf,'c');await key(sp,'v');await sp.waitForFunction(()=>__sp.DEC.sel?.src.text?.text==='STUDIO',{timeout:30000}).catch(()=>0);
const T2=await sp.evaluate(()=>{const s=__sp.DEC.sel.src;return{k:s.kind,t:s.text}});
check('VF → SP: the edited text is a text decal again, nothing else changed',T2.k==='text'&&T2.t.text==='STUDIO'&&T2.t.outline===.4&&T2.t.shadow?.dist===.4&&T2.t.font==='Arial',JSON.stringify(T2));
// animated layer from MF as decal
await mf.evaluate(()=>{MF.loadDemo('dial')});await wait(500);await mf.evaluate(()=>{MF.runCmd('layer.selectAll');MF.S.selSet=new Set(MF.P.layers.map(l=>l.id));MF.S.sel=MF.P.layers[0].id;MF.S.selKeys.clear();document.activeElement?.blur?.()});await key(mf,'c');
await sp.evaluate(()=>document.activeElement?.blur?.());await key(sp,'v');await sp.waitForFunction(()=>__sp.DEC.sel?.src.svg,{timeout:40000}).catch(()=>0);await wait(2500);
check('MF → SP: an animation’s frame as a decal',await sp.evaluate(()=>{const s=__sp.DEC.sel.src;return s.kind==='image'&&!!s.svg&&!!s.url}));

// layers still copy and paste in SP
const ln=await sp.evaluate(()=>{__sp.C.selectDecal?.(null);__sp.DEC.sel=null;__sp.C.setTool('brush');document.activeElement?.blur?.();return __sp.S.layers.length});await key(sp,'c');await key(sp,'v');await sp.waitForFunction(n=>__sp.S.layers.length>n,{timeout:30000},ln).catch(()=>0);
const ln2=await sp.evaluate(()=>__sp.S.layers.length);check('SP: copying and pasting layers works as before',ln2===ln+1,`${ln} → ${ln2}`);
// .vforge file → svg
const vs=await sp.evaluate(async t=>{const f=new File([t],'sample.vforge');await __sp.C.importSvgDecal(f);const s=(__sp.DEC.sel||{src:__sp.DEC.def.src}).src;return{n:s.name,l:s.svg?.text.length}},JSON.stringify(vdoc));check('SP opens a .vforge file',vs.n==='sample'&&vs.l>1000,JSON.stringify(vs));
console.log('errors',errs);console.log(bad?bad+' FAILED':'ALL PASSED');await b.close();process.exit(bad?1:0);
