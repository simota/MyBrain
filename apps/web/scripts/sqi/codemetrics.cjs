// Function length (>150 / >300 lines), test-file coverage of modules (>50 lines), DOM-state coupling sites.
const ts=require(require.resolve('typescript',{paths:[process.argv[2]]}));const fs=require('fs'),path=require('path');
const root=path.join(process.argv[2],'src');const files=[];(function w(d){for(const f of fs.readdirSync(d)){const p=path.join(d,f);if(fs.statSync(p).isDirectory())w(p);else if(/\.(ts|tsx)$/.test(f)&&!/\.d\.ts$/.test(f))files.push(p);}})(root);
const src=files.filter(f=>!/\.test\./.test(f));const tests=files.filter(f=>/\.test\./.test(f));
const long=[];
for(const f of src){const sf=ts.createSourceFile(f,fs.readFileSync(f,'utf8'),ts.ScriptTarget.Latest,true);
 (function visit(n,depth){if((ts.isFunctionDeclaration(n)||ts.isArrowFunction(n)||ts.isFunctionExpression(n)||ts.isMethodDeclaration(n))){const a=sf.getLineAndCharacterOfPosition(n.getStart()).line,b=sf.getLineAndCharacterOfPosition(n.getEnd()).line;const len=b-a+1;const name=n.name?n.name.getText():(n.parent&&n.parent.name?n.parent.name.getText():'<anon>');if(len>150)long.push([path.relative(root,f)+':'+name,len]);}
 ts.forEachChild(n,c=>visit(c,depth+1));})(sf,0);}
const big=src.filter(f=>fs.readFileSync(f,'utf8').split('\n').length>50);
const tested=big.filter(f=>{const base=path.basename(f).replace(/\.tsx?$/,'');return tests.some(t=>path.basename(t).startsWith(base+'.'));});
let dom=0;const domSites=[];for(const f of src){const s=fs.readFileSync(f,'utf8');const m=s.match(/document\.querySelector(All)?(<[^>]*>)?\(/g);if(m&&/components\/shell|state\//.test(f)){dom+=m.length;domSites.push([path.relative(root,f),m.length]);}}
console.log(JSON.stringify({longFns:long.sort((a,b)=>b[1]-a[1]),over300:long.filter(x=>x[1]>300).length,modulesOver50:big.length,withDedicatedTest:tested.length,ratio:+(tested.length/big.length*100).toFixed(1),untested:big.filter(f=>!tested.includes(f)).map(f=>path.relative(root,f)),crossComponentDomQueries:dom,domSites},null,1));
