const WORDS: [story: string, real: string, meaning: string][] = [
  ["A letter", "Antenna element", "One small antenna. This project uses eight in a row, half a wavelength apart."],
  ["When a letter starts", "Phase", "A tiny delay for each element. The eight phases are the only thing the agent can change."],
  ["Strong waves in one direction", "Beam", "Energy sent, or heard, mostly one way. 5G and 6G need it because their high-frequency signals fade quickly."],
  ["The lantern", "User", "A phone that moves, at an angle nobody tells the agent."],
  ["The motorboats", "Interferers", "Other transmitters on the same frequency. The hard task has two of them."],
  ["The number that comes back", "SINR", "Signal compared with interference and noise, in decibels. Every 10 dB is ten times better. The target is 15 dB."],
  ["Still water", "Null", "A direction where the eight waves cancel, so the antenna doesn’t hear what is there."],
  ["The fireflies", "Belief", "2,000 guesses about the whole scene, kept or replaced after every report. Engineers call it a particle filter."],
  ["The one who decides", "Reinforcement learning agent", "A program that learns by trying. It tries to make the next report as good as it can, and nulls appear by themselves."],
];

export function Words() {
  return (
    <section className="sheet-section words" id="words" aria-labelledby="words-title">
      <div className="section-head">
        <h2 id="words-title">You just learned beamforming</h2>
        <p>Here are the real names for what you saw. With these nine words you can read the whole project.</p>
      </div>
      <dl>
        {WORDS.map(([story, real, meaning]) => (
          <div key={real}>
            <dt>
              <span>{story}</span>
              <strong>{real}</strong>
            </dt>
            <dd>{meaning}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
