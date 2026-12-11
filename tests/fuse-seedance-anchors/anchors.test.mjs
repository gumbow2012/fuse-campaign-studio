import { fixture, anchor, input } from './harness.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
const {startGeneration} = await import('../../supabase/functions/generate-studio/index.ts');
const {buildVideoModelInput} = await import('../../supabase/functions/_shared/fal.ts');

test('explicit Seedance 2.5 A/B reaches image-to-video with both signed anchors and exact settings', async () => {
  const admin = fixture();
  const result = await startGeneration(admin,{input:input(),userId:'user-1',privileged:false});
  assert.equal(result.status,'running');
  assert.equal(globalThis.providerCalls.length,1);
  const call = globalThis.providerCalls[0];
  assert.equal(call.endpoint,'bytedance/seedance-2.5/image-to-video');
  assert.match(call.input.image_url,/\/a\.png\?token=fresh$/);
  assert.match(call.input.end_image_url,/\/b\.png\?token=fresh$/);
  assert.equal(call.input.duration,'4');
  assert.equal(call.input.resolution,'1080p');
  assert.equal(call.input.aspect_ratio,'auto');
  assert.equal(call.input.generate_audio,false);
  assert.equal(admin.charges.length,1);
  const stored = admin.tables.studio_generations[0].input_payload;
  assert.equal(stored.init_image,anchor('a'));
  assert.equal(stored.end_frame_image,anchor('b'));
  assert.equal(stored.aspect_ratio,'9:16');
  assert.equal(JSON.stringify(stored).includes('token=fresh'),false);
});

test('ordinary two-reference Seedance retains reference-to-video routing', async () => {
  const admin = fixture();
  await startGeneration(admin,{input:input({startImageUrl:undefined,endImageUrl:undefined,imageUrls:[anchor('a'),anchor('b')],resolution:'720p'}),userId:'user-1',privileged:true});
  const call = globalThis.providerCalls[0];
  assert.equal(call.endpoint,'bytedance/seedance-2.5/reference-to-video');
  assert.equal(call.input.image_urls.length,2);
  assert.equal(Object.hasOwn(call.input,'end_image_url'),false);
});

test('Seedance sends every ordered reference for 20, 24 and 30 frame campaigns', async () => {
  for (const count of [20, 24, 30]) {
    const admin = fixture();
    const refs = Array.from({length: count}, (_, i) => anchor('scene-' + i));
    await startGeneration(admin, {input: input({startImageUrl: refs[0], endImageUrl: undefined, imageUrls: refs}), userId: 'user-1', privileged: true});
    const call = globalThis.providerCalls[0];
    assert.equal(call.endpoint, 'bytedance/seedance-2.5/reference-to-video');
    assert.equal(call.input.image_urls.length, count);
    refs.forEach((_, i) => assert.ok(call.input.image_urls[i].endsWith('/scene-' + i + '.png?token=fresh')));
  }
});

test('oversized reference stacks fail before billing instead of silently losing frames', async () => {
  for (const [model, count] of [['seedance-2.5', 31], ['poly-2.5', 30], ['seedance-2.0', 16]]) {
    const admin = fixture();
    await assert.rejects(startGeneration(admin, {input: input({model, startImageUrl: undefined, endImageUrl: undefined, imageUrls: Array.from({length: count}, (_, i) => anchor('scene-' + i))}), userId: 'user-1'}), /at most.*reference images/);
    assert.equal(admin.writes.length, 0);
    assert.equal(admin.charges.length, 0);
    assert.equal(globalThis.providerCalls.length, 0);
  }
});

test('end-only and additional references fail before records, credits or provider calls', async () => {
  for (const patch of [{startImageUrl:undefined},{startImageUrl:'  '},{imageUrls:[anchor('other')]}]) {
    const admin = fixture();
    await assert.rejects(startGeneration(admin,{input:input(patch),userId:'user-1'}),/starting image|remove other references/);
    assert.equal(admin.writes.length,0);
    assert.equal(admin.charges.length,0);
    assert.equal(globalThis.providerCalls.length,0);
  }
});

test('blank explicit start uses first reference; identical A/B supports intentional loops', async () => {
  for (const patch of [{startImageUrl:' ',imageUrls:[anchor('a')]},{endImageUrl:anchor('a')}]) {
    const admin = fixture();
    await startGeneration(admin,{input:input(patch),userId:'user-1',privileged:true});
    assert.equal(globalThis.providerCalls[0].endpoint,'bytedance/seedance-2.5/image-to-video');
    assert.match(globalThis.providerCalls[0].input.image_url,/\/a\.png\?token=fresh$/);
  }
});

test('legacy Kling builder and end-only starting reference behavior remain intact', async () => {
  const args = {prompt:'Legacy',imageUrl:'https://image.test/a',endFrameUrl:'https://image.test/b',duration:5,aspectRatio:'9:16'};
  const built = buildVideoModelInput('kling-2.5',args);
  assert.equal(built.image_url,args.imageUrl);
  assert.equal(built.tail_image_url,args.endFrameUrl);
  assert.equal(built.aspect_ratio,'9:16');
  assert.equal(Object.hasOwn(built,'end_image_url'),false);
  const admin = fixture();
  await startGeneration(admin,{input:input({model:'kling-2.5',startImageUrl:undefined,resolution:undefined,duration:5}),userId:'user-1',privileged:true});
  assert.match(globalThis.providerCalls[0].input.image_url,/\/b\.png\?token=fresh$/);
});

