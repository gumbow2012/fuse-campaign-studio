import {registerHooks} from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';
registerHooks({resolve(specifier,context,next){
  if(specifier==='npm:@google/genai')return{url:'data:text/javascript,'+encodeURIComponent('export class GoogleGenAI {models={generateContent:async()=>({text:JSON.stringify(globalThis.verdict)})}}'),shortCircuit:true};
  if(specifier==='npm:@fal-ai/client')return{url:'data:text/javascript,'+encodeURIComponent('export const fal={config(){},queue:{submit:async(model,args)=>{globalThis.submissions.push(args);return{request_id:"corrected-request"}}}}'),shortCircuit:true};
  return next(specifier,context);
}});
globalThis.Deno={env:{get:key=>key==='SUPABASE_URL'?'https://owned.test':'key'}};
globalThis.fetch=async()=>new Response(new Uint8Array([137,80,78,71]),{headers:{'content-type':'image/png'}});
const {checkBrandDropStill,parseBrandDropQa}=await import('../../supabase/functions/_shared/brand-drop-qa.ts');
const {BRAND_DROP_CONTEXT,BRAND_DROP_RECIPE}=await import('../../supabase/functions/_shared/brand-drop.ts');
const {storyboardEditId}=await import('../../supabase/functions/_shared/brand-drop-storyboard.ts');
function fixture(retries=0){
  globalThis.submissions=[];globalThis.verdict={pass:true,correction:''};
  const context={recipe:BRAND_DROP_RECIPE,brand:'All The Wealth',website:'https://store.test',hat:'https://cdn.test/hat',shirt:'https://cdn.test/shirt',logo:'https://cdn.test/logo',productNames:['CDL Money'],colors:[],imageUrls:['https://cdn.test/hat','https://cdn.test/shirt','https://cdn.test/logo','https://cdn.test/other-side']};
  const step={id:'step',job_id:'job',node_id:storyboardEditId(7),status:'running',provider_request_id:'first',input_payload:{image_urls:['https://cdn.test/source','https://cdn.test/hat','https://cdn.test/shirt','https://cdn.test/logo']},output_payload:{brand_drop_qa_retries:retries,brand_drop_qa_claim:null}};
  const record=structuredClone(step);
  const admin={storage:{from:()=>({})},from(table){
    let patch,filters=[];
    const query={select(){return query;},update(p){patch=p;return query;},eq(k,v){filters.push([k,v]);return query;},is(k,v){filters.push([k,v]);return query;},single(){return query;},maybeSingle(){return query;},then(resolve){
      if(table==='execution_jobs')return Promise.resolve(resolve({data:{input_payload:{[BRAND_DROP_CONTEXT]:context}},error:null}));
      const get=k=>k.includes('->>')?record[k.split('->>')[0]]?.[k.split('->>')[1]]??null:record[k]??null;
      const matches=filters.every(([k,v])=>get(k)===v);
      if(matches&&patch)Object.assign(record,structuredClone(patch));
      return Promise.resolve(resolve({data:matches?{id:record.id}:null,error:null}));
    }};return query;
  }};
  return{admin,step,record};
}
test('a checked faithful frame passes without another generation; non-recipe frames do not query',async()=>{
  const f=fixture();const result=await checkBrandDropStill(f.admin,f.step,'first','https://cdn.test/output');
  assert.equal(result.handled,false);assert.equal(result.payload.brand_drop_qa.pass,true);assert.equal(globalThis.submissions.length,0);
  assert.deepEqual(await checkBrandDropStill({from(){throw Error('must not query')}},{node_id:'legacy'},'id','url'),{handled:false});
});
test('drift resubmits the original fixed scene with a correction and supersedes the previous request',async()=>{
  const f=fixture();globalThis.verdict={pass:false,correction:'Remove artwork from the pants; retain the source face.'};
  assert.equal((await checkBrandDropStill(f.admin,f.step,'first','https://cdn.test/output')).handled,true);
  assert.equal(f.record.provider_request_id,'corrected-request');assert.equal(f.record.output_payload.brand_drop_qa_retries,1);
  assert.deepEqual(f.record.output_payload.superseded_request_ids,['first']);
  assert.equal(globalThis.submissions[0].input.image_urls[0],'https://cdn.test/source');
  assert.match(globalThis.submissions[0].input.prompt,/Remove artwork from the pants/);
  f.record.output_payload.brand_drop_qa_claim=null;
  globalThis.verdict={pass:false,correction:'Keep the hat lettering stacked on two lines.'};
  await checkBrandDropStill(f.admin,structuredClone(f.record),'corrected-request','https://cdn.test/retry-output');
  assert.match(globalThis.submissions[1].input.prompt,/Remove artwork from the pants/);
  assert.match(globalThis.submissions[1].input.prompt,/Keep the hat lettering stacked/);
});
test('a competing checker cannot resubmit, and repeated drift blocks animation after four corrections',async()=>{
  const f=fixture();f.record.output_payload.brand_drop_qa_claim='other';f.record.output_payload.brand_drop_qa_claimed_at=Date.now();
  assert.equal((await checkBrandDropStill(f.admin,f.step,'first','https://cdn.test/output')).handled,true);assert.equal(globalThis.submissions.length,0);
  const exhausted=fixture(4);globalThis.verdict={pass:false,correction:'Different character'};
  await checkBrandDropStill(exhausted.admin,exhausted.step,'first','https://cdn.test/output');
  assert.equal(exhausted.record.status,'failed');assert.equal(globalThis.submissions.length,0);
  assert.throws(()=>parseBrandDropQa('{"pass":"yes","correction":""}'),/invalid JSON/);
});

