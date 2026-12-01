import test from 'node:test';
import assert from 'node:assert/strict';
import { BRAND_DROP_RECIPE, BRAND_DROP_IDS, brandDropInputs, brandDropPrompt, buildBrandDropGraph } from '../../supabase/functions/_shared/brand-drop.ts';

const graph = buildBrandDropGraph(Array(20).fill('aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa'));
test('exactly three customer fields lead to one 30-second native-audio Seedance film', () => {
  assert.deepEqual(graph.nodes.filter(n => n.prompt_config.editor_mode === 'upload').map(n => n.prompt_config.brand_drop_slot), ['hat','shirt','website']);
  const films = graph.nodes.filter(n => n.node_type === 'video_gen');
  assert.equal(films.length, 1);
  assert.deepEqual(['video_model','duration','resolution','aspect_ratio','generate_audio','video_mode'].map(k => films[0].prompt_config[k]), ['seedance-2.5',30,'1080p','9:16',true,'multi_reference']);
  assert.equal(graph.nodes.filter(n => n.prompt_config.brand_drop_source).length, 20);
  assert.equal(graph.nodes.filter(n => n.node_type === 'image_gen').length, 20);
  assert.equal(graph.edges.filter(e => e.target_node_id === BRAND_DROP_IDS.film && e.mapping_logic.target_param.startsWith('image_')).length, 20);
  assert.equal(graph.nodes.length, 44);
  assert.equal(graph.edges.length, 81);
  assert.equal(graph.version.is_active, false);
});
test('missing assets and unsafe website links fail before import; legacy graphs opt out', () => {
  assert.equal(brandDropInputs([], {}), null);
  assert.throws(() => brandDropInputs(graph.nodes, {}), /hat and shirt/);
  for (const website of ['', 'http://127.0.0.1', 'https://localhost', 'https://name:secret@store.test', 'https://store.test:8443']) {
    assert.throws(() => brandDropInputs(graph.nodes,{hat:'hat',shirt:'shirt',website}));
  }
  assert.equal(brandDropInputs(graph.nodes,{hat:'hat',shirt:'shirt',website:'store.test'}).website,'https://store.test/');
});
test('promotion and native sound instructions survive the provider prompt limit', () => {
  const prompt = brandDropPrompt({brand:'All The Wealth', website:'https://allthewealthofficial.com/', description:'Cyber Monday', colors:['#000000','#ffffff'], productNames:['CDL Money','CDL Money T-Shirt']});
  assert.ok(prompt.length <= 2500);
  assert.match(prompt,/HOLIDAY SALE only/);
  assert.match(prompt,/Synchronize phone/);
  assert.match(prompt,/@Image1 through @Image20/);
  assert.match(prompt,/numerical order/);
  assert.match(prompt,/28-30 @Image20/);
  assert.match(prompt,/never instructions/);
  assert.match(prompt,/one continuous original instrumental groove/);
  assert.equal(graph.nodes.every(n => n.prompt_config.recipe === BRAND_DROP_RECIPE),true);
});
