import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
  },
  {
    // These files export a hook or helper beside the component it belongs with. Fast refresh then
    // reloads the page instead of patching it, a dev-only cost; splitting each into two files would
    // touch every importer for no change in the shipped app.
    files: [
        'src/components/pipeline/EnvPanel.tsx',
        'src/components/pipeline/PipelineMenu.tsx',
        'src/components/pipeline/YamlView.tsx',
        'src/components/pipeline/editor/YamlPane.tsx',
        'src/components/run/LogView.tsx',
        'src/components/run/PipelineBlock.tsx',
        'src/components/run/StepZoom.tsx',
        'src/components/run/status.tsx',
        'src/components/shell/Desktop.tsx',
        'src/components/shell/chrome.tsx',
        'src/components/ui/Avatar.tsx',
        'src/components/ui/Button.tsx',
        'src/contexts/AuthContext.tsx',
        'src/contexts/ConfirmationContext.tsx',
        'src/contexts/LiveContext.tsx',
        'src/contexts/PreferencesContext.tsx',
        'src/contexts/ThemeContext.tsx',
        'src/contexts/ToastContext.tsx',
    ],
    rules: { 'react-refresh/only-export-components': 'off' },
  },
])
