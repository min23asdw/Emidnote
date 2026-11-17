import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PasswordRequest } from '@/import/coordinator';

export interface PasswordPrompt {
  /** The open request, for <PasswordDialog request={…}>. */
  request: PasswordRequest | null;
  answer(pw: string | null): void;
  ask(req: PasswordRequest): Promise<string | null>;
  /** For <PdfPreview getPassword>: reuses the password typed earlier on this page visit. */
  getPdfPassword(reason: 'NEED' | 'INCORRECT'): Promise<string | null>;
}

export interface PasswordPromptOptions {
  /**
   * True once the work asking for passwords has been stopped (e.g. the user left an import). Every later `ask` is
   * answered with `null` (skip) at once: there is no dialog left to answer, so a batch would otherwise wait forever.
   */
  isStopped?: () => boolean;
}

/**
 * Ask for a PDF password through PasswordDialog. The password lives in a ref for this page visit only and is never
 * stored (spec §4.1, §10.3.2). Leaving the page answers an open prompt with `null`, so whoever asked never hangs.
 */
export function usePasswordPrompt({ isStopped }: PasswordPromptOptions = {}): PasswordPrompt {
  const [request, setRequest] = useState<PasswordRequest | null>(null);
  const answerRef = useRef<((pw: string | null) => void) | null>(null);
  const sessionPassword = useRef<string | null>(null);
  const stopped = useRef(isStopped);
  useLayoutEffect(() => {
    stopped.current = isStopped;
  });

  const ask = useCallback(
    (req: PasswordRequest) =>
      stopped.current?.()
        ? Promise.resolve(null)
        : new Promise<string | null>((resolve) => {
            answerRef.current = resolve;
            setRequest(req);
          }),
    [],
  );
  const answer = useCallback((pw: string | null) => {
    setRequest(null);
    answerRef.current?.(pw);
    answerRef.current = null;
  }, []);
  useEffect(
    () => () => {
      answerRef.current?.(null);
      answerRef.current = null;
    },
    [],
  );
  const getPdfPassword = useCallback(
    async (reason: 'NEED' | 'INCORRECT') => {
      if (reason === 'NEED' && sessionPassword.current) return sessionPassword.current;
      const pw = await ask({ reason, fileNames: [] });
      sessionPassword.current = pw;
      return pw;
    },
    [ask],
  );
  return { request, answer, ask, getPdfPassword };
}
