import path from "node:path";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

import createNextIntlPlugin from "next-intl/plugin";
import withSerwistInit from "@serwist/next";

const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
/** 绝对路径，避免 Turbopack / Windows 下相对 `resolveAlias` 未指向仓库内 `i18n/request.ts` 而落到 next-intl 占位模块 */
const nextIntlRequestConfig = path.resolve(__dirname, "i18n/request.ts");

const withSerwist = withSerwistInit({
  swSrc: "app/sw.ts",
  swDest: "public/sw.js",
  // 在开发环境下禁用 Serwist 以避免 Turbopack 冲突
  disable: process.env.NODE_ENV === "development",
  // Marketing "What is" hero PNGs are ~2.4MB — keep them out of SW precache
  // (avoids build warnings and bloated install payloads).
  exclude: [
    /POJU\.[a-f0-9]+\.png$/i,
    /glyph\.[a-f0-9]+\.png$/i,
    /match\.[a-f0-9]+\.png$/i,
    /omniicon/i,
    /\/v2\/emoji/i,
    /emailicon/i,
    /emailIcon/i,
    // Landing HTML changes often; never pin an old copy in the PWA precache
    // (stale menu still showed DE after locales were cut to en/es/fr/zh).
    /v2-landing\.html$/i,
  ],
});

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  /**
   * Keep sharp as a native Node package — webpack must not try to resolve
   * optional platform stubs like `@img/sharp-wasm32` during the Vercel build.
   */
  serverExternalPackages: ["sharp"],
  /**
   * Allow LAN-origin dev resources (HMR/chunks) when opening the site on phones
   * via http://192.168.31.197:3000 during local development.
   */
  allowedDevOrigins: ["192.168.31.197", "localhost", "127.0.0.1"],
  // VPS / Docker 用 standalone；Vercel 必须走默认 .next（否则易 NEXT_NO_ROUTES_MANIFEST）
  ...(process.env.VERCEL ? {} : { output: "standalone" }),
  /**
   * 自定义 `webpack` 会关掉 Next 默认的 build worker，整次编译挤在主进程里，
   * Vercel 构建容器会被 OOM SIGKILL（随后报 NEXT_NO_ROUTES_MANIFEST）。显式开回 worker 并压峰值。
   * Vercel 默认 ~8GB RAM：降并行，避免 worker 与主进程叠满被 SIGKILL。
   */
  experimental: {
    webpackBuildWorker: true,
    webpackMemoryOptimizations: true,
    ...(process.env.VERCEL ? { cpus: 1 } : {}),
  },
  /**
   * Windows：终端 cwd 与编辑器打开路径大小写不一致（如 pojulife vs POJULIFE）时，
   * Webpack 会把同一物理目录当成两套模块，Next/React 加载两份 → App Router 报错
   * 「invariant expected layout router to be mounted」。统一解析到真实路径。
   */
  webpack: (config, { dir }) => {
    try {
      const root = realpathSync.native(dir || __dirname);
      config.context = root;
      config.resolve.modules = [path.join(root, "node_modules"), ...(config.resolve.modules || []).filter(Boolean)];
    } catch {
      /* ignore */
    }
    return config;
  },
  async headers() {
    const immutableYear = "public, max-age=31536000, immutable";
    const staticWeek = "public, max-age=604800, stale-while-revalidate=86400";
    return [
      {
        source: "/v2/:path*",
        headers: [{ key: "Cache-Control", value: staticWeek }],
      },
      {
        source: "/vendor/:path*",
        headers: [{ key: "Cache-Control", value: immutableYear }],
      },
      {
        source: "/spline/:path*",
        headers: [{ key: "Cache-Control", value: staticWeek }],
      },
    ];
  },
  async redirects() {
    return [
      {
        source: "/favicon.ico",
        destination: "/api/pwa-icon?size=32",
        permanent: false,
      },
      // Legacy PWA icon path (old SW precache) — avoid bad-precaching-response 404.
      {
        source: "/v2/omniicon",
        destination: "/v2/LOGOE.png",
        permanent: false,
      },
      {
        source: "/v2/omniicon.png",
        destination: "/v2/LOGOE.png",
        permanent: false,
      },
      {
        source: "/v2/omniicon.svg",
        destination: "/v2/LOGOE.png",
        permanent: false,
      },
      {
        source: "/v2/emoji",
        destination: "/v2/LOGOE.png",
        permanent: false,
      },
      {
        source: "/v2/emoji.png",
        destination: "/v2/LOGOE.png",
        permanent: false,
      },
      {
        source: "/v2/emoji.svg",
        destination: "/v2/LOGOE.png",
        permanent: false,
      },
      {
        source: "/v2/emailIcon",
        destination: "/v2/emailicon.svg",
        permanent: false,
      },
      {
        source: "/v2/emailicon",
        destination: "/v2/emailicon.svg",
        permanent: false,
      },
      {
        // Typo seen in production 404s
        source: "/v2/emaiicon",
        destination: "/v2/emailicon.svg",
        permanent: false,
      },
      {
        source: "/v2/emaiicon.svg",
        destination: "/v2/emailicon.svg",
        permanent: false,
      },
      {
        source: "/register",
        destination: "/signup",
        permanent: false,
      },
      {
        source: "/:locale(zh|es|fr)/register",
        destination: "/:locale/signup",
        permanent: false,
      },
      {
        source: "/oracle",
        destination: "/glyph",
        permanent: true,
      },
      {
        source: "/oracle/reading",
        destination: "/glyph/reading",
        permanent: true,
      },
      {
        source: "/oracle/stage-1",
        destination: "/glyph/stage-1",
        permanent: true,
      },
    ];
  },
};

const mergedConfig = withNextIntl(withSerwist(nextConfig));

/** @type {import('next').NextConfig} */
const finalConfig = {
  ...mergedConfig,
  turbopack: {
    ...mergedConfig.turbopack,
    resolveAlias: {
      ...mergedConfig.turbopack?.resolveAlias,
      "next-intl/config": nextIntlRequestConfig,
    },
  },
};

if (typeof mergedConfig.webpack === "function") {
  const previousWebpack = mergedConfig.webpack;
  finalConfig.webpack = (config, options) => {
    const out = previousWebpack(config, options);
    out.resolve ||= {};
    out.resolve.alias = {
      ...out.resolve.alias,
      "next-intl/config": nextIntlRequestConfig,
    };
    return out;
  };
}

export default finalConfig;
