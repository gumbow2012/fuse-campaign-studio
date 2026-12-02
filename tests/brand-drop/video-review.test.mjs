import {registerHooks} from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';
registerHooks({resolve(specifier,context,next){
  if(specifier==='npm:@google/genai')return{url:'data:text/javascript,export class GoogleGenAI {};export const Type={};',shortCircuit:true};
  return next(specifier,context);
}});
const {parseVideoReview}=await import('../../supabase/functions/_shared/brand-drop-video-review.ts');
test('audiovisual review retains explicit inability to assess sound and rejects missing evidence fields',()=>{
  assert.equal(parseVideoReview(JSON.stringify({audio_assessed:false,summary:'Audio unavailable',audio_events:[],issues:[]})).audio_assessed,false);
  assert.throws(()=>parseVideoReview('{"summary":"Looks good"}'),/Invalid audiovisual/);
  assert.throws(()=>parseVideoReview('{"audio_assessed":"yes","summary":"Good","audio_events":[],"issues":[]}'),/Invalid audiovisual/);
});
