// Module dependency metrics for apps/web/src: file-level cycles, layer-boundary violations, fan-in/out.
const fs=require('fs'),path=require('path');
const root=process.argv[2];
const files=[];(function walk(d){for(const f of fs.readdirSync(d)){const p=path.join(d,f);if(fs.statSync(p).isDirectory())walk(p);else if(/\.(ts|tsx)$/.test(f)&&!/\.test\.|\.d\.ts$/.test(f))files.push(p);}})(root);
const g={};
for(const f of files){const src=fs.readFileSync(f,'utf8');const deps=[];for(const m of src.matchAll(/from '(\.[^']+)'/g)){let t=path.resolve(path.dirname(f),m[1]);for(const ext of ['.ts','.tsx','/index.ts','']){if(files.includes(t+ext)){deps.push(t+ext);break;}}}g[f]=deps;}
const rel=(f)=>path.relative(root,f);
const layer=(f)=>rel(f).split(path.sep)[0].replace(/\.tsx?$/,'');
// allowed: lower index may not import higher index. order: data/domain(core) < lib < state < theme < components < App/main
const rank={data:0,domain:0,wasm:0,lib:1,theme:1,state:2,components:3,App:4,main:4};
const violations=[];for(const [f,ds] of Object.entries(g))for(const d of ds){if(rank[layer(d)]>rank[layer(f)])violations.push(`${rel(f)} -> ${rel(d)}`);}
// cycles (Tarjan SCC)
let idx=0;const st=[],on=new Set(),I={},L={},sccs=[];
function sc(v){I[v]=L[v]=idx++;st.push(v);on.add(v);for(const w of g[v]){if(I[w]===undefined){sc(w);L[v]=Math.min(L[v],L[w]);}else if(on.has(w))L[v]=Math.min(L[v],I[w]);}if(L[v]===I[v]){const c=[];let w;do{w=st.pop();on.delete(w);c.push(rel(w));}while(w!==v);if(c.length>1)sccs.push(c);}}
for(const v of Object.keys(g))if(I[v]===undefined)sc(v);
const fanIn={};for(const ds of Object.values(g))for(const d of ds)fanIn[rel(d)]=(fanIn[rel(d)]||0)+1;
const edges=Object.values(g).reduce((s,d)=>s+d.length,0);
console.log(JSON.stringify({modules:files.length,edges,cycles:sccs,layerViolations:violations,topFanOut:Object.entries(g).map(([f,d])=>[rel(f),d.length]).sort((a,b)=>b[1]-a[1]).slice(0,6),topFanIn:Object.entries(fanIn).sort((a,b)=>b[1]-a[1]).slice(0,6)},null,1));
