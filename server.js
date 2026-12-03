const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const gas='https://script.google.com/macros/s/AKfycbxWsqWzdzh9UaovS61RPpKFWEjgtawJJ2DVjqLyAFx-inJw6AMmH2kfI6AzWGnjHjvN0w/exec';
const config=path.join(__dirname,'accesos.local.json');
if(!fs.existsSync(config))fs.writeFileSync(config,JSON.stringify({administracion:crypto.randomBytes(12).toString('base64url'),trafico:crypto.randomBytes(12).toString('base64url')},null,2));
const keys=JSON.parse(fs.readFileSync(config,'utf8')),sessions=new Map(),attempts=new Map();
if(!keys.administracion||!keys.trafico||keys.administracion===keys.trafico)throw Error('Configurar dos claves distintas');
const equal=(a,b)=>crypto.timingSafeEqual(crypto.createHash('sha256').update(a).digest(),crypto.createHash('sha256').update(b).digest());
function send(res,status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));}
async function body(req){let text='';for await(const chunk of req){text+=chunk;if(Buffer.byteLength(text)>1048576)throw Error('Solicitud demasiado grande');}return JSON.parse(text);}
const server=http.createServer(async(req,res)=>{
res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');res.setHeader('X-Content-Type-Options','nosniff');
if(!['127.0.0.1:8080','localhost:8080'].includes(req.headers.host))return send(res,403,{error:'Host no permitido'});
if(req.method==='POST'&&req.headers.origin!=='http://'+req.headers.host)return send(res,403,{error:'Origen no permitido'});
const url=new URL(req.url,'http://'+req.headers.host),token=/(?:^|;\s*)simulador=([a-f0-9]+)/.exec(req.headers.cookie||'')?.[1];
let current=sessions.get(token);if(current&&current.expires<Date.now()){sessions.delete(token);current=null;}
try{
if(url.pathname==='/api/login'&&req.method==='POST'){
const recent=(attempts.get(req.socket.remoteAddress)||[]).filter(t=>t>Date.now()-60000);if(recent.length>=10)return send(res,429,{error:'EsperÃ¡ un minuto antes de volver a intentar.'});recent.push(Date.now());attempts.set(req.socket.remoteAddress,recent);
const input=await body(req),role=Object.keys(keys).find(r=>typeof input.clave==='string'&&equal(input.clave,keys[r]));if(!role)return send(res,401,{error:'Clave incorrecta.'});
const id=crypto.randomBytes(32).toString('hex');sessions.set(id,{role,expires:Date.now()+28800000});res.setHeader('Set-Cookie',`simulador=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800`);return send(res,200,{role});}
if(url.pathname==='/api/logout'&&req.method==='POST'){sessions.delete(token);res.setHeader('Set-Cookie','simulador=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');return send(res,200,{ok:true});}
if(url.pathname==='/api/session'&&req.method==='GET')return send(res,200,{role:current?.role||null});
if(url.pathname==='/api/calcular'&&req.method==='POST'){
if(!current)return send(res,401,{error:'La sesiÃ³n terminÃ³. VolvÃ© a ingresar con tu clave.'});const payload=await body(req);let response;
// No repetir automÃ¡ticamente un POST: no se verificaron los efectos del GAS remoto.
try{response=await fetch(gas,{method:'POST',headers:{'Content-Type':'text/plain;charset=UTF-8'},body:JSON.stringify(payload),redirect:'follow',signal:AbortSignal.timeout(65000)});}catch(e){return send(res,502,{error:e.name==='TimeoutError'?'Google Script tardÃ³ mÃ¡s de 65 segundos. EsperÃ¡ antes de recalcular.':'No se pudo conectar con Google Script. RevisÃ¡ Internet y el acceso a script.google.com.'});}
const text=await response.text();if(!response.ok)return send(res,502,{error:`Google Script respondiÃ³ HTTP ${response.status}. ${response.status===403?'Revisar permisos del despliegue o bloqueos de la red.':'EsperÃ¡ antes de volver a calcular.'}`});
let data;try{data=JSON.parse(text);}catch{return send(res,502,{error:/accounts\.google|ServiceLogin|sign in/i.test(text)?'Google solicita iniciar sesiÃ³n. Revisar el acceso del despliegue GAS.':'Google Script devolviÃ³ una pÃ¡gina en lugar del resultado. Revisar el despliegue y sus registros.'});}
if(!data||typeof data!=='object'||Array.isArray(data)||typeof data.ok!=='boolean')return send(res,502,{error:'Google Script devolviÃ³ un formato inesperado.'});if(current.role==='trafico'&&data.ok){
const safe={};for(const key of ['ok','modoOrden','ordenOptimo','overviewPolyline','tiempoSinVuelta','kmTotal','hayCostoCompra','margenPorcentual'])safe[key]=data[key];
safe.itinerario=(data.itinerario||[]).map(p=>Object.fromEntries(['km','tiempo','tiempoMinutos','kmValor','desde','hasta','esVuelta','tienePeaje','start_location','end_location','stepPolylines'].filter(k=>k in p).map(k=>[k,p[k]])));
safe.puntosRuta=(data.puntosRuta||[]).map(p=>({lat:p.lat,lng:p.lng}));
safe.ingresosRegistrados=data.ventaTotal>0;safe.fleteCalculado=(data.costoCompraTotal-data.peajeAplicado-data.costoAyudanteAplicado)>0;safe.tienePeajes=data.peajeAplicado>0;safe.tieneAyudante=data.costoAyudanteAplicado>0;safe.cubreCostos=data.rentabilidad>0;
safe.topRanking=(data.topRanking||[]).map(p=>({transporte:p.transporte,equipo:p.equipo,margen:p.margen,cubreCostos:p.rentabilidad>0}));
return send(res,200,safe);}
return send(res,200,data);}
if(url.pathname==='/app'&&!current){res.writeHead(302,{Location:'/'});return res.end();}
const routes={'/':'index.html','/index.html':'index.html','/app':current?.role==='administracion'?'administracion.html':'Trafico4.html','/shared.js':'shared.js'};
const file=routes[url.pathname];if(!file||!['GET','HEAD'].includes(req.method))return send(res,404,{error:'No encontrado'});
const data=await fs.promises.readFile(path.join(__dirname,'public',file));res.writeHead(200,{'Content-Type':file.endsWith('.js')?'application/javascript; charset=utf-8':'text/html; charset=utf-8'});res.end(req.method==='HEAD'?undefined:data);
}catch{send(res,400,{error:'No se pudo procesar la solicitud.'});}});
server.on('error',e=>{console.error(e.message);process.exit(1)});server.listen(8080,'127.0.0.1',()=>console.log('Abrir http://127.0.0.1:8080. Claves en accesos.local.json'));
