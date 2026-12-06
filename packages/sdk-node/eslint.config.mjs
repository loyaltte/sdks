// Self-contained: the public repository has no shared @loyaltte/eslint-config.
import js from "@eslint/js";
import tseslint from "typescript-eslint";

const node = {
  process: "readonly",
  Buffer: "readonly",
  console: "readonly",
  fetch: "readonly",
  Response: "readonly",
  URL: "readonly",
  URLSearchParams: "readonly",
  AbortSignal: "readonly",
  setTimeout: "readonly",
};

export default tseslint.config(
  { ignores: ["dist/**", "node_modules/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: node },
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
  {
    files: ["**/*.cjs"],
    languageOptions: {
      globals: { ...node, require: "readonly", __dirname: "readonly" },
    },
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
);
