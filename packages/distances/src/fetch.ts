/**
 * Pre-computes driving distances between national park visitor centers using
 * a local Valhalla routing instance (http://localhost:8002).
 *
 * Algorithm:
 *   1. Pick one point per park — always the first NPS visitor center with valid
 *      coordinates (never a computed centroid or arbitrary park point).
 *   2. Build all candidate pairs upfront via haversine filter (≤ MAX_HAVERSINE_MI).
 *      This cap keeps every pair well under Valhalla's 1000 km matrix limit so
 *      distance-limit errors are impossible. Islands (Hawaii, remote Alaska) get
 *      zero candidates and produce empty neighbor lists — no errors, no wasted calls.
 *   3. Route all pairs via Valhalla sources_to_targets, batched as
 *      BATCH_SRC × BATCH_TGT matrices for efficiency. Each (src, tgt) pair result
 *      is registered independently: a failed batch is retried pair-by-pair so one
 *      unreachable point can't silently discard its neighbours.
 *   4. Override suspect routes via Google Maps Distance Matrix API (optional).
 *      Valhalla underestimates travel times on rural US highways because ~58% of
 *      OSM road segments lack maxspeed tags and fall back to GPS-trace-derived
 *      defaults that skew slow. Routes that are geographically direct
 *      (haversine/driven ≥ 0.75) but suspiciously slow (< 50 mph average) over
 *      100+ miles are re-queried against Google Maps and the duration overridden.
 *      Requires GOOGLE_MAPS_API_KEY in .env; silently skipped if absent.
 *   5. Write park-distances.json keyed by parkCode, neighbours sorted by drive time.
 *   6. For each unique routable pair, call Valhalla /route to get the actual road
 *      geometry. Decode polyline6, simplify with Ramer-Douglas-Peucker (ε=0.001°),
 *      and write park-routes.geojson as a GeoJSON FeatureCollection.
 *
 * Run: pnpm generate  or  pnpm --filter @national-parks/distances run generate
 * Requires Valhalla on localhost:8002 with US tiles built.
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const VC_FILE         = resolve(__dirname, '../../visitor-centers/dist/visitor-centers.json');
const BOUNDARIES_FILE = resolve(__dirname, '../../park-boundaries/dist/park-boundaries.geojson');
const OUT_FILE        = resolve(__dirname, '../dist/park-distances.json');
const ROUTES_FILE     = resolve(__dirname, '../dist/park-routes.geojson');
const VALHALLA = 'http://localhost:8002';

const MAX_HAVERSINE_MI = 500; // ~800 km — keeps all pairs under Valhalla's 1000 km limit
const BATCH_TGT = 50;         // targets per Valhalla matrix call (1 source × 50 targets)

// Manual overrides for routes where Valhalla underestimates due to missing OSM maxspeed tags
// (~58% of US road segments lack maxspeed, forcing fallback to conservative GPS-derived defaults).
// Times and distances are from Google Maps, keyed by sorted park-code pair.
// TODO: contribute maxspeed tags to OSM for major US highways to fix this upstream.
// Pending values are noted with TODO comments below.
const GOOGLE_MAPS_OVERRIDES: Record<string, { durationMin: number; distanceMi: number }> = {
  'arch|grba':  { durationMin: 306, distanceMi: 320 }, // Arches → Great Basin
  'arch|meve':  { durationMin: 178, distanceMi: 150 }, // Arches → Mesa Verde
  'arch|pefo':  { durationMin: 300, distanceMi: 300 }, // Arches → Petrified Forest
  'bisc|drto':  { durationMin: 174, distanceMi: 138 }, // Biscayne → Dry Tortugas (Key West ferry terminal)
  'brca|grba':  { durationMin: 192, distanceMi: 185 }, // Bryce Canyon → Great Basin
  'deva|pefo':  { durationMin: 463, distanceMi: 484 }, // Death Valley → Petrified Forest
  'deva|zion':  { durationMin: 283, distanceMi: 292 }, // Death Valley → Zion
  'blca|grba':  { durationMin: 457, distanceMi: 456 }, // Black Canyon of the Gunnison → Great Basin
  'grba|yose':  { durationMin: 459, distanceMi: 426 }, // Great Basin → Yosemite
  'cany|grba':  { durationMin: 317, distanceMi: 328 }, // Canyonlands → Great Basin
  'cany|meve':  { durationMin: 163, distanceMi: 141 }, // Canyonlands → Mesa Verde
  'cany|pefo':  { durationMin: 286, distanceMi: 291 }, // Canyonlands → Petrified Forest
  'grca|sagu':  { durationMin: 324, distanceMi: 330 }, // Grand Canyon → Saguaro
  'cave|grsa':  { durationMin: 476, distanceMi: 473 }, // Carlsbad Caverns → Great Sand Dunes
  'grsa|gumo':  { durationMin: 511, distanceMi: 485 }, // Great Sand Dunes → Guadalupe Mountains
  'chis|jotr':  { durationMin: 190, distanceMi: 194 }, // Channel Islands → Joshua Tree
  'mora|noca':  { durationMin: 160, distanceMi: 129 }, // Mount Rainier → North Cascades
  'chis|pinn':  { durationMin: 248, distanceMi: 238 }, // Channel Islands → Pinnacles
  'jotr|pinn':  { durationMin: 413, distanceMi: 385 }, // Joshua Tree → Pinnacles
  'lavo|pinn':  { durationMin: 341, distanceMi: 344 }, // Lassen Volcanic → Pinnacles
  'cave|sagu':  { durationMin: 446, distanceMi: 482 }, // Carlsbad Caverns → Saguaro
  'deva|sagu':  { durationMin: 521, distanceMi: 520 }, // Death Valley → Saguaro
  'jotr|yose':  { durationMin: 459, distanceMi: 425 }, // Joshua Tree → Yosemite
  'thro|wica':  { durationMin: 290, distanceMi: 295 }, // Theodore Roosevelt (Painted Canyon) → Wind Cave
  'glac|yell':  { durationMin: 400, distanceMi: 396 }, // Glacier (Apgar) → Yellowstone (Albright)
  'arch|blca':  { durationMin: 199, distanceMi: 191 }, // ARCH → BLCA (was 312min, +57%)
  'arch|care':  { durationMin: 139, distanceMi: 142 }, // ARCH → CARE (was 235min, +69%)
  'arch|grca':  { durationMin: 338, distanceMi: 331 }, // ARCH → GRCA (was 564min, +67%)
  'arch|grsa':  { durationMin: 361, distanceMi: 330 }, // ARCH → GRSA (was 564min, +56%)
  'arch|grte':  { durationMin: 483, distanceMi: 495 }, // ARCH → GRTE (was 705min, +46%)
  'arch|romo':  { durationMin: 314, distanceMi: 317 }, // ARCH → ROMO (was 418min, +33%)
  'arch|sagu':  { durationMin: 549, distanceMi: 579 }, // ARCH → SAGU (was 815min, +48%)
  'arch|whsa':  { durationMin: 564, distanceMi: 594 }, // ARCH → WHSA (was 825min, +46%)
  'arch|yell':  { durationMin: 580, distanceMi: 599 }, // YELL → ARCH (was 795min, +37%)
  'badl|blca':  { durationMin: 629, distanceMi: 628 }, // BADL → BLCA (was 954min, +52%)
  'badl|grsa':  { durationMin: 563, distanceMi: 611 }, // BADL → GRSA (was 893min, +59%)
  'badl|grte':  { durationMin: 497, distanceMi: 513 }, // BADL → GRTE (was 848min, +71%)
  'badl|romo':  { durationMin: 362, distanceMi: 364 }, // ROMO → BADL (was 598min, +65%)
  'badl|thro':  { durationMin: 287, distanceMi: 297 }, // BADL → THRO (was 438min, +53%)
  'badl|yell':  { durationMin: 520, distanceMi: 515 }, // YELL → BADL (was 812min, +56%)
  'bibe|cave':  { durationMin: 245, distanceMi: 254 }, // BIBE → CAVE (was 442min, +80%)
  'bibe|gumo':  { durationMin: 218, distanceMi: 236 }, // BIBE → GUMO (was 412min, +89%)
  'bibe|sagu':  { durationMin: 587, distanceMi: 643 }, // BIBE → SAGU (was 853min, +45%)
  'bibe|whsa':  { durationMin: 347, distanceMi: 387 }, // BIBE → WHSA (was 534min, +54%)
  'blca|brca':  { durationMin: 399, distanceMi: 381 }, // BRCA → BLCA (was 576min, +44%)
  'blca|cany':  { durationMin: 211, distanceMi: 199 }, // CANY → BLCA (was 324min, +54%)
  'blca|care':  { durationMin: 283, distanceMi: 277 }, // CARE → BLCA (was 455min, +61%)
  'blca|romo':  { durationMin: 288, distanceMi: 225 }, // ROMO → BLCA (was 434min, +51%)
  'blca|yell':  { durationMin: 648, distanceMi: 586 }, // YELL → BLCA (was 1025min, +58%)
  'brca|cany':  { durationMin: 346, distanceMi: 324 }, // BRCA → CANY (was 499min, +44%)
  'brca|care':  { durationMin: 137, distanceMi: 119 }, // BRCA → CARE (was 238min, +74%)
  'brca|deva':  { durationMin: 352, distanceMi: 392 }, // BRCA → DEVA (was 526min, +49%)
  'brca|grca':  { durationMin: 299, distanceMi: 287 }, // BRCA → GRCA (was 475min, +59%)
  'brca|grsa':  { durationMin: 570, distanceMi: 554 }, // BRCA → GRSA (was 840min, +47%)
  'brca|grte':  { durationMin: 504, distanceMi: 535 }, // BRCA → GRTE (was 691min, +37%)
  'brca|jotr':  { durationMin: 416, distanceMi: 442 }, // JOTR → BRCA (was 639min, +54%)
  'brca|meve':  { durationMin: 408, distanceMi: 397 }, // BRCA → MEVE (was 602min, +48%)
  'brca|pefo':  { durationMin: 379, distanceMi: 389 }, // BRCA → PEFO (was 563min, +49%)
  'brca|romo':  { durationMin: 514, distanceMi: 508 }, // ROMO → BRCA (was 683min, +33%)
  'brca|sagu':  { durationMin: 510, distanceMi: 535 }, // BRCA → SAGU (was 726min, +42%)
  'brca|seki':  { durationMin: 687, distanceMi: 707 }, // BRCA → SEKI (was 848min, +23%)
  'brca|whsa':  { durationMin: 707, distanceMi: 746 }, // BRCA → WHSA (was 1048min, +48%)
  'brca|yell':  { durationMin: 601, distanceMi: 638 }, // YELL → BRCA (was 780min, +30%)
  'brca|yose':  { durationMin: 518, distanceMi: 518 }, // YOSE → BRCA (was 893min, +72%)
  'cany|care':  { durationMin: 156, distanceMi: 156 }, // CANY → CARE (was 270min, +73%)
  'cany|deva':  { durationMin: 597, distanceMi: 662 }, // CANY → DEVA (was 838min, +40%)
  'cany|grca':  { durationMin: 330, distanceMi: 320 }, // CANY → GRCA (was 571min, +73%)
  'cany|grsa':  { durationMin: 345, distanceMi: 321 }, // CANY → GRSA (was 553min, +60%)
  'cany|grte':  { durationMin: 494, distanceMi: 503 }, // CANY → GRTE (was 716min, +45%)
  'cany|jotr':  { durationMin: 622, distanceMi: 658 }, // JOTR → CANY (was 961min, +55%)
  'cany|romo':  { durationMin: 327, distanceMi: 325 }, // ROMO → CANY (was 430min, +31%)
  'cany|sagu':  { durationMin: 541, distanceMi: 569 }, // CANY → SAGU (was 821min, +52%)
  'cany|whsa':  { durationMin: 556, distanceMi: 583 }, // CANY → WHSA (was 831min, +49%)
  'cany|yell':  { durationMin: 591, distanceMi: 607 }, // YELL → CANY (was 807min, +37%)
  'cany|zion':  { durationMin: 398, distanceMi: 382 }, // CANY → ZION (was 526min, +32%)
  'care|deva':  { durationMin: 425, distanceMi: 465 }, // CARE → DEVA (was 657min, +55%)
  'care|grba':  { durationMin: 239, distanceMi: 240 }, // CARE → GRBA (was 444min, +86%)
  'care|grca':  { durationMin: 384, distanceMi: 362 }, // CARE → GRCA (was 685min, +78%)
  'care|grsa':  { durationMin: 453, distanceMi: 450 }, // CARE → GRSA (was 719min, +59%)
  'care|grte':  { durationMin: 474, distanceMi: 489 }, // CARE → GRTE (was 693min, +46%)
  'care|jotr':  { durationMin: 489, distanceMi: 515 }, // JOTR → CARE (was 770min, +57%)
  'care|meve':  { durationMin: 266, distanceMi: 254 }, // CARE → MEVE (was 437min, +64%)
  'care|pefo':  { durationMin: 373, distanceMi: 375 }, // CARE → PEFO (was 701min, +88%)
  'care|romo':  { durationMin: 398, distanceMi: 404 }, // ROMO → CARE (was 562min, +41%)
  'care|sagu':  { durationMin: 595, distanceMi: 611 }, // CARE → SAGU (was 935min, +57%)
  'care|seki':  { durationMin: 761, distanceMi: 780 }, // CARE → SEKI (was 978min, +29%)
  'care|whsa':  { durationMin: 657, distanceMi: 684 }, // CARE → WHSA (was 1052min, +60%)
  'care|yell':  { durationMin: 570, distanceMi: 593 }, // YELL → CARE (was 783min, +37%)
  'care|yose':  { durationMin: 588, distanceMi: 601 }, // YOSE → CARE (was 1024min, +74%)
  'care|zion':  { durationMin: 219, distanceMi: 191 }, // CARE → ZION (was 345min, +58%)
  'chis|yose':  { durationMin: 318, distanceMi: 298 }, // YOSE → CHIS (was 394min, +24%)
  'cong|grsm':  { durationMin: 226, distanceMi: 225 }, // GRSM → CONG (was 277min, +23%)
  'crla|mora':  { durationMin: 441, distanceMi: 426 }, // MORA → CRLA (was 546min, +24%)
  'crla|pinn':  { durationMin: 506, distanceMi: 516 }, // PINN → CRLA (was 661min, +31%)
  'crla|yose':  { durationMin: 507, distanceMi: 500 }, // YOSE → CRLA (was 680min, +34%)
  'dena|gaar':  { durationMin: 134, distanceMi: 123 }, // GAAR → DENA (was 200min, +49%)
  'deva|jotr':  { durationMin: 256, distanceMi: 260 }, // JOTR → DEVA (was 449min, +75%)
  'deva|pinn':  { durationMin: 398, distanceMi: 381 }, // PINN → DEVA (was 591min, +48%)
  'deva|yose':  { durationMin: 235, distanceMi: 222 }, // YOSE → DEVA (was 389min, +66%)
  'gaar|kefj':  { durationMin: 520, distanceMi: 489 }, // GAAR → KEFJ (was 782min, +50%)
  'gaar|wrst':  { durationMin: 277, distanceMi: 266 }, // GAAR → WRST (was 419min, +51%)
  'glac|grte':  { durationMin: 524, distanceMi: 480 }, // GLAC → GRTE (was 757min, +44%)
  'glac|mora':  { durationMin: 547, distanceMi: 547 }, // GLAC → MORA (was 718min, +31%)
  'glac|noca':  { durationMin: 647, distanceMi: 661 }, // GLAC → NOCA (was 848min, +31%)
  'glac|olym':  { durationMin: 664, distanceMi: 681 }, // GLAC → OLYM (was 830min, +25%)
  'glac|thro':  { durationMin: 526, distanceMi: 558 }, // GLAC → THRO (was 866min, +65%)
  'grba|jotr':  { durationMin: 447, distanceMi: 478 }, // JOTR → GRBA (was 809min, +81%)
  'grba|pinn':  { durationMin: 674, distanceMi: 617 }, // PINN → GRBA (was 1013min, +50%)
  'grba|romo':  { durationMin: 572, distanceMi: 589 }, // ROMO → GRBA (was 823min, +44%)
  'grba|yell':  { durationMin: 536, distanceMi: 579 }, // YELL → GRBA (was 799min, +49%)
  'grca|jotr':  { durationMin: 346, distanceMi: 366 }, // JOTR → GRCA (was 497min, +44%)
  'grca|romo':  { durationMin: 647, distanceMi: 647 }, // ROMO → GRCA (was 977min, +51%)
  'grca|yose':  { durationMin: 602, distanceMi: 627 }, // YOSE → GRCA (was 890min, +48%)
  'grca|grsa':  { durationMin: 499, distanceMi: 479 }, // GRSA → GRCA (was 816min, +64%)
  'grsa|romo':  { durationMin: 270, distanceMi: 256 }, // ROMO → GRSA (was 447min, +66%)
  'grsm|maca':  { durationMin: 279, distanceMi: 235 }, // GRSM → MACA (was 349min, +25%)
  'grte|romo':  { durationMin: 459, distanceMi: 472 }, // ROMO → GRTE (was 727min, +58%)
  'jotr|meve':  { durationMin: 608, distanceMi: 636 }, // JOTR → MEVE (was 870min, +43%)
  'jotr|seki':  { durationMin: 393, distanceMi: 327 }, // JOTR → SEKI (was 511min, +30%)
  'jotr|zion':  { durationMin: 337, distanceMi: 342 }, // JOTR → ZION (was 529min, +57%)
  'lavo|yose':  { durationMin: 331, distanceMi: 302 }, // YOSE → LAVO (was 459min, +39%)
  'meve|romo':  { durationMin: 429, distanceMi: 400 }, // ROMO → MEVE (was 622min, +45%)
  'mora|redw':  { durationMin: 469, distanceMi: 458 }, // MORA → REDW (was 570min, +22%)
  'pinn|redw':  { durationMin: 453, distanceMi: 451 }, // PINN → REDW (was 588min, +30%)
  'pinn|seki':  { durationMin: 219, distanceMi: 200 }, // PINN → SEKI (was 329min, +50%)
  'pinn|yose':  { durationMin: 215, distanceMi: 179 }, // PINN → YOSE (was 331min, +54%)
  'redw|yose':  { durationMin: 490, distanceMi: 470 }, // YOSE → REDW (was 647min, +32%)
  'romo|thro':  { durationMin: 563, distanceMi: 586 }, // ROMO → THRO (was 823min, +46%)
  'romo|wica':  { durationMin: 330, distanceMi: 334 }, // ROMO → WICA (was 466min, +41%)
  'romo|yell':  { durationMin: 513, distanceMi: 489 }, // YELL → ROMO (was 871min, +70%)
  'deva|seki':  { durationMin: 401, distanceMi: 327 }, // SEKI → DEVA (was 550min, +37%)
  'seki|yose':  { durationMin: 152, distanceMi: 120 }, // YOSE → SEKI (was 218min, +43%)
  'thro|voya':  { durationMin: 538, distanceMi: 579 }, // VOYA → THRO (was 839min, +56%)
  'wica|yell':  { durationMin: 472, distanceMi: 444 }, // YELL → WICA (was 750min, +59%)
  'yose|zion':  { durationMin: 432, distanceMi: 445 }, // YOSE → ZION (was 747min, +73%)
  'blca|cave':  { durationMin: 628, distanceMi: 623 }, // BLCA → CAVE (was 1020min, +62%)
  'blca|grca':  { durationMin: 438, distanceMi: 416 }, // GRCA → BLCA (was 723min, +65%)
  'blca|grsa':  { durationMin: 210, distanceMi: 196 }, // GRSA → BLCA (was 364min, +73%)
  'blca|grte':  { durationMin: 542, distanceMi: 508 }, // GRTE → BLCA (was 881min, +63%)
  'blca|gumo':  { durationMin: 665, distanceMi: 634 }, // GUMO → BLCA (was 1109min, +67%)
  'blca|meve':  { durationMin: 183, distanceMi: 156 }, // MEVE → BLCA (was 262min, +43%)
  'blca|pefo':  { durationMin: 373, distanceMi: 354 }, // BLCA → PEFO (was 569min, +53%)
  'blca|sagu':  { durationMin: 672, distanceMi: 628 }, // BLCA → SAGU (was 970min, +44%)
  'blca|whsa':  { durationMin: 566, distanceMi: 556 }, // BLCA → WHSA (was 821min, +45%)
  'blca|wica':  { durationMin: 595, distanceMi: 598 }, // BLCA → WICA (was 822min, +38%)
  'blca|zion':  { durationMin: 454, distanceMi: 478 }, // ZION → BLCA (was 601min, +32%)
  'cave|meve':  { durationMin: 557, distanceMi: 570 }, // MEVE → CAVE (was 871min, +56%)
  'cave|pefo':  { durationMin: 481, distanceMi: 488 }, // PEFO → CAVE (was 730min, +52%)
  'cave|whsa':  { durationMin: 206, distanceMi: 188 }, // CAVE → WHSA (was 349min, +69%)
  'chis|deva':  { durationMin: 282, distanceMi: 280 }, // CHIS → DEVA (was 436min, +55%)
  'chis|grba':  { durationMin: 569, distanceMi: 625 }, // CHIS → GRBA (was 813min, +43%)
  'chis|seki':  { durationMin: 252, distanceMi: 241 }, // SEKI → CHIS (was 315min, +25%)
  'crla|grba':  { durationMin: 651, distanceMi: 674 }, // GRBA → CRLA (was 1170min, +80%)
  'crla|lavo':  { durationMin: 236, distanceMi: 222 }, // LAVO → CRLA (was 364min, +54%)
  'crla|noca':  { durationMin: 522, distanceMi: 531 }, // NOCA → CRLA (was 611min, +17%)
  'crla|olym':  { durationMin: 492, distanceMi: 473 }, // OLYM → CRLA (was 617min, +25%)
  'crla|redw':  { durationMin: 202, distanceMi: 167 }, // REDW → CRLA (was 288min, +43%)
  'crla|seki':  { durationMin: 571, distanceMi: 584 }, // SEKI → CRLA (was 726min, +27%)
  'dena|kefj':  { durationMin: 273, distanceMi: 243 }, // DENA → KEFJ (was 400min, +47%)
  'dena|wrst':  { durationMin: 250, distanceMi: 228 }, // WRST → DENA (was 376min, +50%)
  'deva|grba':  { durationMin: 347, distanceMi: 367 }, // DEVA → GRBA (was 676min, +95%)
  'deva|grca':  { durationMin: 387, distanceMi: 393 }, // DEVA → GRCA (was 593min, +53%)
  'deva|lavo':  { durationMin: 505, distanceMi: 491 }, // DEVA → LAVO (was 811min, +61%)
  'deva|meve':  { durationMin: 625, distanceMi: 649 }, // DEVA → MEVE (was 941min, +51%)
  'deva|redw':  { durationMin: 740, distanceMi: 706 }, // REDW → DEVA (was 1041min, +41%)
  'drto|ever':  { durationMin: 228, distanceMi: 174 }, // EVER → DRTO (was 314min, +38%)
  'grba|grca':  { durationMin: 440, distanceMi: 432 }, // GRCA → GRBA (was 768min, +75%)
  'grba|grsa':  { durationMin: 614, distanceMi: 628 }, // GRSA → GRBA (was 952min, +55%)
  'grba|grte':  { durationMin: 479, distanceMi: 496 }, // GRTE → GRBA (was 745min, +56%)
  'grba|lavo':  { durationMin: 523, distanceMi: 535 }, // GRBA → LAVO (was 924min, +77%)
  'grba|meve':  { durationMin: 435, distanceMi: 447 }, // GRBA → MEVE (was 677min, +56%)
  'grba|pefo':  { durationMin: 509, distanceMi: 531 }, // GRBA → PEFO (was 847min, +66%)
  'grba|sagu':  { durationMin: 640, distanceMi: 677 }, // GRBA → SAGU (was 1010min, +58%)
  'grba|seki':  { durationMin: 707, distanceMi: 608 }, // SEKI → GRBA (was 1018min, +44%)
  'grba|zion':  { durationMin: 149, distanceMi: 156 }, // GRBA → ZION (was 303min, +103%)
  'grca|meve':  { durationMin: 312, distanceMi: 298 }, // GRCA → MEVE (was 501min, +61%)
  'grca|pefo':  { durationMin: 191, distanceMi: 205 }, // GRCA → PEFO (was 264min, +38%)
  'grca|seki':  { durationMin: 662, distanceMi: 622 }, // SEKI → GRCA (was 777min, +17%)
  'grca|zion':  { durationMin: 284, distanceMi: 254 }, // GRCA → ZION (was 429min, +51%)
  'grsa|grte':  { durationMin: 648, distanceMi: 636 }, // GRTE → GRSA (was 936min, +44%)
  'grsa|meve':  { durationMin: 226, distanceMi: 202 }, // GRSA → MEVE (was 366min, +62%)
  'grsa|pefo':  { durationMin: 415, distanceMi: 390 }, // GRSA → PEFO (was 569min, +37%)
  'grsa|sagu':  { durationMin: 615, distanceMi: 676 }, // GRSA → SAGU (was 850min, +38%)
  'grsa|whsa':  { durationMin: 404, distanceMi: 407 }, // GRSA → WHSA (was 647min, +60%)
  'grsa|wica':  { durationMin: 527, distanceMi: 580 }, // GRSA → WICA (was 761min, +44%)
  'grsa|zion':  { durationMin: 567, distanceMi: 541 }, // GRSA → ZION (was 877min, +55%)
  'grte|meve':  { durationMin: 619, distanceMi: 625 }, // GRTE → MEVE (was 902min, +46%)
  'grte|thro':  { durationMin: 537, distanceMi: 524 }, // GRTE → THRO (was 724min, +35%)
  'grte|wica':  { durationMin: 439, distanceMi: 466 }, // GRTE → WICA (was 714min, +63%)
  'grte|zion':  { durationMin: 488, distanceMi: 536 }, // GRTE → ZION (was 645min, +32%)
  'gumo|meve':  { durationMin: 597, distanceMi: 582 }, // GUMO → MEVE (was 961min, +61%)
  'gumo|pefo':  { durationMin: 519, distanceMi: 505 }, // GUMO → PEFO (was 820min, +58%)
  'gumo|sagu':  { durationMin: 499, distanceMi: 459 }, // GUMO → SAGU (was 594min, +19%)
  'gumo|whsa':  { durationMin: 267, distanceMi: 149 }, // GUMO → WHSA (was 438min, +64%)
  'indu|isro':  { durationMin: 435, distanceMi: 449 }, // ISRO → INDU (was 576min, +32%)
  'kefj|wrst':  { durationMin: 334, distanceMi: 314 }, // WRST → KEFJ (was 489min, +46%)
  'lavo|redw':  { durationMin: 255, distanceMi: 224 }, // REDW → LAVO (was 346min, +36%)
  'lavo|seki':  { durationMin: 395, distanceMi: 386 }, // SEKI → LAVO (was 505min, +28%)
  'meve|pefo':  { durationMin: 211, distanceMi: 216 }, // MEVE → PEFO (was 305min via VRC, +45%)
  'meve|whsa':  { durationMin: 475, distanceMi: 489 }, // MEVE → WHSA (was 700min, +47%)
  'meve|zion':  { durationMin: 383, distanceMi: 360 }, // ZION → MEVE (was 590min, +54%)
  'olym|redw':  { durationMin: 519, distanceMi: 505 }, // REDW → OLYM (was 639min, +23%)
  'pefo|zion':  { durationMin: 356, distanceMi: 353 }, // ZION → PEFO (was 508min, +43%)
  'redw|seki':  { durationMin: 543, distanceMi: 545 }, // SEKI → REDW (was 693min, +28%)
  'sagu|zion':  { durationMin: 487, distanceMi: 499 }, // ZION → SAGU (was 671min, +38%)
};

export interface ParkDistance {
  parkCode: string;
  distanceMi: number;
  durationMin: number;
}
export type ParkDistances = Record<string, ParkDistance[]>;

interface VisitorCenter {
  parkCode: string;
  name: string;
  latitude: string;
  longitude: string;
}

interface ParkPoint {
  parkCode: string;
  lat: number;
  lon: number;
}

type RouteResult = { distanceMi: number; durationMin: number } | null;

function toRad(deg: number) { return deg * Math.PI / 180; }

function haversineMi(a: ParkPoint, b: ParkPoint): number {
  const R = 3958.8;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const s = Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

// Valhalla returns shapes as polyline6 (factor 1e6, lat/lon order) by default.
function decodePolyline6(encoded: string): [number, number][] {
  const coords: [number, number][] = [];
  let index = 0, lat = 0, lng = 0;
  while (index < encoded.length) {
    for (const isLat of [true, false]) {
      let result = 0, shift = 0, b: number;
      do {
        b = encoded.charCodeAt(index++) - 63;
        result |= (b & 0x1f) << shift;
        shift += 5;
      } while (b >= 0x20);
      const d = result & 1 ? ~(result >> 1) : result >> 1;
      if (isLat) lat += d; else lng += d;
    }
    coords.push([lng / 1e6, lat / 1e6]); // [lon, lat] for GeoJSON
  }
  return coords;
}

// Ramer-Douglas-Peucker line simplification (epsilon in degrees, ~0.001 ≈ 100 m).
function rdpSimplify(pts: [number, number][], eps: number): [number, number][] {
  if (pts.length <= 2) return pts;
  const [x1, y1] = pts[0], [x2, y2] = pts[pts.length - 1];
  const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy);
  let maxD = 0, maxI = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i];
    const d = len === 0
      ? Math.hypot(px - x1, py - y1)
      : Math.abs(dy * px - dx * py + x2 * y1 - y2 * x1) / len;
    if (d > maxD) { maxD = d; maxI = i; }
  }
  if (maxD > eps) {
    return [...rdpSimplify(pts.slice(0, maxI + 1), eps).slice(0, -1), ...rdpSimplify(pts.slice(maxI), eps)];
  }
  return [pts[0], pts[pts.length - 1]];
}

async function valhallaRouteShape(src: ParkPoint, tgt: ParkPoint): Promise<[number, number][] | null> {
  try {
    const res = await fetch(`${VALHALLA}/route`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        locations: [
          { lon: src.lon, lat: src.lat, type: 'break' },
          { lon: tgt.lon, lat: tgt.lat, type: 'break' },
        ],
        costing: 'auto',
      }),
    });
    if (!res.ok) return null;
    const data = await res.json() as { trip?: { legs?: { shape?: string }[] } };
    const shape = data.trip?.legs?.[0]?.shape;
    if (!shape) return null;
    return rdpSimplify(decodePolyline6(shape), 0.001);
  } catch {
    return null;
  }
}

async function valhallaMatrix(sources: ParkPoint[], targets: ParkPoint[]): Promise<RouteResult[][]> {
  const res = await fetch(`${VALHALLA}/sources_to_targets`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sources: sources.map(p => ({ lon: p.lon, lat: p.lat })),
      targets: targets.map(p => ({ lon: p.lon, lat: p.lat })),
      costing: 'auto',
      // ignore_access allows the matrix to reach visitor centers on service roads
      // (e.g. highway=service spurs), which Valhalla's cost-matrix otherwise marks
      // as restricted for through-traffic and returns null even when /route succeeds.
      costing_options: { auto: { ignore_access: true } },
      units: 'miles',
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Valhalla ${res.status}: ${text}`);
  }

  const data = await res.json() as {
    sources_to_targets: { time: number | null; distance: number | null }[][];
  };

  return data.sources_to_targets.map(row =>
    row.map(cell =>
      cell.time != null && cell.distance != null
        ? { distanceMi: cell.distance, durationMin: Math.round(cell.time / 60) }
        : null,
    ),
  );
}

// Route a batch of source × target pairs. On failure, retries each pair
// individually. For a 1×1 matrix null, falls back to /route — the matrix can
// return null when either endpoint is on a highway=service spur even with
// ignore_access set, while the point-to-point router handles it correctly.
async function routeBatch(
  sources: ParkPoint[],
  targets: ParkPoint[],
  out: Map<string, Map<string, RouteResult>>,
  stats: { routed: number; nulls: number; errors: number },
): Promise<void> {
  try {
    const matrix = await valhallaMatrix(sources, targets);
    for (let si = 0; si < sources.length; si++) {
      for (let ti = 0; ti < targets.length; ti++) {
        const cell = matrix[si][ti];
        if (cell !== null) {
          out.get(sources[si].parkCode)!.set(targets[ti].parkCode, cell);
          stats.routed++;
        } else if (sources.length === 1 && targets.length === 1) {
          // Matrix null on a 1×1 pair — fall back to /route.
          const shape = await valhallaRouteShape(sources[0], targets[0]);
          if (shape) {
            // Re-issue as /route to get distance + duration (shape call strips them).
            const res = await fetch(`${VALHALLA}/route`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                locations: [
                  { lon: sources[0].lon, lat: sources[0].lat, type: 'break' },
                  { lon: targets[0].lon, lat: targets[0].lat, type: 'break' },
                ],
                costing: 'auto', units: 'miles',
              }),
            });
            if (res.ok) {
              const data = await res.json() as { trip?: { summary?: { length?: number; time?: number } } };
              const s = data.trip?.summary;
              if (s?.length && s.time) {
                out.get(sources[0].parkCode)!.set(targets[0].parkCode,
                  { distanceMi: s.length, durationMin: Math.round(s.time / 60) });
                stats.routed++;
                console.warn(`  ↩ ${sources[0].parkCode}→${targets[0].parkCode}: matrix null, /route ok`);
                return;
              }
            }
          }
          out.get(sources[0].parkCode)!.set(targets[0].parkCode, null);
          stats.nulls++;
        } else {
          // Null in a batch larger than 1×1 — retry this cell individually so the
          // /route fallback above gets a chance to run. VCs on park interior roads
          // (service spurs, one-way loops) frequently return null from the matrix
          // even with ignore_access set, while the point-to-point /route succeeds.
          await routeBatch([sources[si]], [targets[ti]], out, stats);
        }
      }
    }
  } catch (err) {
    if (sources.length === 1 && targets.length === 1) {
      out.get(sources[0].parkCode)!.set(targets[0].parkCode, null);
      stats.errors++;
      console.warn(`  ⚠ ${sources[0].parkCode}→${targets[0].parkCode}: ${(err as Error).message}`);
      return;
    }
    for (const src of sources) {
      for (const tgt of targets) {
        await routeBatch([src], [tgt], out, stats);
      }
    }
  }
}

function applyManualOverrides(result: ParkDistances): number {
  let count = 0;
  for (const [srcCode, neighbours] of Object.entries(result)) {
    for (const n of neighbours) {
      const key = [srcCode, n.parkCode].sort().join('|');
      const override = GOOGLE_MAPS_OVERRIDES[key];
      if (!override) continue;
      console.log(`  ↻ ${srcCode}→${n.parkCode}: ${n.durationMin}min→${override.durationMin}min (${Math.round(n.distanceMi)}mi→${override.distanceMi}mi)`);
      n.durationMin = override.durationMin;
      n.distanceMi  = override.distanceMi;
      count++;
    }
  }
  for (const neighbours of Object.values(result)) {
    neighbours.sort((a, b) => a.durationMin - b.durationMin);
  }
  return count;
}

async function main() {
  const force = process.argv.includes('--force');
  if (!force && existsSync(OUT_FILE) && existsSync(ROUTES_FILE)) {
    console.log('✓ Output files already exist (run with --force to refresh)');
    return;
  }

  const vcs: VisitorCenter[] = JSON.parse(readFileSync(VC_FILE, 'utf-8'));

  // Build set of true National Park codes from boundaries (UNIT_NAME ends with "National Park")
  const boundariesRaw = JSON.parse(readFileSync(BOUNDARIES_FILE, 'utf-8')) as {
    features: { properties: { UNIT_CODE: string; UNIT_NAME: string } }[];
  };
  const nationalParkCodes = new Set(
    boundariesRaw.features
      .filter(f =>
        f.properties.UNIT_NAME.endsWith('National Park') ||
        f.properties.UNIT_NAME.includes('National Park & Preserve') ||
        f.properties.UNIT_NAME.includes('National Park and Preserve'),
      )
      .map(f => f.properties.UNIT_CODE.toLowerCase()),
  );
  // NPS API uses combined codes not present in boundaries as separate entries
  nationalParkCodes.add('seki'); // Sequoia & Kings Canyon NPs share one NPS API code
  console.log(`${nationalParkCodes.size} true National Parks from boundaries`);

  // VCs excluded from routing — either seasonally closed, only accessible by boat/plane,
  // reachable only via roads that are impassable for normal vehicles, or deep inside the park
  // via slow access roads that make them poor representative routing points.
  const SKIP_VC_NAMES = new Set([
    'Alpine Visitor Center',                             // ROMO — Trail Ridge Rd, seasonal closure
    'Hans Flat Ranger Station',                         // CANY — 46 mi of rough dirt road off UT-24
    'Garden Key Visitor Center',                        // DRTO — boat/seaplane only
    'San Miguel Island Ranger and Visitor Contact Station', // CHIS — island, boat only
    'Santa Barbara Island Visitor Center',              // CHIS — island, boat only
    'Santa Rosa Island Visitor Contact Station',        // CHIS — island, boat only
    'Scorpion Ranch Visitor Center on Santa Cruz Island', // CHIS — island, boat only
    'Visitor Center Anacapa Island',                    // CHIS — island, boat only
    'Golden West Visitor Center',                       // NOCA — Stehekin, boat/floatplane only
    'Mesa Verde Museum',                                // MEVE — 15+ mi of slow switchbacks inside park; VRC at entrance is better
  ]);

  // Collect every valid VC per park.
  // For each park-pair we route between whichever two VCs have the shortest haversine distance,
  // so parks with multiple units (e.g. THRO N/S, Saguaro E/W) automatically use the most
  // convenient entrance for each destination without any manual overrides.
  const parkVCs = new Map<string, ParkPoint[]>();
  for (const vc of vcs) {
    if (!nationalParkCodes.has(vc.parkCode)) continue;
    if (SKIP_VC_NAMES.has(vc.name)) continue;
    const lat = parseFloat(vc.latitude);
    const lon = parseFloat(vc.longitude);
    if (!isFinite(lat) || !isFinite(lon) || lat === 0 || lon === 0) continue;
    if (!parkVCs.has(vc.parkCode)) parkVCs.set(vc.parkCode, []);
    parkVCs.get(vc.parkCode)!.push({ parkCode: vc.parkCode, lat, lon });
  }

  const parkCodes = [...parkVCs.keys()];
  console.log(`${parkCodes.length} parks with valid visitor center coordinates`);

  try {
    const status = await fetch(`${VALHALLA}/status`);
    if (!status.ok) throw new Error('not OK');
    console.log('✓ Valhalla reachable');
  } catch {
    console.error('✗ Valhalla not reachable at', VALHALLA);
    console.error('  Start with: finch run -d --name valhalla -p 8002:8002 \\');
    console.error('    -v $(pwd)/valhalla-data:/custom_files -e use_tiles_ignore_pbf=True \\');
    console.error('    -e serve_tiles=True ghcr.io/valhalla/valhalla-scripted:latest build_tiles');
    process.exit(1);
  }

  // For each ordered park-pair, find the two VCs with the minimum haversine distance and
  // record them. This automatically selects the right unit for multi-unit parks (THRO N/S,
  // Saguaro E/W, etc.) without any manual curation.
  // Key: "srcCode|tgtCode"  — directional so each side can use a different VC.
  interface PairVC { srcVC: ParkPoint; tgtVC: ParkPoint }
  const pairVCs = new Map<string, PairVC>();
  let totalPairs = 0;

  for (const srcCode of parkCodes) {
    const srcVCList = parkVCs.get(srcCode)!;
    for (const tgtCode of parkCodes) {
      if (tgtCode === srcCode) continue;
      const tgtVCList = parkVCs.get(tgtCode)!;
      let bestSrcVC = srcVCList[0], bestTgtVC = tgtVCList[0], bestDist = Infinity;
      for (const sv of srcVCList) {
        for (const tv of tgtVCList) {
          const d = haversineMi(sv, tv);
          if (d < bestDist) { bestDist = d; bestSrcVC = sv; bestTgtVC = tv; }
        }
      }
      if (bestDist <= MAX_HAVERSINE_MI) {
        pairVCs.set(`${srcCode}|${tgtCode}`, { srcVC: bestSrcVC, tgtVC: bestTgtVC });
        totalPairs++;
      }
    }
  }
  const isolated = parkCodes.filter(c => !parkCodes.some(t => pairVCs.has(`${c}|${t}`)));
  console.log(`${totalPairs} pairs within ${MAX_HAVERSINE_MI} mi haversine (${isolated.length} parks with no reachable neighbours — islands/remote Alaska)`);

  // Initialise result maps
  const out = new Map<string, Map<string, RouteResult>>();
  for (const code of parkCodes) out.set(code, new Map());

  const stats = { routed: 0, nulls: 0, errors: 0 };

  // Group pairs by their source VC so we can batch one source VC against many target VCs.
  // A park with multiple VCs may appear as several source groups (one per distinct VC used).
  const vcKey = (p: ParkPoint) => `${p.lat},${p.lon}`;
  const batchBySrcVC = new Map<string, { srcVC: ParkPoint; tgtVCs: ParkPoint[] }>();
  for (const { srcVC, tgtVC } of pairVCs.values()) {
    const k = vcKey(srcVC);
    if (!batchBySrcVC.has(k)) batchBySrcVC.set(k, { srcVC, tgtVCs: [] });
    batchBySrcVC.get(k)!.tgtVCs.push(tgtVC);
  }

  let srcsDone = 0;
  for (const { srcVC, tgtVCs } of batchBySrcVC.values()) {
    for (let ti = 0; ti < tgtVCs.length; ti += BATCH_TGT) {
      await routeBatch([srcVC], tgtVCs.slice(ti, ti + BATCH_TGT), out, stats);
    }
    srcsDone++;
    if (srcsDone % 50 === 0 || srcsDone === batchBySrcVC.size) {
      console.log(`  ${srcsDone}/${batchBySrcVC.size} source VCs — ${stats.routed} routed, ${stats.nulls} nulls, ${stats.errors} errors`);
    }
  }

  // Collate results: for each park, collect routed neighbours sorted by drive time
  const result: ParkDistances = {};
  for (const srcCode of parkCodes) {
    const neighbours: ParkDistance[] = [];
    for (const [key, cell] of out.get(srcCode)!) {
      if (pairVCs.has(`${srcCode}|${key}`) && cell) {
        neighbours.push({ parkCode: key, ...cell });
      }
    }
    neighbours.sort((a, b) => a.durationMin - b.durationMin);
    result[srcCode] = neighbours;
  }

  const overrides = applyManualOverrides(result);
  console.log(`✓ Applied ${overrides} manual Google Maps overrides`);

  mkdirSync(resolve(OUT_FILE, '..'), { recursive: true });
  writeFileSync(OUT_FILE, JSON.stringify(result));
  console.log(`✓ Wrote park-distances.json — ${stats.routed} routed, ${stats.nulls} no-road, ${stats.errors} errors`);

  // Fetch actual road geometry for each unique routable pair.
  // Use the same VC coordinates that were selected during routing.
  const seenPairs = new Set<string>();
  const validPairs: { src: ParkPoint; tgt: ParkPoint; distanceMi: number; durationMin: number }[] = [];
  for (const [srcCode, neighbours] of Object.entries(result)) {
    for (const n of neighbours) {
      const key = [srcCode, n.parkCode].sort().join('|');
      if (seenPairs.has(key)) continue;
      seenPairs.add(key);
      const pair = pairVCs.get(`${srcCode}|${n.parkCode}`);
      if (!pair) continue;
      validPairs.push({ src: pair.srcVC, tgt: pair.tgtVC, distanceMi: n.distanceMi, durationMin: n.durationMin });
    }
  }

  console.log(`Fetching ${validPairs.length} route shapes from Valhalla…`);
  const routeFeatures: { type: 'Feature'; properties: object; geometry: object }[] = [];
  for (let i = 0; i < validPairs.length; i++) {
    const { src, tgt, distanceMi, durationMin } = validPairs[i];
    const coords = await valhallaRouteShape(src, tgt);
    if (coords) {
      routeFeatures.push({
        type: 'Feature',
        properties: { srcCode: src.parkCode, tgtCode: tgt.parkCode, distanceMi, durationMin },
        geometry: { type: 'LineString', coordinates: coords },
      });
    }
    if ((i + 1) % 25 === 0 || i === validPairs.length - 1) {
      console.log(`  ${i + 1}/${validPairs.length} shapes (${routeFeatures.length} ok)`);
    }
  }

  writeFileSync(ROUTES_FILE, JSON.stringify({ type: 'FeatureCollection', features: routeFeatures }));
  console.log(`✓ Wrote park-routes.geojson — ${routeFeatures.length} routes`);
}

main().catch(err => { console.error(err); process.exit(1); });
