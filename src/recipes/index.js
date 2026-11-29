// Fix recipe registry, keyed by the id of a finding's fix.
import { applyTeardrop } from "./teardrop.js";
import { applyRoofBridge } from "./roof.js";
import { applyCounterboreBridges } from "./counterbore.js";
import { applyRibThreads } from "./ribthreads.js";
import { applySeamTeardrop } from "./seam-teardrop.js";
import { applyZipTie, applyZipTiePoints, applyZipTieChannelsAt } from "./ziptie.js";
import { applyFilletVertical, applyChamferBottom } from "./edges.js";
import { applyChamferUnderside } from "./overhang.js";

export const RECIPES = { teardrop: applyTeardrop, roof: applyRoofBridge, counterbore: applyCounterboreBridges, ribthreads: applyRibThreads, seamTeardrop: applySeamTeardrop, ziptie: applyZipTie, zipTiePoints: applyZipTiePoints, zipTieChannelsAt: applyZipTieChannelsAt, filletVertical: applyFilletVertical, chamferBottom: applyChamferBottom, chamferUnderside: applyChamferUnderside };
