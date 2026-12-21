const values = [
  {
    title: 'Zero fabricated prices',
    image: '/trail-reception.jpg',
    alt: 'Transparent healthcare planning',
    description: 'Unknown prices and attributes stay null—never guessed or multiplied from PM-JAY or CGHS package rates.',
  },
  {
    title: 'Deterministic safety guards',
    image: '/trail-emergency.jpg',
    alt: 'Safety-first healthcare routing',
    description: 'Red-flag symptoms escalate to 108/112, and blank fasting flags show "Confirm with lab".',
  },
  {
    title: 'Local-first AI & OCR',
    image: '/trail-pathology.jpg',
    alt: 'Local RapidOCR and ML cost prediction',
    description: 'RapidOCR and our Multi-Target ExtraTrees cost model run locally on your FastAPI backend with transparent disclaimers.',
  },
];

export default function App() {
  return (
    <main>
      <section className="company-values" aria-labelledby="values-title">
        <div className="values-hero">
          <div className="headline-wrap">
            <h2 id="values-title">Built around <span className="owner-count">3</span><span className="headline-second">core principles in <strong style={{fontWeight:800}}>Arogya</strong></span></h2>
          </div>
        </div>
        <div className="values-content">
          <div className="values-grid">
            {values.map(value => (
              <article className="value-card" key={value.title}>
                <img className="value-photo" src={value.image} alt={value.alt} />
                <div className="value-copy">
                  <h3>{value.title}</h3>
                  <p>{value.description}</p>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>
    </main>
  );
}
