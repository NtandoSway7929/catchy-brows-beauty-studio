export function StudioPageHeading({ label, title, intro }: { label: string; title: string; intro?: string }) {
  return <header className="studio-page-heading">
    <p className="eyebrow">{label}</p>
    <h1>{title}</h1>
    {intro && <p className="page-intro">{intro}</p>}
  </header>;
}
