// Loads every runtime entry of the built package with Node's own ESM loader,
// which needs the `.js` on every relative import. Run after `bun run build`.
const entries = [
  "../dist/client/index.js",
  "../dist/adapters/clerk.js",
  "../dist/adapters/workos.js",
  "../dist/adapters/valeonIdentity.js",
  "../dist/adapters/convexAuth.js",
  "../dist/rls/index.js",
  "../dist/component/convex.config.js",
];
for (const entry of entries) {
  const mod = await import(new URL(entry, import.meta.url).href);
  console.log(`ok ${entry.slice(3)}: ${Object.keys(mod).sort().join(", ")}`);
}
