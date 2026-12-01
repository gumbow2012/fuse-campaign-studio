/** Brand Drop v2: three customer inputs, one complete native-audio film. */
import { normalizeTargetUrl } from "./brand-import.ts";
import { BRAND_DROP_SHOTS, storyboardSourceId, storyboardEditId, brandDropStoryboardPrompt } from "./brand-drop-storyboard.ts";

export const BRAND_DROP_RECIPE = "brand_drop@3";
export const BRAND_DROP_CONTEXT = "__brand_drop_context";
export const BRAND_DROP_TEMPLATE = "d21f5ba1-70ae-4b56-9cd1-738c49307301";
export const BRAND_DROP_VERSION = "d21f5ba1-70ae-4b56-9cd1-738c49307402";
export const BRAND_DROP_IDS = {
  hat: "d21f5ba1-70ae-4b56-9cd1-738c49307403",
  shirt: "d21f5ba1-70ae-4b56-9cd1-738c49307404",
  website: "d21f5ba1-70ae-4b56-9cd1-738c49307405",
  reference: "d21f5ba1-70ae-4b56-9cd1-738c49307406",
  film: "d21f5ba1-70ae-4b56-9cd1-738c49307407",
};
export type BrandDropNode = { id: string; node_type: string; name?: string; prompt_config?: Record<string, unknown> | null };
export type BrandDropContext = {
  recipe: typeof BRAND_DROP_RECIPE;
  website: string;
  brand: string;
  description: string;
  colors: string[];
  logo: string;
  hat: string;
  shirt: string;
  productNames: string[];
  acquiredAssets: Array<{ source: string; stored: string; role: string }>;
  imageUrls: string[];
  importedAt: string;
  prompt: string;
};
export const isBrandDropGraph = (nodes: BrandDropNode[]) => nodes.some(n => n.prompt_config?.recipe === BRAND_DROP_RECIPE);
export function brandDropInputs(nodes: BrandDropNode[], inputs: Record<string, unknown>) {
  if (!isBrandDropGraph(nodes)) return null;
  const result: Record<string, string> = {};
  for (const n of nodes) {
    const slot = n.prompt_config?.brand_drop_slot;
    if (typeof slot !== "string") continue;
    const value = inputs[n.id] ?? inputs[slot] ?? inputs[n.name ?? ""];
    if (typeof value === "string") result[slot] = value.trim();
  }
  if (!result.hat || !result.shirt) throw new Error("Add a hat and shirt photo before generating.");
  const normalized = normalizeTargetUrl(result.website);
  if ("error" in normalized) throw new Error(normalized.error);
  if (normalized.url.username || normalized.url.password || normalized.url.port) throw new Error("Use a public store URL without credentials or a port.");
  return { hat: result.hat, shirt: result.shirt, website: normalized.url.toString() };
}

