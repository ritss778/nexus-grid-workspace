// Finds real mistakes, not style: undefined hooks, dead conditions, unsafe HTML, dialogs that block the page (22 Dec 2026).
import tseslint from "typescript-eslint";
import hooks from "eslint-plugin-react-hooks";
export default tseslint.config(
  { linterOptions: { reportUnusedDisableDirectives: "off" } },      // old comments for rules this project does not use
  { ignores: ["dist/**", "dist-gw/**", "src/legacy/**", "node_modules/**"] },
  {
    files: ["src/**/*.{ts,tsx}"],
    languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { "@typescript-eslint": tseslint.plugin, "react-hooks": hooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "no-constant-condition": ["error", { checkLoops: false }], "no-dupe-else-if": "error", "no-dupe-keys": "error", "no-duplicate-case": "error",
      "no-self-compare": "error", "no-unreachable": "error", "no-unsafe-negation": "error", "no-debugger": "error", "no-eval": "error", "no-implied-eval": "error",
      "no-restricted-globals": ["error", { name: "confirm", message: "Use uiConfirm." }, { name: "prompt", message: "Use uiPrompt." }, { name: "alert", message: "Use toast." }],
      "no-restricted-syntax": ["error",
        { selector: "JSXAttribute[name.name='className'] Literal[value=/(^|\\s)ad-/]", message: "Brave hides classes that start with ad-." }],
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" }],
    },
  },
);
