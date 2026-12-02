import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";

const eslintConfig = defineConfig([
  ...nextVitals,
  globalIgnores([".next/**", ".next-qa/**", ".next-fe/**", "out/**", "build/**", "next-env.d.ts", "src/generated/**", "e2e/.results/**", "e2e/.report/**"]),
  {
    // src/lib runs under plain Node in the worker: no Next-only imports, no `@/` alias (Brief v1 change 18, LESSONS R5).
    files: ["src/lib/**/*.js", "scripts/**/*.mjs"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [{ group: ["@/*", "next", "next/*"], message: "src/lib must run in plain Node: use relative imports or #lib/*." }] }],
      // Dynamic import() isn't covered by no-restricted-imports (ENG-R1-15, R2-26).
      "no-restricted-syntax": ["error", {
        selector: "ImportExpression[source.value=/^(@\\/|next($|\\/))/]",
        message: "src/lib must run in plain Node: no dynamic import of @/ or next/*.",
      }],
    },
  },
  { files: ["e2e/**/*.mjs"], rules: { "react-hooks/rules-of-hooks": "off" } },
]);

export default eslintConfig;
