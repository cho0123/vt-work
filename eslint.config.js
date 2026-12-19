import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{js,jsx}'],
    extends: [
      js.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
      parserOptions: {
        ecmaVersion: 'latest',
        ecmaFeatures: { jsx: true },
        sourceType: 'module',
      },
    },
    rules: {
      'no-unused-vars': ['error', { varsIgnorePattern: '^[A-Z_]' }],
    },
  },
  // 서버·도구 쪽 코드(Node). 2026-12-19 추가.
  //
  // 왜 필요한가: 위 블록은 브라우저 전역만 알아서 `process`·`Buffer` 를 '없는 변수'로 본다.
  // 그리고 **.mjs 는 아예 검사 대상이 아니었다** — 예약 함수(netlify/functions/*.mjs)는
  // 화면에서 눈으로 확인할 수가 없으니, 오타로 생긴 미정의 변수를 여기서라도 잡아야 한다.
  // (CLAUDE.md 5번 '빌드 통과 ≠ 정상 동작' 참고)
  // src/ 검사 결과에는 영향이 없다.
  {
    files: ['scripts/**/*.{js,mjs}', 'netlify/**/*.{js,mjs}'],
    // ⚠️ extends 를 빼면 .mjs 는 규칙이 하나도 안 걸려 '검사했는데 0건' 처럼 보인다(실제로 겪음).
    extends: [js.configs.recommended],
    languageOptions: {
      globals: { ...globals.node, fetch: 'readonly', Response: 'readonly', URLSearchParams: 'readonly' },
    },
    rules: {
      'no-unused-vars': ['error', { varsIgnorePattern: '^[A-Z_]' }],
    },
  },
])
