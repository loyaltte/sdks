// A small JSON Schema validator for the subset the SDK spec uses (D-321). It is deliberately strict about what
// it does not know: an unsupported keyword throws, so a spec change can never be silently "validated" by
// nothing. Zero dependencies, so any SDK author only needs `node`.

const IGNORED = new Set([
  "description",
  "title",
  "examples",
  "example",
  "default",
  "format",
  "deprecated",
  "readOnly",
  "writeOnly",
  "x-scope",
  "x-idempotent",
  "summary",
  "externalDocs",
  "xml",
]);

function typeOf(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (Number.isInteger(value)) return "integer";
  return typeof value; // string, number, boolean, object
}

function typeMatches(want, value) {
  const have = typeOf(value);
  return want === have || (want === "number" && have === "integer");
}

/** @returns {string[]} problems, each "path: what is wrong"; empty when valid. */
export function validate(schema, value, spec, path = "$") {
  if (schema === true || schema === undefined) return [];
  if (schema === false) return [`${path}: not allowed`];
  if (schema.$ref) {
    const name = schema.$ref.replace("#/components/schemas/", "");
    const target = spec?.components?.schemas?.[name];
    if (!target) throw new Error(`unknown $ref ${schema.$ref}`);
    return validate(target, value, spec, path);
  }
  const problems = [];
  for (const key of Object.keys(schema)) {
    if (IGNORED.has(key)) continue;
    const want = schema[key];
    switch (key) {
      case "type": {
        const types = Array.isArray(want) ? want : [want];
        if (!types.some((t) => typeMatches(t, value)))
          problems.push(`${path}: expected ${types.join(" or ")}, got ${typeOf(value)}`);
        break;
      }
      case "enum":
        if (!want.some((v) => JSON.stringify(v) === JSON.stringify(value)))
          problems.push(`${path}: must be one of ${want.map((v) => JSON.stringify(v)).join(", ")}`);
        break;
      case "const":
        if (JSON.stringify(want) !== JSON.stringify(value))
          problems.push(`${path}: must be ${JSON.stringify(want)}`);
        break;
      case "anyOf":
      case "oneOf": {
        const results = want.map((s) => validate(s, value, spec, path));
        const ok = results.filter((r) => r.length === 0).length;
        if (key === "anyOf" ? ok === 0 : ok !== 1)
          problems.push(
            `${path}: matches none of the allowed shapes (${results.map((r) => r[0]).join(" | ")})`,
          );
        break;
      }
      case "allOf":
        for (const s of want) problems.push(...validate(s, value, spec, path));
        break;
      case "pattern":
        if (typeof value === "string" && !new RegExp(want, "u").test(value))
          problems.push(`${path}: doesn't match ${want}`);
        break;
      case "minLength":
        if (typeof value === "string" && [...value].length < want)
          problems.push(`${path}: shorter than ${want}`);
        break;
      case "maxLength":
        if (typeof value === "string" && [...value].length > want)
          problems.push(`${path}: longer than ${want}`);
        break;
      case "minimum":
        if (typeof value === "number" && value < want) problems.push(`${path}: below ${want}`);
        break;
      case "maximum":
        if (typeof value === "number" && value > want) problems.push(`${path}: above ${want}`);
        break;
      case "exclusiveMinimum":
        if (typeof value === "number" && value <= want) problems.push(`${path}: not above ${want}`);
        break;
      case "exclusiveMaximum":
        if (typeof value === "number" && value >= want) problems.push(`${path}: not below ${want}`);
        break;
      case "minItems":
        if (Array.isArray(value) && value.length < want)
          problems.push(`${path}: fewer than ${want} items`);
        break;
      case "maxItems":
        if (Array.isArray(value) && value.length > want)
          problems.push(`${path}: more than ${want} items`);
        break;
      case "items":
        if (Array.isArray(value))
          value.forEach((v, i) => problems.push(...validate(want, v, spec, `${path}[${i}]`)));
        break;
      case "required":
        if (value && typeof value === "object" && !Array.isArray(value)) {
          for (const name of want) if (!(name in value)) problems.push(`${path}.${name}: required`);
        }
        break;
      case "properties":
        if (value && typeof value === "object" && !Array.isArray(value)) {
          for (const [name, sub] of Object.entries(want)) {
            if (name in value)
              problems.push(...validate(sub, value[name], spec, `${path}.${name}`));
          }
        }
        break;
      case "propertyNames":
        if (value && typeof value === "object" && !Array.isArray(value)) {
          for (const name of Object.keys(value))
            problems.push(...validate(want, name, spec, `${path}{${name}}`));
        }
        break;
      case "additionalProperties":
        if (value && typeof value === "object" && !Array.isArray(value)) {
          const known = new Set(Object.keys(schema.properties ?? {}));
          for (const [name, v] of Object.entries(value)) {
            if (known.has(name)) continue;
            if (want === false) problems.push(`${path}.${name}: not allowed`);
            else if (typeof want === "object")
              problems.push(...validate(want, v, spec, `${path}.${name}`));
          }
        }
        break;
      default:
        throw new Error(
          `schema keyword "${key}" at ${path} is not supported by the contract validator; extend mock/schema.mjs`,
        );
    }
  }
  return problems;
}
