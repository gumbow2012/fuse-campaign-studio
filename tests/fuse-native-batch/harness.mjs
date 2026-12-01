import { registerHooks } from 'node:module';

globalThis.Deno = { env: { get: (name) => name === 'SUPABASE_URL' ? 'https://owned.example.test' : 'test-only' } };
globalThis.savedCodes = [];
globalThis.batchStarts = [];
globalThis.startMock = async (args) => ({generation_id:`generation-${globalThis.batchStarts.length}`,status:'running'});
globalThis.statusMock = async (id) => ({generation_id:id,status:'complete'});
globalThis.fetch = async (...args) => {
  if (!globalThis.studioFetch) throw new Error('Network disabled in native Batch tests');
  return globalThis.studioFetch(...args);
};
const stubs = {
  'confirm-codes.ts': `export const newConfirmationCode = () => 'TEST-CODE'; export const saveCode = async (_admin, code) => {globalThis.savedCodes.push(code);};`,
  'credits.ts': `export const getAccountCredits = async () => ({credit_balance:1000,privileged_no_charge:false});`,
  'runs.ts': `export const signingSecret = async () => 'synthetic-test-signing-secret';`,
  'prepare-generation.ts': `export const estimateGenerationCredits = (_kind,duration) => Number(duration ?? 1);`,
  'auth.ts': `export const withUserToken = async (_admin,_auth,fn) => fn('synthetic-user-token');`,
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    let stub = stubs[specifier.split('/').pop()];
    if (specifier.endsWith('/generate.ts') && context.parentURL?.endsWith('/core/batch.ts')) stub = `
      export const startStandaloneGeneration = async (_admin,_auth,args) => {globalThis.batchStarts.push(args); return globalThis.startMock(args);};
      export const getStandaloneGenerationStatus = async (_admin,_auth,id) => globalThis.statusMock(id);
    `;
    if (stub !== undefined) return {url:'data:text/javascript,'+encodeURIComponent(stub),shortCircuit:true};
    return nextResolve(specifier,context);
  },
});
export const auth = {userId:'user-1',isPrivileged:false};
export const item = (n=1) => ({kind:'video',prompt:`Approved shot ${n}`,model:'seedance-2.5',duration:4,aspect_ratio:'9:16',
  start_image_url:`https://owned.example.test/storage/v1/object/public/fuse-assets/user-1/a${n}.png`,
  end_image_url:`https://owned.example.test/storage/v1/object/public/fuse-assets/user-1/b${n}.png`,resolution:'1080p',generate_audio:false});

