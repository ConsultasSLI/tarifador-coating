window.Simulador={
async calcular(payload){await window.coatingReady;return CoatingAPI.calcular(payload);},
mapa(map){const options={attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',maxZoom:18,referrerPolicy:'strict-origin-when-cross-origin',updateWhenIdle:true,keepBuffer:2,detectRetina:false};let switched=false,errors=0;
const layer=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',options).addTo(map);
layer.on('tileerror',()=>{if(++errors<3||switched)return;switched=true;map.removeLayer(layer);const alternate=L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png',{...options,attribution:options.attribution+' &copy; <a href="https://carto.com/attributions">CARTO</a>'}).addTo(map);let notice;
alternate.on('tileerror',()=>{if(notice)return;notice=L.control({position:'bottomleft'});notice.onAdd=()=>{const el=L.DomUtil.create('div');el.style.cssText='background:white;padding:8px;max-width:280px';el.textContent='No se pudo cargar el fondo del mapa. Revisá los permisos de la red. Las paradas siguen visibles.';return el};notice.addTo(map)});});return layer;}
};
const expectedRole = document.currentScript.dataset.role;
document.documentElement.style.visibility = 'hidden';
window.coatingReady = CoatingAPI.session().then(session => {
  if (!session) { location.replace('index.html'); throw new Error('Ingresa tu codigo.'); }
  if (session.role !== expectedRole) { location.replace(CoatingAPI.pageFor(session.role)); throw new Error('Vista no autorizada para este codigo.'); }
  document.documentElement.style.visibility = '';
  return session;
}).catch(error => {
  const showError = () => {
    document.body.replaceChildren();
    const main = document.createElement('main'); main.style.cssText='max-width:600px;margin:10vh auto;padding:24px';
    const message = document.createElement('p'); message.textContent = error.message;
    const link = document.createElement('a'); link.href='index.html'; link.textContent='Volver al acceso';
    main.append(message,link); document.body.append(main); document.documentElement.style.visibility='';
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', showError); else showError();
  throw error;
});
// Evita rechazos sin observador durante la redireccion inicial.
window.coatingReady.catch(() => {});
window.addEventListener('coating-session-expired', () => { location.replace('index.html'); });
document.addEventListener('DOMContentLoaded',()=>{
  const b=document.createElement('button');b.textContent='Cerrar sesion';b.className='cerrar-sesion';
  b.style.cssText='position:fixed;right:12px;top:12px;z-index:10000;padding:8px 12px';
  const style=document.createElement('style');style.textContent='@media print{.cerrar-sesion{display:none!important}}';document.head.append(style);
  b.onclick=async()=>{b.disabled=true;try{await CoatingAPI.logout()}catch{}finally{location.replace('index.html')}};
  document.body.append(b)
});
