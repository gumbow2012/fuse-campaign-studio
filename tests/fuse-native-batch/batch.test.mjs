import {auth,item} from './harness.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
const {prepareBatch,verifyBatchToken,normalizeItems,startBatch,getBatchStatus} = await import('../../supabase/functions/fuse-mcp/core/batch.ts');

test('native preparation signs actual HMAC confirmation, independent of property insertion order', async () => {
  const original=item();
  const prepared=await prepareBatch({},auth,[original]);
  assert.equal(prepared.estimated_credits,4);
  assert.equal(prepared.count,1);
  assert.equal(prepared.can_run,true);
  assert.equal(globalThis.savedCodes.at(-1).token,prepared.confirmation_token);
  const reordered=Object.fromEntries(Object.entries(original).reverse());
  await verifyBatchToken({},auth,normalizeItems([{...reordered,prompt:`  ${original.prompt}  `}]),prepared.confirmation_token);
});

test('changing any forwarded render field invalidates the approved confirmation', async (t) => {
  const original={...item(),reference_image_urls:['https://image.test/a','https://image.test/b'],quality:'high',image_size:'2K'};
  const prepared=await prepareBatch({},auth,[original]);
  const mutations={kind:'image',prompt:'Changed',model:'kling-2.5',duration:8,aspect_ratio:'1:1',
    reference_image_urls:[...original.reference_image_urls].reverse(),start_image_url:'https://image.test/other-a',
    end_image_url:'https://image.test/other-b',resolution:'720p',quality:'low',image_size:'4K',generate_audio:true};
  for(const [field,value] of Object.entries(mutations)) await t.test(field,async()=>{
    await assert.rejects(verifyBatchToken({},auth,[{...original,[field]:value}],prepared.confirmation_token),e=>e.code==='CONFIRMATION_MISMATCH');
  });
  for(const field of ['end_image_url','generate_audio']) await t.test(`removed_${field}`,async()=>{
    const changed={...original}; delete changed[field];
    await assert.rejects(verifyBatchToken({},auth,[changed],prepared.confirmation_token),e=>e.code==='CONFIRMATION_MISMATCH');
  });
});

test('confirmation binds item count, order and account and rejects absent or tampered tokens', async () => {
  const items=[item(1),item(2)], prepared=await prepareBatch({},auth,items);
  for(const [actor,changed,token] of [[auth,[...items].reverse(),prepared.confirmation_token],[auth,items.slice(0,1),prepared.confirmation_token],
    [{...auth,userId:'user-2'},items,prepared.confirmation_token],[auth,items,undefined],[auth,items,prepared.confirmation_token+'bad']]) {
    await assert.rejects(verifyBatchToken({},actor,changed,token));
  }
});

test('ten A/B jobs use native fan-out five and preserve real indexes/IDs through partial failures', async () => {
  globalThis.batchStarts=[];
  let active=0,maximum=0;
  globalThis.startMock=async args=>{
    active++; maximum=Math.max(maximum,active);
    await new Promise(resolve=>setTimeout(resolve,5));
    active--;
    if(args.prompt==='Approved shot 3') throw new Error('Synthetic failed start');
    return {generation_id:`id-${args.prompt.split(' ').at(-1)}`,status:'running'};
  };
  const items=Array.from({length:10},(_,i)=>item(i+1));
  const result=await startBatch({},auth,items);
  assert.equal(maximum,5);
  assert.equal(result.started,9);
  assert.equal(result.failed_to_start,1);
  assert.equal(result.results[2].index,2);
  assert.equal(result.results[2].status,'not_started');
  assert.equal(result.results[9].generation_id,'id-10');
  globalThis.batchStarts.forEach((actual,i)=>assert.deepEqual(actual,{kind:'video',prompt:items[i].prompt,model:'seedance-2.5',duration:4,
    aspectRatio:'9:16',imageUrls:undefined,startImageUrl:items[i].start_image_url,endImageUrl:items[i].end_image_url,
    resolution:'1080p',quality:undefined,imageSize:undefined,generateAudio:false}));
});

test('status-read errors retain identity and are unknown rather than complete',async()=>{
  globalThis.statusMock=async id=>{if(id==='broken')throw new Error('Synthetic status failure');return {generation_id:id,status:id==='pending'?'running':'complete'};};
  const result=await getBatchStatus({},auth,['ready','broken','pending']);
  assert.equal(result.complete,1);assert.equal(result.pending,1);
  assert.equal(result.generations[1].generation_id,'broken');assert.equal(result.generations[1].status,'unknown');
});

test('invalid queues fail before storing a prepared plan or calling a generation',async()=>{
  globalThis.savedCodes=[];globalThis.batchStarts=[];
  for(const invalid of [null,[],[{}],Array.from({length:11},()=>item()),[{kind:'video',prompt:' '}],[{kind:'other',prompt:'Valid'}]]) {
    await assert.rejects(prepareBatch({},auth,invalid));
  }
  assert.equal(globalThis.savedCodes.length,0);assert.equal(globalThis.batchStarts.length,0);
});

