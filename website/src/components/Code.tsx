import { Check, Copy } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";

const REPO = "https://github.com/VENOMDANGER2004/5G-6G_BEAMFORMER_RL";
const STEPS: [title: string, code: string][] = [
  ["Get the project", "git clone https://github.com/VENOMDANGER2004/5G-6G_BEAMFORMER_RL.git\ncd 5G-6G_BEAMFORMER_RL"],
  ["Install what it needs", "pip install -r requirements.txt"],
  ["Watch the trained agent play the hard lake", "python inference.py --agent belief --task 6g_beamformer_hard"],
];

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="copy"
      onClick={() =>
        navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1600);
        })
      }
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.span key={String(copied)} initial={{ opacity: 0, scale: 0.7 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.7 }} transition={{ duration: 0.12 }}>
          {copied ? <Check size={18} aria-hidden="true" /> : <Copy size={18} aria-hidden="true" />}
        </motion.span>
      </AnimatePresence>
      <span className="sr-only" aria-live="polite">
        {copied ? "Copied" : "Copy the command"}
      </span>
    </button>
  );
}

export function Code() {
  return (
    <section className="sheet-section code" id="code" aria-labelledby="code-title">
      <div className="section-head">
        <h2 id="code-title">Run it on your own computer</h2>
        <p>You need Python 3.10 or newer and Git. No graphics card, no radio.</p>
      </div>
      <ol>
        {STEPS.map(([title, code]) => (
          <li key={title}>
            <h3>{title}</h3>
            <div className="command">
              <pre tabIndex={0}>
                <code>{code}</code>
              </pre>
              <CopyButton text={code} />
            </div>
          </li>
        ))}
      </ol>
      <div className="code-more">
        <p>
          The <a href={`${REPO}#readme`}>README</a> explains the method, the training and the tests. The <a href={`${REPO}/tree/main/beamformer`}>agent’s code</a> is plain Python and NumPy.
        </p>
        <p>
          The two ideas behind it have been studied before, one at a time: <a href="https://arxiv.org/abs/2106.11281">tracking a user with a belief</a> and{" "}
          <a href="https://arxiv.org/abs/2209.04509">learning to null interference</a>. This project joins them. A short search found no earlier work with the same combination, which is not proof that there is none.
        </p>
      </div>
    </section>
  );
}
