// Checks an answer against the example the spec gives for it (D-328). The Server API's answers are documented
// with examples, not schemas, so the mock holds itself to them: same keys, same kinds of value. `null` in either
// place is fine (a nullable field); an empty array in the example accepts any items; non-empty arrays are
// checked item by item against the example's first item. Zero dependencies.

const kind = (v) =>
  v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "number" : typeof v;

/** @returns {string[]} problems, each "path: what is wrong"; empty when the answer has the example's shape. */
export function shapeProblems(example, actual, path = "$") {
  if (example === null || example === undefined || actual === null) return [];
  const want = kind(example);
  const have = kind(actual);
  if (want !== have) return [`${path}: the spec's example has a ${want}, the answer a ${have}`];
  if (want === "array") {
    if (example.length === 0) return [];
    return actual.flatMap((item, i) => shapeProblems(example[0], item, `${path}[${i}]`));
  }
  if (want !== "object") return [];
  const problems = [];
  for (const key of Object.keys(example))
    if (!(key in actual))
      problems.push(`${path}.${key}: in the spec's example, missing from the answer`);
  for (const key of Object.keys(actual))
    if (!(key in example))
      problems.push(`${path}.${key}: in the answer, not in the spec's example`);
  for (const key of Object.keys(example))
    if (key in actual) problems.push(...shapeProblems(example[key], actual[key], `${path}.${key}`));
  return problems;
}
