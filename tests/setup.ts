import 'fake-indexeddb/auto';
import fc from 'fast-check';

// A failing property makes fast-check shrink the counterexample, and with long arrays of large numbers that can run
// for many minutes: the whole suite looked hung. Cap every fc.assert (runs and shrinking) and report the cut as a
// failure, so a broken property fails in seconds with its seed instead of stalling. Real runs take well under 1 s.
fc.configureGlobal({ interruptAfterTimeLimit: 20_000, markInterruptAsFailure: true });
