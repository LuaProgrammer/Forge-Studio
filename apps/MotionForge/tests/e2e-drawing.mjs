// Exports every demo as a drawing, compares it with MotionForge's own picture, then pastes it back.
// Usage: npm run build && npx vite preview --port 4199, then CHROME=/path/to/chrome node tests/e2e-drawing.mjs
import puppeteer from 'puppeteer-core';

const b=await puppeteer.launch({executablePath:process.env.CHROME,headless:true,args:['--no-sandbox']}); const pg=await b.newPage(); await pg.setViewport({width:1400,height:850});
const errs=[]; pg.on('pageerror',e=>errs.push(e.message)); pg.on('console',m=>m.type()==='error'&&errs.push(m.text()));
await pg.goto('http://localhost:4199/',{waitUntil:'networkidle0'}); await pg.waitForFunction(()=>window.MF?.CMDS);
const lib=`window.cmp=async(svg,t)=>{const P=MF.P,S=2,w=P.w,h=P.h;const A=MF.renderFrameCanvas(t);const c=document.createElement('canvas');c.width=w;c.height=h;const x=c.getContext('2d');const im=new Image();im.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);await im.decode();x.drawImage(im,0,0,w,h);const a=document.createElement('canvas');a.width=w;a.height=h;const ax=a.getContext('2d');ax.drawImage(A,0,0,w,h);const p=ax.getImageData(0,0,w,h).data,q=x.getImageData(0,0,w,h).data;let bad=0,ink=0;for(let i=0;i<p.length;i+=4){const al=Math.max(p[i+3],q[i+3]);if(al>8)ink++;let d=Math.abs(p[i+3]-q[i+3]);for(let k=0;k<3;k++)d=Math.max(d,Math.abs(p[i+k]*p[i+3]-q[i+k]*q[i+3])/255);if(d>40)bad++}return{bad:+(100*bad/Math.max(1,ink)).toFixed(2),ink,a:a.toDataURL(),b:c.toDataURL()}}`;
await pg.evaluate(lib);
for(const d of ['star','dial','spinner','bar','type']){ const r=await pg.evaluate(async d=>{MF.loadDemo(d);await new Promise(r=>setTimeout(r,400));const out=[];const t=MF.P.duration*0.4;MF.S.t=t;const{doc,notes}=MF.Drawing.compositionToDocument(t);const svg=MF.Drawing.documentSvg(doc);const c=await cmp(svg,t);
 // round trip: everything copied, pasted in a new composition of the same size
 const n=MF.P.layers.length, frames=[0,.25,.5,.75].map(u=>MF.renderFrameCanvas(u*MF.P.duration).toDataURL());
 MF.runCmd('layer.selectAll');MF.S.selSet=new Set(MF.P.layers.map(l=>l.id));MF.S.sel=MF.P.layers[0].id;const sd=MF.Drawing.selectionDrawing();const b=MF.Drawing.extractBundle(sd.svg);const before=JSON.stringify(MF.P.layers.map(l=>[l.type,l.name,Object.values(l.props).reduce((a,p)=>a+(p.k?.length||0),0)]));
 MF.P.layers.length=0;MF.S.selSet=new Set();MF.S.sel=null;await MF.Drawing.pasteDrawing(b);
 const after=JSON.stringify(MF.P.layers.map(l=>[l.type,l.name,Object.values(l.props).reduce((a,p)=>a+(p.k?.length||0),0)]));
 const same=[0,.25,.5,.75].map((u,i)=>MF.renderFrameCanvas(u*MF.P.duration).toDataURL()===frames[i]);
 return{notes,bad:c.bad,ink:c.ink,a:c.a,b:c.b,n,m:MF.P.layers.length,same,list:before===after||[before,after],kb:(sd.svg.length/1024)|0}},d);  delete r.a;delete r.b;console.log(d,JSON.stringify(r).slice(0,900)); }
console.log('errors',errs.slice(0,6)); await b.close();
