const nativeFetch=window.fetch.bind(window);
const cachedSources=new Set(["K030000442_:62", "K070000251_:1", "K070000251_:120", "K070000251_:122", "K070000251_:97", "K090000193_:91", "K1100000518:13", "K1100000518:238", "K1100000518:240", "K1100000518:244", "K1100000518:245", "K1100000518:246", "K1100000518:247", "K1100000518:31", "K1100000518:64", "K1400000231:23", "K1500000414:1", "K1500000414:109", "K1500000414:84", "K1500000414:85", "K1500000414:86", "K1500000414:95", "K2000000360:158", "K940001000_:276", "K940001000_:315", "K940001000_:319", "K940001000_:325", "K940001000_:331", "K940001000_:339"]);
const apiLocation=new URL('api/v1/',document.baseURI);
let endpoint;
async function remote(){if(!endpoint)endpoint=nativeFetch(new URL('connection.json',document.baseURI),{cache:'no-store'}).then(r=>r.json()).then(c=>{const u=new URL(c.origin);if(u.protocol!=='https:'||!u.hostname.endsWith('.trycloudflare.com'))throw Error('Invalid host');return u.origin}).catch(e=>{endpoint=undefined;throw e});return endpoint}
const remoteFail=()=>new Response(JSON.stringify({error:{code:'demo_offline',message:'Ноутбук команды временно недоступен. Сохранённый пример и его статьи можно открыть.'}}),{status:503,headers:{'content-type':'application/json'}});
window.fetch=async function(resource,options){
 const url=new URL(resource instanceof Request?resource.url:resource,document.baseURI);
 if(url.origin!==apiLocation.origin||!url.pathname.startsWith(apiLocation.pathname))return nativeFetch(resource,options);
 const req=new Request(resource instanceof Request?resource:url,options),suffix=url.pathname.slice(apiLocation.pathname.length);
 const m=/^articles\/([^/]+)(\/references)?$/.exec(suffix);
 if(req.method==='GET'&&m){const id=decodeURIComponent(m[1]);if(cachedSources.has(id)){return nativeFetch(new URL('sources/'+id.replace(':','_')+(m[2]?'-refs':'')+'.json',document.baseURI),{signal:req.signal})}}
 try{
 const origin=await remote(),body=req.method==='GET'||req.method==='HEAD'?undefined:await req.blob();
 const headers={Accept:'application/json'};if(req.headers.has('Content-Type'))headers['Content-Type']=req.headers.get('Content-Type');
 let resp=await nativeFetch(origin+'/api/v1/'+suffix+url.search,{method:req.method,body,headers,signal:req.signal,credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store'});
 if(resp.status!==202)return resp;
 const {job}=await resp.json();if(!/^\/jobs\/[a-zA-Z0-9_-]{27}$/.test(job))return remoteFail();
 for(let i=0;i<500;i++){await new Promise(r=>setTimeout(r,2000));req.signal.throwIfAborted();resp=await nativeFetch(origin+job,{cache:'no-store',signal:req.signal,credentials:'omit',referrerPolicy:'no-referrer'});if(resp.status!==202)return resp}
 return remoteFail();
 }catch(err){if(err.name==='AbortError')throw err;return remoteFail()}
};

