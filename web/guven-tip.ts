export interface Check {
  lang?: 'tr' | 'en';
  leaf: Uint8Array;
  chain: Uint8Array[];
  roots: Uint8Array[];
  lists: Uint8Array[];
}
export type Result = { trusted: boolean; revocation: 'clear' | 'revoked' | 'unknown'; reason: string };
