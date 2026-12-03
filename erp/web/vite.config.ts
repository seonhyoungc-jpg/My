import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 로컬 테스트 때만: /rest/v1 요청을 로컬 API(PostgREST, 3000번)로 넘깁니다.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/rest/v1': { target: 'http://localhost:3000', rewrite: (p) => p.replace(/^\/rest\/v1/, '') },
    },
  },
})
