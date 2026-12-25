import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist/**", "coverage/**"] },
  ...tseslint.configs.recommended.map((config) => ({
    ...config,
    files: ["src/**/*.ts", "tests/**/*.ts"],
  })),
  {
    files: ["src/**/*.ts", "tests/**/*.ts"],
    rules: {
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-floating-promises": "off"
    },
  },
  {
    // Definitions that used to be copied from route to route. Each has one home; the message names it.
    files: ["src/routes/**/*.ts"],
    ignores: ["src/routes/schemas.ts", "src/routes/responses.ts", "src/routes/workspace/guard.ts"],
    rules: {
      "no-restricted-syntax": ["error",
        {
          selector: "Property[key.name='type'] ~ Property[key.name='format'][value.value='uuid']",
          message: "Use uuid, nullableUuid or idsIn() from src/routes/schemas.ts.",
        },
        {
          selector: "Property[key.name='maxProperties'][value.value=0]",
          message: "Use noQuery from src/routes/schemas.ts.",
        },
        {
          selector: "Literal[value=/^(workspace|project|sprint)_not_found$/]",
          message: "Use the shared answer from src/routes/responses.ts, for example problem(request, reply, ...workspaceNotFound).",
        },
        {
          selector: "MemberExpression[property.value='if-match']",
          message: "Use requireVersion() from src/routes/workspace/guard.ts: it answers 428 and 400 the same way everywhere.",
        },
      ],
    },
  },
);
