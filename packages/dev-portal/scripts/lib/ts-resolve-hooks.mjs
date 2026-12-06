// Metro resolves extensionless imports ("./errors"); Node ESM does not. This hook lets the sample runner load the SDK's
// TypeScript source exactly as Metro does, without touching the package's import style.
// The Node server SDK samples import the published names: point them at the monorepo source, and Express at a stand-in.
const REDIRECTS = {
  "@loyaltte/node": new URL("../../../sdk-node/src/index.ts", import.meta.url).href,
  express: new URL("./fake-express.mjs", import.meta.url).href,
};
export async function resolve(specifier, context, next) {
  if (REDIRECTS[specifier]) return next(REDIRECTS[specifier], context);
  try {
    return await next(specifier, context);
  } catch (error) {
    if (error?.code === "ERR_MODULE_NOT_FOUND" && /^\.\.?\//.test(specifier) && !/\.\w+$/.test(specifier)) {
      return next(`${specifier}.ts`, context);
    }
    // the Node server SDK writes "./client.js" for client.ts
    if (error?.code === "ERR_MODULE_NOT_FOUND" && /^\.\.?\/.*\.js$/.test(specifier)) {
      return next(specifier.replace(/\.js$/, ".ts"), context);
    }
    throw error;
  }
}
