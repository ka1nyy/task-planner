import js from "@eslint/js";
import globals from "globals";

export default [
  { ignores: [".wrangler/", "dist/", "site/"] },
  js.configs.recommended,
  {
    files: ["src/**/*.js"],
    languageOptions: { globals: globals.serviceworker },
  },
  {
    files: ["public/**/*.js", "demo/**/*.js"],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ["test/**/*.js", "scripts/**/*.js"],
    languageOptions: { globals: globals.node },
  },
];
