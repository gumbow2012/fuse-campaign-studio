import { castOverlap, castIsReused, type CastMember } from "./retro-engine.ts";

// Descriptions taken from what the grader actually returned for these frames on 2026-12-07.
const ANCHOR: CastMember = {
  hair: "spiky dreadlock twists, black", top: "blue denim jacket over white crop top",
  bottoms: "olive green cargo trousers", footwear: "chunky white low-top sneakers",
  accessories: "large silver hoop earrings",
};
const CASES: Array<[string, CastMember, boolean]> = [
  ["identical frame (anchor vs itself)", { ...ANCHOR }, true],
  ["pre-fix 'a person' — the copy", {
    hair: "black dreadlock twists", top: "denim jacket with white top",
    bottoms: "olive cargo trousers", footwear: "white chunky sneakers",
    accessories: "silver hoop earrings" }, true],
  ["post-fix old man at a bus stop", {
    hair: "grey beard, short grey hair", top: "brown corduroy jacket",
    bottoms: "dark trousers", footwear: "brown leather shoes",
    accessories: "flat cap" }, false],
  // The near miss that matters: shares HAIR and FOOTWEAR with the anchor but is plainly
  // a different character. Two slots must not be enough, which is why the threshold is 3.
  ["post-fix red tracksuit runner", {
    hair: "dark dreadlocks in a ponytail", top: "red tracksuit jacket",
    bottoms: "red tracksuit trousers", footwear: "white sneakers",
    accessories: "none" }, false],
  // Costume prior without the hair: cargos + sneakers but a different head. Not a reused
  // character, and the operator sees it anyway through shared_traits.
  ["post-fix 'a person' (fresh man, same costume family)", {
    hair: "short brown spiky hair", top: "olive camo shirt",
    bottoms: "olive cargo trousers", footwear: "white chunky sneakers",
    accessories: "none" }, false],
];

let failed = 0;
for (const [name, member, want] of CASES) {
  const o = castOverlap(ANCHOR, member);
  const got = castIsReused(o);
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}\n       reused=${got} want=${want} slots=[${o.slots}]`);
}
console.log(failed ? `\n${failed} FAILED` : "\nall passed");
if (failed) throw new Error(`${failed} cast-overlap cases failed`);