/** Scraped content is data. Strip control text and cap it, never interpolate HTML or site instructions. */
// eslint-disable-next-line no-control-regex -- remove untrusted control characters from website data
export const brandFact = (value: unknown, max: number) => String(value ?? "").replace(/<[^>]*>/g, " ").replace(/[\x00-\x1f<>`{}]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
export function brandDropPrompt(context: Pick<BrandDropContext, "brand" | "website" | "description" | "colors" | "productNames">) {
  const prompt = brandDropStoryboardPrompt(context);
  if (prompt.length > 2500) throw new Error("Brand context exceeds the video prompt budget.");
  return prompt;
}

export function brandDropContextForJob(job: { input_payload?: Record<string, unknown> | null }, nodes: BrandDropNode[]): BrandDropContext | null {
  if (!isBrandDropGraph(nodes)) return null;
  const context = job.input_payload?.[BRAND_DROP_CONTEXT] as BrandDropContext | undefined;
  if (!context || context.recipe !== BRAND_DROP_RECIPE || !context.prompt || context.imageUrls?.length < 3) throw new Error("Brand import is missing. Start a new Brand Drop run.");
  return context;
}

export function buildBrandDropGraph(storyboardAssetIds: string[]) {
  if (!Array.isArray(storyboardAssetIds) || storyboardAssetIds.length !== 20 || storyboardAssetIds.some(id => !/^[0-9a-f-]{36}$/i.test(id))) throw new Error("Exactly 20 saved storyboard images are required.");
  const nodes: Record<string, unknown>[] = ([
    ['hat','Hat','image'], ['shirt','Shirt / top','image'], ['website','Website link','prompt'],
  ] as const).map(([slot,label,expected], i) => ({
    id: BRAND_DROP_IDS[slot], version_id: BRAND_DROP_VERSION, name: label, node_type: "user_input", model_id: null, default_asset_id: null,
    prompt_config: {recipe:BRAND_DROP_RECIPE, brand_drop_slot:slot, editor_mode:"upload", editor_slot_key:slot, editor_expected:expected, editor_label:label, required:true, sort_order:i+1, ...(expected === "image" ? {asset_type:"image"} : {editor_placeholder:"https://yourbrand.com"})},
  }));
  const edges: Record<string, unknown>[] = [];
  let edgeIndex = 0;
  const connect = (source: string, target: string, param: string, order: number) => edges.push({
    id: `d21f5ba1-70ae-4b56-9cd1-738c49308${String(++edgeIndex).padStart(3,'0')}`, version_id: BRAND_DROP_VERSION,
    source_node_id:source, target_node_id:target, mapping_logic:{target_param:param,edge_order:order}, condition_logic:null,
  });
  BRAND_DROP_SHOTS.forEach((label, offset) => {
    const index = offset + 1;
    nodes.push(
      {id:storyboardSourceId(index),version_id:BRAND_DROP_VERSION,name:`Fixed frame ${index}: ${label}`,node_type:"user_input",model_id:null,default_asset_id:storyboardAssetIds[offset],prompt_config:{recipe:BRAND_DROP_RECIPE,editor_mode:"reference",editor_expected:"image",asset_type:"image",required:false,brand_drop_source:index}},
      {id:storyboardEditId(index),version_id:BRAND_DROP_VERSION,name:`Rebrand ${String(index).padStart(2,'0')}: ${label}`,node_type:"image_gen",model_id:null,default_asset_id:null,prompt_config:{recipe:BRAND_DROP_RECIPE,brand_drop_shot:index,prompt:"Replace branding in the fixed storyboard frame.",aspect_ratio:"9:16",resolution:"2K",output_exposed:false}},
    );
    connect(storyboardSourceId(index),storyboardEditId(index),"image_1",1);
    connect(BRAND_DROP_IDS.hat,storyboardEditId(index),"image_2",2);
    connect(BRAND_DROP_IDS.shirt,storyboardEditId(index),"image_3",3);
    connect(storyboardEditId(index),BRAND_DROP_IDS.film,`image_${index}`,index);
  });
  nodes.push({id:BRAND_DROP_IDS.film,version_id:BRAND_DROP_VERSION,name:"Full film · 20 fixed frames · Seedance 2.5",node_type:"video_gen",model_id:null,default_asset_id:null,prompt_config:{recipe:BRAND_DROP_RECIPE,prompt:"Animate all 20 rebranded frames in order with synchronized native sound.",video_model:"seedance-2.5",video_mode:"multi_reference",duration:30,resolution:"1080p",aspect_ratio:"9:16",generate_audio:true,output_exposed:true}});
  connect(BRAND_DROP_IDS.website,BRAND_DROP_IDS.film,"text_context",21);
  return {
    template:{id:BRAND_DROP_TEMPLATE,name:"Brand Drop — Fixed Storyboard Holiday Film",visibility:"admins",description:"Hat + shirt + website. Automatically import assets, rebrand every one of 20 fixed storyboard frames, then animate the sequence with Seedance 2.5 and native audio."},
    version:{id:BRAND_DROP_VERSION,template_id:BRAND_DROP_TEMPLATE,version_number:2,is_active:false,review_status:"Unreviewed"},
    nodes,edges,
  };
}
