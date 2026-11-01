export default [
  { ignores: ["dist/**", "node_modules/**"] },
  {
    files: ["**/*.js", "**/*.mjs"],
    rules: { "no-undef": "error", "no-unused-vars": "error" },
  },
];
