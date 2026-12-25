import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypeScript from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTypeScript,
  {
    // Mistakes that had to be fixed more than once. Each has one home; the message names it.
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": ["error",
        {
          selector: "JSXAttribute[name.name='aria-modal'], JSXAttribute[name.name='role'][value.value='dialog']",
          message: "Spread useDialog() from src/app/_ui/dialog.ts on the panel: it sets the role and handles focus, Tab and Escape.",
        },
        {
          selector: "TSAsExpression > TSAsExpression > TSUnknownKeyword",
          message: "Do not cast through unknown. Give the receiving function or component a type that accepts the value.",
        },
      ],
    },
  },
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts"]),
]);
