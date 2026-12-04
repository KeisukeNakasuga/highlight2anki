// @ts-check
import stylistic from "@stylistic/eslint-plugin";
import functional from "eslint-plugin-functional";
import tseslint from "typescript-eslint";

// Functional style, enforced where it pays: no mutation, no reassignment, no loops, no classes,
// errors as values (Result) rather than throws, and readonly types. Expression statements, `if`
// and void-returning functions stay allowed; effects live at the edges (repositories, HTTP, main).

// Handles owned by libraries (database connections, parsed HTML, HTTP responses) are mutable by
// nature and can't be made readonly; they are exempt from the readonly-type rules. So are Effect's
// own values (Effect, Result): immutable in practice, but their interfaces don't say readonly.
const LIBRARY_HANDLES = "^(Db|Tx|Conn|Node|CheerioAPI|Cheerio<.+>|Response|(Effect|Result)\\.(Effect|Result)<.+>)$";

export default tseslint.config(
  { ignores: ["node_modules/", "drizzle/"] },
  tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    plugins: { functional, "@stylistic": stylistic },
    rules: {
      // A function that takes two or more parameters lists them one per line. Only definitions
      // (including function types); calls and other brackets are left alone.
      "@stylistic/list-style": [
        "error",
        {
          overrides: {
            "()": "off",
            "[]": "off",
            "{}": "off",
            "<>": "off",
            ArrowFunctionExpression: { singleLine: { maxItems: 1 } },
            FunctionDeclaration: { singleLine: { maxItems: 1 } },
            FunctionExpression: { singleLine: { maxItems: 1 } },
            TSFunctionType: { singleLine: { maxItems: 1 } },
          },
        },
      ],
      "functional/no-let": "error",
      "functional/immutable-data": "error",
      "functional/no-loop-statements": "error",
      "functional/no-classes": "error",
      "functional/no-this-expressions": "error",
      "functional/no-throw-statements": "error",
      "functional/prefer-immutable-types": [
        "error",
        {
          enforcement: "None",
          ignoreInferredTypes: true,
          ignoreTypePattern: LIBRARY_HANDLES,
          parameters: { enforcement: "ReadonlyShallow" },
        },
      ],
      "functional/type-declaration-immutability": [
        "error",
        {
          ignoreIdentifierPattern: LIBRARY_HANDLES,
          ignoreTypePattern: LIBRARY_HANDLES,
          rules: [{ identifiers: "^(?!Mutable).+", immutability: "ReadonlyShallow", comparator: "AtLeast" }],
        },
      ],
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", ignoreRestSiblings: true }],
    },
  },
  {
    // The composition root keeps the one piece of run-wide state: a request counter for progress.
    files: ["src/main/**"],
    rules: { "functional/no-let": "off" },
  },
  {
    // Tests record calls in fakes and build fixtures imperatively; dev scripts are one-off tools.
    files: ["test/**", "scripts/**"],
    rules: {
      "functional/no-let": "off",
      "functional/immutable-data": "off",
      "functional/no-loop-statements": "off",
      "functional/no-throw-statements": "off",
      "functional/prefer-immutable-types": "off",
      "functional/type-declaration-immutability": "off",
      "@typescript-eslint/require-await": "off",
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-argument": "off",
    },
  },
);
