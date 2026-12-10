import { themes as prismThemes } from 'prism-react-renderer';

import type { Config } from '@docusaurus/types';

const baseUrl = process.env.TRACEVIS_BASE_URL ?? '/';
const siteUrl = process.env.TRACEVIS_SITE_URL ?? 'http://127.0.0.1:3000';
const routePrefix = baseUrl === '/' ? '' : baseUrl.replace(/\/$/, '');
const prefixRoute = (route: string): string => `${routePrefix}${route}`;

const config: Config = {
  title: 'traces.gl',
  tagline: 'High-performance trace visualization for the web',
  url: siteUrl,
  baseUrl,
  organizationName: 'openai',
  projectName: 'traces.gl',
  trailingSlash: false,
  onBrokenLinks: 'throw',
  markdown: {
    format: 'md',
  },
  presets: [
    [
      'classic',
      {
        blog: false,
        docs: {
          path: './docs',
          routeBasePath: 'docs',
          sidebarPath: './sidebars.ts',
          editUrl: 'https://github.com/openai/traces.gl/edit/master/apps/website/docs/',
          showLastUpdateAuthor: true,
          showLastUpdateTime: true,
        },
        theme: {
          customCss: './src/css/custom.css',
        },
      },
    ],
  ],
  plugins: [
    [
      '@docusaurus/plugin-content-docs',
      {
        id: 'reference',
        path: '../../packages/tracevis/docs',
        routeBasePath: 'reference',
        sidebarPath: './referenceSidebars.ts',
        editUrl: 'https://github.com/openai/traces.gl/edit/master/packages/tracevis/docs/',
        showLastUpdateAuthor: true,
        showLastUpdateTime: true,
      },
    ],
    [
      '@cmfcmf/docusaurus-search-local',
      {
        indexDocs: true,
        indexBlog: false,
        indexPages: true,
      },
    ],
    [
      '@signalwire/docusaurus-plugin-llms-txt',
      {
        siteTitle: 'traces.gl',
        siteDescription:
          'High-performance Chrome Trace and Perfetto visualization for TypeScript and React.',
        depth: Math.min(5, 3 + baseUrl.split('/').filter(Boolean).length),
        enableDescriptions: true,
        includeOrder: [prefixRoute('/docs/**'), prefixRoute('/reference/**')],
        onRouteError: 'throw',
        content: {
          enableMarkdownFiles: true,
          enableLlmsFullTxt: false,
          relativePaths: false,
          includeBlog: false,
          includePages: false,
          includeDocs: true,
          includeVersionedDocs: false,
          includeGeneratedIndex: true,
        },
      },
    ],
  ],
  themeConfig: {
    metadata: [
      {
        name: 'description',
        content:
          'traces.gl is a TypeScript toolkit for building fast, customizable Chrome Trace and Perfetto viewers with deck.gl.',
      },
      { name: 'twitter:card', content: 'summary_large_image' },
    ],
    colorMode: {
      defaultMode: 'dark',
      respectPrefersColorScheme: true,
    },
    navbar: {
      title: 'traces.gl',
      items: [
        { label: 'Docs', position: 'left', to: '/docs/' },
        { label: 'API reference', position: 'left', to: '/reference' },
        { label: 'Demo', position: 'left', to: '/demo' },
        { label: 'Live', position: 'left', to: '/live' },
        {
          href: 'https://github.com/openai/traces.gl',
          label: 'GitHub',
          position: 'right',
        },
      ],
    },
    footer: {
      style: 'dark',
      links: [
        {
          title: 'Build',
          items: [
            { label: 'Get started', to: '/docs/getting-started' },
            { label: 'Examples', to: '/docs/examples' },
            { label: 'Live streaming', to: '/live' },
            { label: 'API reference', to: '/reference' },
          ],
        },
        {
          title: 'Explore',
          items: [
            {
              label: 'Embedded viewer',
              to: '/reference/modules/trace-layers/react/embedded-viewer',
            },
            {
              label: 'Trace loading',
              to: '/reference/modules/trace-layers/trace/developer-guide/trace-loading',
            },
            { label: 'Large traces', to: '/docs/large-traces' },
          ],
        },
        {
          title: 'Project',
          items: [
            { label: 'GitHub', href: 'https://github.com/openai/traces.gl' },
            { label: 'npm', href: 'https://www.npmjs.com/package/traces.gl' },
            {
              label: 'Security',
              href: 'https://github.com/openai/traces.gl/blob/master/SECURITY.md',
            },
            { label: 'Third-party notices', to: '/third-party-notices' },
          ],
        },
      ],
      copyright: `Copyright © ${new Date().getFullYear()} traces.gl contributors. Released under the MIT License.`,
    },
    prism: {
      theme: prismThemes.github,
      darkTheme: prismThemes.dracula,
      additionalLanguages: ['bash', 'json'],
    },
  },
};

export default config;
