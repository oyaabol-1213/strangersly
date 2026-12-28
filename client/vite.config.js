import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  plugins: [react()],
  base: "./", // works at github.io/your-repo/ and on a custom domain
  build: {
    sourcemap: false,
    cssCodeSplit: true,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ["react", "react-dom"],
          realtime: ["socket.io-client"],
          icons: ["lucide-react"]
        }
      }
    }
  },
  server: { port: 5173, proxy: { "/api": "http://localhost:4000", "/socket.io": { target: "http://localhost:4000", ws: true } } }
});
