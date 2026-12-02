import test from 'node:test';
import assert from 'node:assert/strict';
import {brandDropFrameUrls,brandDropLogoCandidates,brandDropStillPrompt,storyboardEditId,storyboardSourceId} from '../../supabase/functions/_shared/brand-drop-storyboard.ts';
import {buildBrandDropGraph,BRAND_DROP_IDS} from '../../supabase/functions/_shared/brand-drop.ts';
test('real storefront pattern: late header and tiny favicon prefer full-resolution brand logo',()=>{
  const html='<link rel="icon" href="/tiny.png">'+ ' '.repeat(60000) + '<script type="application/ld+json">{"@type":"Organization","logo":"https://store.test/cdn/shop/files/logo.jpg?height=54&amp;width=104"}</script><header><img class="header-logo" src="/cdn/shop/files/logo.jpg?height=54&amp;width=104"></header>';
  assert.deepEqual(brandDropLogoCandidates(html,new URL('https://store.test'),['https://store.test/tiny.png']),['https://store.test/cdn/shop/files/logo.jpg?width=1200','https://store.test/tiny.png']);
});
test('APSTLZ animated header uses full-size static site icon ahead of product artwork',()=>{
  const html = '<link rel="icon" type="image/png" href="//apstlz.com/cdn/shop/files/Apostolz_Chrome_Logo.png?crop=center&amp;height=32&amp;v=1760679899&amp;width=32">' +
    '<img src="//apstlz.com/cdn/shop/files/A-ol.gif?height=90&amp;v=1768314290" alt="" class="header-logo__image">' +
    '<img src="/cdn/shop/files/Change_the_shirt_and_its_centered_APOSTOLZ_logo_framing.png" alt="ARMR TEE" class="resource-card__image">';
  const candidates=brandDropLogoCandidates(html,new URL('https://apstlz.com/'));
  assert.deepEqual(candidates,[
    'https://apstlz.com/cdn/shop/files/A-ol.gif?v=1768314290&width=1200',
    'https://apstlz.com/cdn/shop/files/Apostolz_Chrome_Logo.png?v=1760679899&width=1200'
  ]);
});
test('all twenty canonical sources have unique edits and ordered full-film references',()=>{
  const ids=Array.from({length:20},(_,i)=>'aaaaaaaa-aaaa-4aaa-aaaa-'+String(i).padStart(12,'0'));
  const graph=buildBrandDropGraph(ids);
  assert.equal(new Set(graph.nodes.map(n=>n.id)).size,44);
  assert.equal(new Set(graph.edges.map(n=>n.id)).size,81);
  for(let i=1;i<=20;i++){
    assert.equal(graph.nodes.find(n=>n.id===storyboardSourceId(i)).default_asset_id,ids[i-1]);
    assert.ok(graph.edges.some(e=>e.source_node_id===storyboardSourceId(i)&&e.target_node_id===storyboardEditId(i)));
    assert.ok(graph.edges.some(e=>e.source_node_id===storyboardEditId(i)&&e.target_node_id===BRAND_DROP_IDS.film&&e.mapping_logic.edge_order===i));
    const prompt=brandDropStillPrompt({brand:'All The Wealth',website:'https://allthewealthofficial.com',productNames:['CDL Money'],colors:[]},i);
    assert.match(prompt,/@Image1/); assert.match(prompt,/@Image2 is the ONLY replacement hat/); assert.match(prompt,/@Image3 the ONLY replacement shirt/); assert.match(prompt,/@Image4 the actual brand logo/);
    assert.match(prompt,/HOLIDAY SALE only/);
  }
  assert.throws(()=>buildBrandDropGraph(ids.slice(0,19)),/20/);
  const media=Array.from({length:20},(_,i)=>[`image_${i+1}`,{type:'image',url:`frame-${i+1}`}]);
  assert.deepEqual(brandDropFrameUrls([['text_context',{type:'image',url:'https://store.test'}],...media.reverse()]),Array.from({length:20},(_,i)=>`frame-${i+1}`));
  assert.throws(()=>brandDropFrameUrls(media.slice(0,19)),/20/);
});

