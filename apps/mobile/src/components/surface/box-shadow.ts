// Splits a CSS box-shadow list into its outer and inset layers. Pure so it
// is unit-testable (the Gradient3D component draws each half on a different
// view; see gradient-3d.tsx).

// Commas inside rgba()/hsl() are not layer separators.
function splitLayers(shadows: string): string[] {
  const layers: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of shadows) {
    if (char === "(") {
      depth += 1;
    } else if (char === ")") {
      depth -= 1;
    }
    if (char === "," && depth === 0) {
      layers.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  if (current.trim()) {
    layers.push(current.trim());
  }
  return layers;
}

type Layers = Readonly<{ inset: string; outer: string }>;
const recipes = new Map<string, Layers>();
const maxRecipes = 128;

export function splitBoxShadow(shadows: string): Layers {
  const cached = recipes.get(shadows);
  if (cached) {
    return cached;
  }
  const inset: string[] = [];
  const outer: string[] = [];
  for (const layer of splitLayers(shadows)) {
    if (/^inset\b/.test(layer)) {
      inset.push(layer);
    } else {
      outer.push(layer);
    }
  }
  const layers = Object.freeze({
    inset: inset.join(", "),
    outer: outer.join(", "),
  });
  if (recipes.size >= maxRecipes) {
    const oldest = recipes.keys().next();
    if (!oldest.done) {
      recipes.delete(oldest.value);
    }
  }
  recipes.set(shadows, layers);
  return layers;
}
