// The hole-rule slices predate R2.1; their bodies are plain boxes with sharp edges, so they scan the hole rules only.
import { scan } from "../../src/app/actions.js";

export const HOLE_RULES = ["R2.2", "R3.5"];
export const scanHoles = (host, args = {}) => scan(host, { ...args, rules: HOLE_RULES });
