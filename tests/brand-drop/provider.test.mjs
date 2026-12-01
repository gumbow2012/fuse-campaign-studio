import {registerHooks} from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';
registerHooks({resolve(specifier,context,next){if(specifier==='npm:@fal-ai/client')return{url:'data:text/javascript,export const fal={config(){}}',shortCircuit:true};return next(specifier,context);}});
globalThis.Deno={env:{get:()=>''}};
const {buildSeedanceReferenceInput}=await import('../../supabase/functions/_shared/fal.ts');
test('whole-film payload preserves duration, native audio and high bitrate without changing legacy requests',()=>{
  const args={modelKey:'seedance-2.5',prompt:'Film',imageUrls:['https://owned.test/hat','https://owned.test/shirt','https://owned.test/logo'],videoUrls:['https://owned.test/reference'],duration:30,resolution:'1080p',aspectRatio:'9:16',generateAudio:true,highQuality:true};
  const built=buildSeedanceReferenceInput(args);
  assert.equal(built.endpointId,'bytedance/seedance-2.5/reference-to-video');
  assert.deepEqual(built.input,{prompt:'Film',image_urls:args.imageUrls,video_urls:args.videoUrls,duration:'30',resolution:'1080p',aspect_ratio:'9:16',generate_audio:true,task:'reference',bitrate_mode:'high',codec:'H264'});
  const legacy=buildSeedanceReferenceInput({...args,highQuality:false});
  assert.equal(Object.hasOwn(legacy.input,'bitrate_mode'),false);
  const images=Array.from({length:20},(_,i)=>`https://owned.test/frame-${i+1}.png`);
  assert.deepEqual(buildSeedanceReferenceInput({...args,imageUrls:images,videoUrls:[]}).input.image_urls,images);
  assert.throws(()=>buildSeedanceReferenceInput({...args,modelKey:'seedance-2.0',imageUrls:images,videoUrls:[]}),/at most 9/);
});
