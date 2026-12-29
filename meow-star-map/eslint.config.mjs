import tseslint from 'typescript-eslint'

export default tseslint.config(
  {
    ignores: [
      'out/',
      'dist/',
      'build/',
      'release/',
      'node_modules/',
      'plugins/**/dist/',
      'plugins/**/vendor/',
      'plugins/**/release/',
      'examples/**/dist/',
      'installer/dist/',
      'installer/src-tauri/target/'
    ]
  },
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }]
    }
  }
)
