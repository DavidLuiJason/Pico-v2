interface HelpViewProps {
  onTryPrompt: (prompt: string) => void;
}

const EXAMPLES = [
  'What is (45 + 15) * 4?',
  'Convert 72 F to C',
  'What time is it?',
  'Take a note: dentist appointment on Tuesday',
  'Remind me to water the plants',
  'Find my downloaded documents',
  'Turn down the volume',
  'Turn on my flashlight',
];

export function HelpView({ onTryPrompt }: HelpViewProps) {
  return (
    <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
      <div className="mx-auto w-full max-w-3xl space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-pico-ink">Help</h1>
          <p className="mt-1 text-sm text-pico-muted">
            Talk to PICO in your own everyday words. You never have to memorize special commands.
          </p>
        </div>

        <section className="rounded-2xl border border-pico-border bg-pico-surface p-6 space-y-4">
          <h2 className="text-lg font-semibold text-pico-ink">Everyday examples</h2>
          <div className="flex flex-wrap gap-2.5">
            {EXAMPLES.map((example) => (
              <button
                key={example}
                type="button"
                onClick={() => onTryPrompt(example)}
                className="min-h-[44px] rounded-xl border border-pico-border bg-pico-canvas px-4 py-2 text-left text-[15px] text-pico-ink hover:border-pico-accent hover:text-pico-accent transition-colors"
              >
                {example}
              </button>
            ))}
          </div>
        </section>

        <section className="rounded-2xl border border-pico-border bg-pico-surface p-6 space-y-3 text-[15px] leading-relaxed text-pico-ink">
          <h2 className="text-lg font-semibold">What works offline vs on Android</h2>
          <p className="text-pico-muted">
            Calculations, unit conversions, date and time, notes, reminders, saved file search, and the text reader work right here without an internet connection.
          </p>
          <p className="text-pico-muted">
            Direct hardware controls such as flashlight, volume, battery level, launching installed apps, contacts lookup, and reading another app’s screen require the native Android PICO app (included inside the project’s <span className="font-mono text-xs">/android-pico</span> folder).
          </p>
          <p className="text-pico-muted">
            For your safety, PICO never automates banking, payments, passwords, or one-time security codes.
          </p>
        </section>

        <section className="rounded-2xl border border-pico-border bg-pico-surface p-6 flex items-center gap-5">
          <img
            src="/src/assets/images/pico_emblem_icon_1798285938641.jpg"
            alt="PICO emblem"
            referrerPolicy="no-referrer"
            className="h-16 w-16 shrink-0 rounded-2xl object-cover bg-pico-accent"
          />
          <div className="text-sm leading-relaxed text-pico-muted">
            <h2 className="text-base font-semibold text-pico-ink">
              PICO — Personal Intelligent Companion Operator
            </h2>
            <p className="mt-1">Dedicated to Liberty.</p>
            <p>Created by David Luidel Jason · AI development assistance: Gemini.</p>
          </div>
        </section>
      </div>
    </div>
  );
}
