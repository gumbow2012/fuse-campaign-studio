import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { database } from '../fuse-source-video/harness.mjs';

// Exercise the actual studio and fal builders; only external boundaries are mocked.
globalThis.Deno.env.get = (name) => name === 'SUPABASE_URL' ? 'https://owned.example.test' : 'test-only';
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith('/supabase-admin.ts')) {
      return { url: 'data:text/javascript,' + encodeURIComponent(`
        export const corsHeaders = {};
        export const createAdminClient = () => globalThis.testAdmin;
        export const errorMessage = e => e.message;
        export const json = (data, status = 200) => new Response(JSON.stringify(data), {status});
        export const getUserRoles = async () => [];
        export const requireUser = async () => ({user:{id:'user-1'}});
      `), shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.endsWith('/generate-studio/index.ts')) return {
      format: 'module-typescript',
      source: readFileSync(new URL(url), 'utf8') + '\nexport { startGeneration };',
      shortCircuit: true,
    };
    return nextLoad(url, context);
  },
});

export function fixture() {
  globalThis.providerCalls.length = 0;
  const admin = database({ studio_generations: [] });
  admin.charges = [];
  admin.rpc = async (name, args) => { admin.charges.push({name,args}); return {data:null,error:null}; };
  return admin;
}
export const anchor = (side) => `https://owned.example.test/storage/v1/object/public/fuse-assets/user-1/run-inputs/${side}.png`;
export const input = (patch = {}) => ({ kind:'video', model:'seedance-2.5', prompt:'Animate only the approved product and scene.',
  startImageUrl:anchor('a'), endImageUrl:anchor('b'), duration:4, resolution:'1080p', aspectRatio:'9:16', generateAudio:false, ...patch });

