import {createContext} from 'react';
import type {EntryGate} from './entryGate';
export const OnboardingEntry = createContext<{
  owner: string | null; gate: EntryGate;
  confirmOnboarding: (owner:string) => Promise<boolean>;
}>({owner:null,gate:{owner:null,state:'checking'},confirmOnboarding:async()=>false});
