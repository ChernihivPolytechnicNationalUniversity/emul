import { defineConfig } from "astro/config"
import { remarkPartLinks } from "./src/remark-part-links.ts"
import starlight from "@astrojs/starlight"
import { unified } from "@astrojs/markdown-remark"
import remarkMath from "remark-math"
import rehypeKatex from "rehype-katex"
import { sidebar } from "./src/sidebar.ts"

export default defineConfig({
  site: "https://emul.digituni.org",
  base: "/docs",
  trailingSlash: "always",
  markdown: {
    processor: unified({ remarkPlugins: [remarkMath, remarkPartLinks], rehypePlugins: [[rehypeKatex, { output: "htmlAndMathml" }]] }),
  },
  vite: {
    plugins: [
      {
        name: "fresh-dev-images",
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            if (req.url?.includes("/_image")) {
              const setHeader = res.setHeader.bind(res)
              res.setHeader = (name, value) => setHeader(name, String(name).toLowerCase() === "cache-control" ? "no-cache" : value)
            }
            next()
          })
        },
      },
    ],
    server: {
      proxy: {
        "/boards": { target: "https://emul.digituni.org", changeOrigin: true },
        "/og-image.png": { target: "https://emul.digituni.org", changeOrigin: true },
      },
    },
  },
  integrations: [
    starlight({
      title: { en: "εmul docs", "zh-CN": "εmul 文档" },
      description: "Every part εmul simulates: pins, behaviour and limits, with firmware examples for STM32, Arduino and PIC.",
      favicon: "/favicon.svg",
      logo: { light: "./src/assets/logo/trace-light.svg", dark: "./src/assets/logo/trace-dark.svg", alt: "εmul.docs", replacesTitle: true },
      defaultLocale: "root",
      locales: {
        root: { label: "English", lang: "en" },
        "zh-cn": { label: "简体中文", lang: "zh-CN" },
      },
      social: [{ icon: "github", label: "GitHub", href: "https://github.com/ChernihivPolytechnicNationalUniversity/emul" }],
      customCss: ["@fontsource-variable/geist", "katex/dist/katex.min.css", "./src/styles/theme.css"],
      head: [{ tag: "meta", attrs: { property: "og:image", content: "https://emul.digituni.org/og-image.png" } }],
      sidebar,
      components: {
        Head: "./src/components/overrides/Head.astro",
        SocialIcons: "./src/components/overrides/SocialIcons.astro",
        Sidebar: "./src/components/overrides/Sidebar.astro",
      },
    }),
  ],
})
