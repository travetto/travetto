import { Registry } from '@travetto/runtime';

import { Test } from './person-binding.ts';

export async function main(): Promise<void> {
  await Registry.init();

  console.log!(Test());
}
