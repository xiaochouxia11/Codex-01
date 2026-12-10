import useBaseUrl from '@docusaurus/useBaseUrl';
import Layout from '@theme/Layout';

/** Makes the notices shipped with this exact website build discoverable. */
export default function ThirdPartyNoticesPage() {
  const noticesBaseUrl = useBaseUrl('/notices/');
  const documents = [
    ['THIRD_PARTY_NOTICES.md', 'Third-party notices and asset attribution'],
    ['third-party/SOURCE_PROVENANCE.md', 'Per-file source provenance'],
    ['third-party/README.md', 'Retained dependency license texts and source evidence'],
    ['THIRD_PARTY_DEPENDENCIES.md', 'Workspace dependency-license inventory'],
    ['apps/demo/fixtures/PROVENANCE.md', 'Bundled demo fixture provenance'],
    ['LICENSE', 'traces.gl MIT license'],
  ];

  return (
    <Layout
      title="Third-party notices"
      description="Licenses and attribution shipped with traces.gl."
    >
      <main className="container margin-vert--lg">
        <h1>Third-party notices</h1>
        <p>
          traces.gl builds on open-source visualization and analysis libraries. These documents are
          included in this website build and in the package under <code>dist/notices</code>.
          Third-party material retains its own license and attribution requirements.
        </p>
        <ul>
          {documents.map(([path, label]) => (
            <li key={path}>
              <a href={`${noticesBaseUrl}${path}`}>{label}</a>
            </li>
          ))}
        </ul>
        <h2>Scope of this inventory</h2>
        <p>
          The workspace inventory includes development and build dependencies as well as runtime
          dependencies; it is not a list of everything bundled into this page. The retained-text
          document states which components it covers. Neither document is a complete legal or
          adapted-source clearance, and the source notices identify remaining review work.
        </p>
      </main>
    </Layout>
  );
}
