/// <reference lib="webworker" />
declare const self: DedicatedWorkerGlobalScope;

/**
 * Does this host give workers the zero-egress CSP? A `<meta>` policy does not reach workers: they take theirs from
 * their own response headers (DECISIONS M1). With `connect-src 'none'` even a `data:` fetch is refused; without it,
 * the fetch succeeds. A data: URL never touches the network, so the probe itself sends nothing anywhere.
 */
void fetch('data:text/plain,probe')
  .then(() => self.postMessage('open'))
  .catch(() => self.postMessage('blocked'));

export {};
