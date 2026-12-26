// Run against a private, disposable installation. Does not use external credentials or network.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
const install = process.argv[2];
assert(install && existsSync(join(install,'.disposable-tests')), 'Expected an isolated installation');
const fake = createServer(async(req, res)=>{
  let body = '';
  for await (const chunk of req) body += chunk;
  const request = body ? JSON.parse(body) : {};
  const json = value=> { res.writeHead(200,{'Content-Type':'application/json'}); res.end(JSON.stringify(value)); };
  if(req.headers.authorization !== 'Bearer loopback-fixture') {res.writeHead(401);res.end();return;}
  switch(req.url) {
    case '/v1/models': return json({data:[{id:'demo'}]});
    case '/v1/chat/completions':
      if(request.stream) {
        res.writeHead(200,{'Content-Type':'text/event-stream'});
        res.write('data: {"choices":[{"delta":{"content":"你好"}}]}\n\n');
        return setTimeout(()=>res.end('data: [DONE]\n\n'),25);
      }
      return json({choices:[{message:{role:'assistant',content:'你好'}}]});
    case '/v1/images/generations': return json({data:[{b64_json:'aGVsbG8='}]});
    case '/v1/embeddings': return json({data:[{index:0,embedding:[0.5,0.6]}]});
    case '/v1/systemone': return json({answers:{entry:{type:'noul',noul:0.85}}});
    case '/v1/audio/speech':
      res.writeHead(200,{'Content-Type':'audio/mpeg'}); return res.end('test-audio');
    default: res.writeHead(404);res.end();
  }
});
fake.listen(0,'127.0.0.1');
await once(fake,'listening');
const service = spawn(join(install,'runtime/node.exe'),['service/desktop.mjs'],{
  cwd:join(install,'runtime'), windowsHide:true, stdio:['pipe','pipe','inherit']
});
try {
  const [line] = await once(createInterface({input:service.stdout}),'line',{signal:AbortSignal.timeout(10000)});
  const [port,token] = line.split(':');
  const api = 'http://127.0.0.1:'+port;
  const config = {protocol:'openai',baseUrl:'http://127.0.0.1:'+fake.address().port+'/v1',model:'demo',apiKey:'loopback-fixture'};
  const headers = {'Content-Type':'application/json',Origin:'https://galgame.invalid','X-Galgame-Session':token};
  const raw = (path, payload)=>fetch(api+'/api/'+path,{method:'POST',headers,body:JSON.stringify({config,...payload})});
  const call = async (path, payload)=> {
    const res=await raw(path,payload);
    const body=await res.json();
    assert.equal(res.status,200,path+': '+body.error);
    return body;
  };
  assert.equal((await fetch(api+'/')).status,404);
  assert.equal((await fetch(api+'/src/app.js')).status,404);
  assert.equal((await fetch(api+'/api/local-config',{headers:{origin:headers.Origin}})).status,403);
  assert.equal((await fetch(api+'/api/health',{headers:{...headers,origin:'https://other.invalid'}})).status,403);
  assert.deepEqual((await call('models')).models,['demo']);
  const conversation={messages:[{role:'user',content:'hello'}],useExternalMcp:false};
  assert.equal((await call('chat',conversation)).text,'你好');
  const sse = await (await raw('chat/stream',conversation)).text();
  assert.match(sse,/"delta":"你好"/);
  assert.match(sse,/"done":true/);
  assert.match((await call('image',{prompt:'a garden'})).image,/aGVsbG8=/);
  assert.equal(await (await raw('tts',{text:'hi'})).text(),'test-audio');
  assert.deepEqual((await call('memory-services/embeddings',{input:['hi']})).vectors,[[0.5,0.6]]);
  assert.equal((await call('memory-services/decision',{config:{...config,baseUrl:config.baseUrl+'/systemone'},
    state:{action:'进入'},questions:{entry:{type:'noul',instructions:'进入了吗'}}})).answers.entry.noul,0.85);
  console.log('Desktop API: UI inaccessible over HTTP, authentication, models, conversation, SSE, image, speech, embeddings, decisions OK');
} finally {
  service.stdin.end();
  fake.close();
  fake.closeAllConnections();
  if (service.exitCode === null) await once(service,'exit',{signal:AbortSignal.timeout(5000)});
}
