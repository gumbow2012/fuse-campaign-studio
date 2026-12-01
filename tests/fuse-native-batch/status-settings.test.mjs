import {auth,item} from './harness.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
const {getStandaloneGenerationStatus} = await import('../../supabase/functions/fuse-mcp/core/generate.ts');
const source=item();
const payload={video_model:source.model,init_image:source.start_image_url,end_frame_image:source.end_image_url,
  duration:4,resolution:'1080p',aspect_ratio:'9:16',generate_audio:false,private_unrelated_payload:'must not be exposed'};
async function status(inputPayload) {
  globalThis.studioFetch=async()=>new Response(JSON.stringify({generation:{id:'job-1',kind:'video',prompt:'Approved',status:'running',
    createdAt:'2026-12-01T12:00:00.000Z',inputPayload}}),{status:200});
  return getStandaloneGenerationStatus({},auth,'job-1');
}
test('actual status wrapper exposes only exact owned anchors/settings and false audio',async()=>{
  const result=await status(payload);
  assert.equal(result.created_at,'2026-12-01T12:00:00.000Z');
  assert.deepEqual(result.input_settings,{model:'seedance-2.5',start_image_url:source.start_image_url,end_image_url:source.end_image_url,
    duration:4,resolution:'1080p',aspect_ratio:'9:16',generate_audio:false});
  assert.equal(JSON.stringify(result).includes('private_unrelated_payload'),false);
  assert.equal(Object.hasOwn(result,'inputPayload'),false);
});
test('canonical fuse-assets anchors retain identity and string duration becomes numeric',async()=>{
  const result=await status({...payload,init_image:'fuse-assets:user-1/a.png',end_frame_image:'fuse-assets:user-1/b.png',duration:'4'});
  assert.equal(result.input_settings.start_image_url,'fuse-assets:user-1/a.png');
  assert.equal(result.input_settings.duration,4);
});
test('signed, external, wrong-account and incomplete metadata remain unresolved',async()=>{
  for(const patch of [{init_image:source.start_image_url+'?token=private'}, {end_frame_image:'https://provider.test/b.png'},
    {init_image:source.start_image_url.replace('user-1/','user-2/')},{end_frame_image:undefined},{generate_audio:undefined},
    {resolution:undefined},{aspect_ratio:undefined},{duration:'bad'}]) {
    assert.equal((await status({...payload,...patch})).input_settings,null);
  }
});
