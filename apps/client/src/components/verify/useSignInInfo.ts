import { useEffect, useState } from 'react';
import { signInInfo } from '../../lib/verify';
import type { SignInInfo } from '../../lib/verify';

/** What this person has set up, read once per card. */
export function useSignInInfo() {
  const [info, setInfo] = useState<SignInInfo | null>(null);
  useEffect(() => {
    let live = true;
    signInInfo().then((i) => live && setInfo(i)).catch(() => live && setInfo(null));
    return () => { live = false; };
  }, []);
  return info;
}
