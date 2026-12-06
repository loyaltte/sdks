// The Loyaltte developer portal (D-325): Astro Starlight, static output, deployed to S3 + CloudFront (infra/developers)
// (custom domain developers.loyaltte.com) from the public repo loyaltte/sdks.
import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";

const SITE = "https://developers.loyaltte.com";

export default defineConfig({
  site: SITE,
  trailingSlash: "always",
  build: { format: "directory" },
  devToolbar: { enabled: false },
  integrations: [
    starlight({
      title: "Loyaltte Developers",
      description:
        "SDKs for Android, iOS, React Native, Flutter and the web, a REST API for your servers, and guides for building Loyaltte loyalty into your own apps.",
      logo: { src: "./src/assets/logo-mark.svg", alt: "Loyaltte" },
      favicon: "/favicon.svg",
      customCss: [
        "@fontsource/bai-jamjuree/400.css",
        "@fontsource/bai-jamjuree/500.css",
        "@fontsource/bai-jamjuree/600.css",
        "@fontsource/bai-jamjuree/700.css",
        "@fontsource/jetbrains-mono/400.css",
        "@fontsource/jetbrains-mono/500.css",
        "./src/styles/theme.css",
        "./src/styles/home.css",
      ],
      social: [
        { icon: "github", label: "GitHub", href: "https://github.com/loyaltte/sdks" },
      ],
      editLink: {
        baseUrl: "https://github.com/loyaltte/sdks/edit/main/packages/dev-portal/",
      },
      lastUpdated: false,
      pagination: true,
      components: {
        SocialIcons: "./src/components/HeaderLinks.astro",
        Footer: "./src/components/Footer.astro",
        PageTitle: "./src/components/PageTitle.astro",
        // Loyaltte mark + "Loyaltte | Developers", as on docs.loyaltte.com
        SiteTitle: "./src/components/SiteTitle.astro",
      },
      head: [
        { tag: "meta", attrs: { name: "theme-color", content: "#1f5eff" } },
        {
          tag: "meta",
          attrs: { property: "og:image", content: `${SITE}/og.png` },
        },
      ],
      expressiveCode: {
        themes: ["github-dark-dimmed", "github-light"],
        styleOverrides: {
          borderRadius: "0.75rem",
          borderColor: "var(--ld-line)",
          codeFontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
          codeFontSize: "0.82rem",
          frames: { shadowColor: "transparent" },
        },
      },
      sidebar: [
        {
          label: "Start here",
          items: [
            { slug: "start/quick-start" },
            { slug: "start/keys" },
            { slug: "start/how-it-works" },
          ],
        },
        {
          label: "Get started",
          items: [
            { slug: "get-started/android" },
            { slug: "get-started/ios" },
            { slug: "get-started/web" },
            { slug: "get-started/react-native" },
            { slug: "get-started/flutter" },
            { slug: "get-started/server" },
          ],
        },
        {
          label: "Server SDKs",
          items: [
            { slug: "server-sdks/node" },
            { slug: "server-sdks/python" },
            { slug: "server-sdks/php" },
            { slug: "server-sdks/java" },
            { slug: "server-sdks/dotnet" },
          ],
        },
        {
          label: "Platforms",
          items: [{ slug: "platforms/woocommerce" }, { slug: "platforms/magento" }],
        },
        {
          label: "Guides",
          items: [
            { slug: "guides/sign-customers-in" },
            { slug: "guides/push" },
            { slug: "guides/events" },
            { slug: "guides/consent-and-privacy" },
            { slug: "guides/webhooks" },
            { slug: "guides/errors-and-limits" },
            { slug: "guides/offline-and-batching" },
            { slug: "guides/testing" },
            { slug: "guides/sample-apps" },
          ],
        },
        {
          label: "Reference",
          items: [
            { slug: "reference" },
            { label: "REST API", link: "/api/" },
            { label: "Android (Kotlin)", link: "/reference/android/" },
            { label: "iOS (Swift)", link: "/reference/ios/documentation/loyalttesdk/" },
            { label: "Website (loyaltte.js)", link: "/reference/web/" },
            { label: "React Native", link: "/reference/react-native/" },
            { label: "Flutter (Dart)", link: "/reference/flutter/" },
          ],
        },
        {
          label: "Releases",
          items: [{ slug: "changelog" }, { slug: "versioning" }],
        },
      ],
    }),
  ],
});
