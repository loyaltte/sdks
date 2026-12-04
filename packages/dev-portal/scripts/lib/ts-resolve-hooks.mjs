// Metro resolves extensionless imports ("./errors"); Node ESM does not. This hook lets the sample runner load the SDK's
// TypeScript source exactly as Metro does, without touching the package's import style.
export async function resolve(specifier, context, next) {
  try {
    return await next(specifier, context);
  } catch (error) {
    if (error?.code === "ERR_MODULE_NOT_FOUND" && /^\.\.?\//.test(specifier) && !/\.\w+$/.test(specifier)) {
      return next(`${specifier}.ts`, context);
    }
    throw error;
  }
}
