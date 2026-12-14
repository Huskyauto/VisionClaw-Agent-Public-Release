# [Your Product] Watch-List Note: Meta FAIR Universal Brain Model (Dec 2026)

- **Source:** Meta FAIR — *Universal Brain Model: a unified architecture to scale with human brain activity* (Hubert Banville, Stéphane d'Ascoli, Simon Dahan, Jean-Rémi King et al., including Emotiv).
- **Repo / License:** `https://github.com/facebookresearch/universal-brain` — **MIT License** (released December 9, 2026).
- **Benchmark:** `https://facebookresearch.github.io/neuroai/stable/neuralbench` (NeuralBench, 74 tasks across EEG, MEG, iEEG, fMRI, fNIRS).

## Verdict for [Your Product]
**Status:** Long-term watch list (do **not** build right now; keep MedGemma and standard wearables first).

### What Is Real
- First open-source, MIT-licensed foundation model unifying 5 neuroimaging modalities across >100,000 hours of recordings from >35,000 individuals.
- Includes **42.3k hours of EEG** and **1.5k hours of fNIRS** (co-authored with consumer EEG maker **Emotiv**), which are the two modalities that exist in consumer wearable headbands (Emotiv, Muse, OpenBCI).

### Critical Limits (Do Not Over-Promise)
1. **Smaller weights only:** Meta released training code and *smaller* model weights, not the largest flagship weights behind the headline numbers.
2. **Hospital hardware ≠ home hardware:** The 71% character-decoding result used **MEG** (a multi-million-dollar shielded scanner), and 61.1k hours of pretraining used **iEEG** (surgically implanted electrodes).
3. **Regulatory boundary:** Seizure detection and clinical neurological screening are FDA-regulated medical software (SaMD). [Your Product] must **never** present EEG/brain-signal outputs as medical diagnosis or seizure alerting.

### When to Revisit
Only revisit if [Your Product] users adopt consumer EEG/fNIRS headbands in meaningful numbers. If revisited later, scope strictly to **non-medical wellness** (sleep-stage exploration, focus/fatigue trends, meditation feedback) alongside standard wearables (Apple Watch, Garmin, Oura, Fitbit) and explicit non-clinical disclaimers.
