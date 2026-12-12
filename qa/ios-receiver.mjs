import { readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createServer as httpsServer } from 'node:https';
import { createServer } from '../server/index.mjs';
import { createDeviceStore } from '../server/devices.mjs';
import { newIdentity, openRequest, sealResponse } from '../server/crypto.mjs';
import { join } from 'node:path';
const container = process.env.QA_CONTAINER;
process.chdir(process.env.QA_WORK);
const devices=createDeviceStore();
const admin=randomBytes(32).toString('hex');
const identity=newIdentity();
const backend=createServer({token:admin, devices, providerEnv:{}, cloudUrl:'', dataDirectory:'.qa-state'});
await new Promise(r=>backend.listen(0,'127.0.0.1',r));
const backendURL='http://127.0.0.1:'+backend.address().port;
async function request(path,method,body,token){
  const res=await fetch(backendURL+path,{method,headers:{'content-type':'application/json',authorization:'Bearer '+token},
    body:body===undefined?undefined:JSON.stringify(body)});
  return {status:res.status,body:await res.json()};
}
const allowed = new Set(['/api/pair','/api/status','/api/desktop/delivery','/api/desktop/send']);
const relay=httpsServer({cert:readFileSync('qa-cert.pem'),key:readFileSync('qa-key.pem')},async (req,res)=>{
  try{
    if(req.url!='/room/'+identity.room+'/request')throw Error();
    let data='';for await(const chunk of req)data+=chunk;
    const envelope=JSON.parse(data);
    const {key,request:msg}=openRequest(identity.privateKey,envelope);
    if(!allowed.has(msg.path.split('?')[0]))throw Error();
    const value=await request(msg.path,msg.method,msg.body,msg.token);
    if(msg.path==='/api/pair' && value.status===200)value.body.name='TypeBridge Studio';
    res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(sealResponse(key,envelope.id,value)));
  }catch{res.writeHead(400);res.end('{}')}
});
await new Promise(r=>relay.listen(0,'127.0.0.1',r));
const origin='https://localhost:'+relay.address().port;
const invite=devices.invite();
const qr={v:1,relay:origin,room:identity.room,publicKey:identity.publicKey,invite:invite.invite,expiresAt:invite.expiresAt};
writeFileSync(join(container,'tmp','typebridge-qa-invite.json'),JSON.stringify(qr),{mode:0o600});
const clientId='qa-desktop-receiver';
let inserted=false;
async function tick(){
  const poll=await request('/api/desktop/poll','POST',{clientId,name:'TypeBridge Studio',paused:false},admin);
  for(const job of poll.body.jobs||[]){
    if(job.text!=='Synthetic iPhone delivery check')continue;
    if(inserted){console.error('duplicate delivery');process.exit(2)}
    inserted=true;
    await request('/api/desktop/ack','POST',{clientId,id:job.id,state:'inserted'},admin);
    console.log('Synthetic receiver acknowledged exactly one insertion');
  }
}
await tick();
const timer=setInterval(()=>tick().catch(()=>{}),200);
setTimeout(()=>{clearInterval(timer);backend.close();relay.close();},240000).unref();
