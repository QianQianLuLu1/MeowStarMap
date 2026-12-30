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
      // meow-editor 为独立子工程，自带 ESLint 配置与依赖，根仓不参与其扫描
      'plugins/meow-editor/**',
      'examples/**/dist/',
      'installer/dist/',
      'installer/src-tauri/target/',
      'resources/ai/**'
    ]
  },
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }]
    }
  }
)
